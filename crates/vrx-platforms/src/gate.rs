//! Lets requests to one platform through one by one, never too close together,
//! and the most urgent first.

use std::{
    collections::{BTreeMap, VecDeque},
    sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use ureq::http::StatusCode;

use crate::{
    account::Problem,
    caller::{Stop, Urgency},
    limits::{
        ANSWER_SPACING, CHANGES_AT_ONCE, CODES_A_MINUTE, COOLDOWN_FIRST, COOLDOWN_LONGEST,
        FAILURES_IN_A_ROW, FAVORITE_SPACING, HOME_SPACING, INVITE_SPACING, JITTER,
        LOOK_UPS_A_MINUTE, LOOKS_A_MINUTE, NOTE_SPACING, PART_SPACING, PAUSE_AFTER_FAILURES,
        PROFILE_SPACING, RATING_SPACING, REQUEST_SPACING, REQUESTS_AT_ONCE, SEARCH_SPACING,
        SIGN_INS_A_MINUTE, STOP_IS_SEEN_AFTER, WEAR_SPACING,
    },
};

/// What can happen again and again. Each has a limit of its own, on top of the wait
/// between two requests.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Pace {
    /// Looking at a world, a list of worlds or an instance.
    Look,
    /// Finding out by itself what a world is called.
    LookUp,
    Search,
    Wear,
    /// Asking somebody to be a friend, and answering who asks.
    Answer,
    /// Not being friends anymore, blocking somebody, and the other way round.
    Part,
    Invite,
    /// Choosing the world the game starts in.
    Home,
    /// Rating a world, or taking that back.
    Rate,
    /// Changing what the user says about themselves.
    Profile,
    /// The second half of that. It does not wait for the first, but whatever comes
    /// next waits for both.
    RestOfProfile,
    /// Saving what the user noted about somebody.
    Note,
    /// Putting something into a group of favorites, or taking it out.
    Favorite,
    /// A picture that the platform hands out itself. One at a time, so that slow ones
    /// leave room for everything else.
    Picture,
    /// With a password.
    SignIn,
    Code,
}

/// How often something may happen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Rhythm {
    /// With this much between two of them.
    Every(Duration),
    /// This often within any minute.
    AMinute(usize),
}

const MINUTE: Duration = Duration::from_secs(60);
const HOUR: Duration = Duration::from_secs(60 * 60);

impl Pace {
    /// For one of the requests that change the user's profile together.
    pub const fn of_profile(part: usize) -> Self {
        match part {
            0 => Self::Profile,
            _ => Self::RestOfProfile,
        }
    }

    /// Whether it changes something at the platform. One change waits for the answer
    /// to the one before, whatever that was about.
    pub const fn is_change(self) -> bool {
        match self {
            Self::Wear
            | Self::Answer
            | Self::Part
            | Self::Invite
            | Self::Home
            | Self::Rate
            | Self::Profile
            | Self::RestOfProfile
            | Self::Note
            | Self::Favorite => true,
            Self::Look
            | Self::LookUp
            | Self::Search
            | Self::Picture
            | Self::SignIn
            | Self::Code => false,
        }
    }

    /// What has to wait after this.
    const fn holds_up(self) -> Self {
        match self {
            Self::RestOfProfile => Self::Profile,
            Self::Look
            | Self::LookUp
            | Self::Search
            | Self::Wear
            | Self::Answer
            | Self::Part
            | Self::Invite
            | Self::Home
            | Self::Rate
            | Self::Profile
            | Self::Note
            | Self::Favorite
            | Self::Picture
            | Self::SignIn
            | Self::Code => self,
        }
    }

    const fn rhythm(self) -> Rhythm {
        match self {
            Self::Look => Rhythm::AMinute(LOOKS_A_MINUTE),
            Self::LookUp => Rhythm::AMinute(LOOK_UPS_A_MINUTE),
            Self::Search => Rhythm::Every(SEARCH_SPACING),
            Self::Wear => Rhythm::Every(WEAR_SPACING),
            Self::Answer => Rhythm::Every(ANSWER_SPACING),
            Self::Part => Rhythm::Every(PART_SPACING),
            Self::Invite => Rhythm::Every(INVITE_SPACING),
            Self::Home => Rhythm::Every(HOME_SPACING),
            Self::Rate => Rhythm::Every(RATING_SPACING),
            Self::Profile | Self::RestOfProfile => Rhythm::Every(PROFILE_SPACING),
            Self::Note => Rhythm::Every(NOTE_SPACING),
            Self::Favorite => Rhythm::Every(FAVORITE_SPACING),
            Self::Picture => Rhythm::Every(Duration::ZERO),
            Self::SignIn => Rhythm::AMinute(SIGN_INS_A_MINUTE),
            Self::Code => Rhythm::AMinute(CODES_A_MINUTE),
        }
    }

    /// Whether too many of these wait until there is room again. If not, they are
    /// turned away: nobody wants a password sent in a minute.
    const fn waits(self) -> bool {
        match self {
            Self::Look
            | Self::LookUp
            | Self::Search
            | Self::Wear
            | Self::Answer
            | Self::Part
            | Self::Invite
            | Self::Home
            | Self::Rate
            | Self::Profile
            | Self::RestOfProfile
            | Self::Note
            | Self::Favorite
            | Self::Picture => true,
            Self::SignIn | Self::Code => false,
        }
    }
}

pub struct Gate {
    spacing: Duration,
    rhythm: fn(Pace) -> Rhythm,
    times: Mutex<Times>,
    /// Someone went through or gave up, so it may be another one's turn.
    turn: Condvar,
}

#[derive(Default)]
struct Times {
    /// When the next request may start.
    next: Option<Instant>,
    closed_until: Option<Instant>,
    /// How often the platform said "too many" in a row.
    refusals: u32,
    /// The platform keeps failing, so it is left alone until then.
    resting_until: Option<Instant>,
    failures: u32,
    /// Everyone who waits, the next one first, and what they are about to do.
    waiting: BTreeMap<Place, Option<Pace>>,
    /// How many have come so far. It numbers them.
    came: u64,
    /// How many wait for their answer.
    under_way: usize,
    /// One of them changes something.
    is_changing: bool,
    /// One of them is a picture.
    has_picture: bool,
    /// When the next one of a kind may start.
    paces: BTreeMap<Pace, Instant>,
    /// When the last ones of a kind started, as many as may within a minute.
    recent: BTreeMap<Pace, VecDeque<Instant>>,
    /// When all of them went out within the last hour. With a second between two there
    /// are never many, and where nothing is between two, nobody counts.
    started: VecDeque<Instant>,
}

/// How many requests went to a platform within the last hour, also when nothing was there to
/// get them.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Asked {
    pub in_all: usize,
    /// The most within any minute of it.
    pub in_a_minute: usize,
}

/// A place in the line: how urgent it is, and when it came.
type Place = (Urgency, u64);

/// Somebody who waits for their turn. They leave the line when this goes.
#[must_use]
pub struct Ticket {
    gate: Arc<Gate>,
    place: Place,
}

impl Drop for Ticket {
    fn drop(&mut self) {
        self.gate.times().waiting.remove(&self.place);
        self.gate.turn.notify_all();
    }
}

/// Somebody's turn. Keep it until the answer is there.
#[must_use]
pub struct Turn {
    gate: Arc<Gate>,
    pace: Option<Pace>,
}

impl Drop for Turn {
    fn drop(&mut self) {
        let mut times = self.gate.times();
        times.under_way -= 1;
        // However it went, the next change waits from now on.
        if let Some(pace) = self.pace.filter(|pace| pace.is_change()) {
            times.is_changing = false;
            let pace = pace.holds_up();
            times.starts_now(pace, (self.gate.rhythm)(pace), Instant::now());
        } else if self.pace == Some(Pace::Picture) {
            times.has_picture = false;
        }
        drop(times);
        self.gate.turn.notify_all();
    }
}

impl Times {
    fn refuses(&self, even_if_resting: bool) -> Option<Problem> {
        let now = Instant::now();
        let lasts = |until: Option<Instant>| until.is_some_and(|until| now < until);
        if lasts(self.closed_until) {
            Some(Problem::TooManyRequests)
        } else if lasts(self.resting_until) && !even_if_resting {
            Some(Problem::ServiceDown)
        } else {
            None
        }
    }

    /// When something of this kind may happen again.
    fn starts(&self, pace: Option<Pace>) -> Option<Instant> {
        self.paces.get(&pace?).copied()
    }

    /// Notes that something of this kind starts now.
    fn starts_now(&mut self, pace: Pace, rhythm: Rhythm, now: Instant) {
        let next = match rhythm {
            Rhythm::Every(spacing) => Some(now + with_jitter(spacing)),
            Rhythm::AMinute(most) => {
                let recent = self.recent.entry(pace).or_default();
                recent.push_back(now);
                while recent.len() > most {
                    recent.pop_front();
                }
                let first = recent.front().filter(|_| recent.len() == most);
                first.map(|first| *first + MINUTE)
            }
        };
        self.paces.extend(next.map(|next| (pace, next)));
    }

    /// One more goes out now.
    fn count(&mut self, now: Instant) {
        self.forget_old(now);
        self.started.push_back(now);
    }

    fn forget_old(&mut self, now: Instant) {
        let is_old = |at: &Instant| now.duration_since(*at) >= HOUR;
        while self.started.front().is_some_and(is_old) {
            self.started.pop_front();
        }
    }

    fn asked(&self) -> Asked {
        let started = &self.started;
        let mut first = 0;
        let in_a_minute = started.iter().enumerate().map(|(number, at)| {
            while at.duration_since(started[first]) >= MINUTE {
                first += 1;
            }
            number + 1 - first
        });
        Asked {
            in_a_minute: in_a_minute.max().unwrap_or(0),
            in_all: started.len(),
        }
    }

    /// Whose turn it is next. Whoever has to keep their pace lets others by.
    fn next_in_line(&self, now: Instant) -> Option<Place> {
        let may_go = |pace: Option<Pace>| {
            let waits = self.is_changing && pace.is_some_and(Pace::is_change)
                || self.has_picture && pace == Some(Pace::Picture);
            !waits && self.starts(pace).is_none_or(|start| start <= now)
        };
        let mut waiting = self.waiting.iter();
        waiting
            .find(|(_, pace)| may_go(**pace))
            .map(|(place, _)| *place)
    }

    /// Whether as many changes are under way or wait as may.
    fn has_enough_changes(&self) -> bool {
        let waiting = self.waiting.values();
        let changes = waiting.filter(|pace| pace.is_some_and(Pace::is_change));
        changes.count() + usize::from(self.is_changing) >= CHANGES_AT_ONCE
    }
}

impl Ticket {
    /// The turn, if it has come. It counts from this moment, so what it is for has
    /// to happen right away. `even_if_resting` is for finding out whether a platform
    /// that kept failing is back.
    pub fn turn(&self, stop: &Stop, even_if_resting: bool) -> Result<Option<Turn>, Problem> {
        let mut times = self.gate.times();
        let turn = self.try_turn(&mut times, stop, even_if_resting)?;
        if turn.is_some() {
            times.count(Instant::now());
        }
        Ok(turn)
    }

    fn try_turn(
        &self,
        times: &mut Times,
        stop: &Stop,
        even_if_resting: bool,
    ) -> Result<Option<Turn>, Problem> {
        if stop.is_stopped() {
            return Err(Problem::Stopped);
        }
        if let Some(problem) = times.refuses(even_if_resting) {
            return Err(problem);
        }
        let now = Instant::now();
        let pace = times.waiting.get(&self.place).copied().flatten();
        let is_too_soon = times.starts(pace).is_some_and(|start| start > now);
        if is_too_soon && !pace.is_none_or(Pace::waits) {
            return Err(Problem::TooManyRequests);
        }
        let is_next = times.next_in_line(now) == Some(self.place);
        let has_room = times.under_way < REQUESTS_AT_ONCE;
        if !is_next || !has_room || times.next.is_some_and(|next| now < next) {
            return Ok(None);
        }
        times.next = Some(now + with_jitter(self.gate.spacing));
        times.under_way += 1;
        times.waiting.remove(&self.place);
        if pace.is_some_and(Pace::is_change) {
            times.is_changing = true;
        } else if let Some(pace) = pace {
            times.has_picture |= pace == Pace::Picture;
            times.starts_now(pace, (self.gate.rhythm)(pace), now);
        }
        let gate = self.gate.clone();
        Ok(Some(Turn { gate, pace }))
    }

    /// How long to wait before looking again. Nothing wakes whoever is stopped, so
    /// they look now and then.
    fn wait(&self, times: &Times) -> Duration {
        let now = Instant::now();
        let pace = times.waiting.get(&self.place).copied().flatten();
        let starts = times.starts(pace).max(times.next);
        let until = starts.filter(|start| *start > now);
        let until = until.map(|start| start.duration_since(now));
        until.map_or(STOP_IS_SEEN_AFTER, |wait| wait.min(STOP_IS_SEEN_AFTER))
    }
}

impl Gate {
    pub fn new() -> Self {
        Self {
            rhythm: Pace::rhythm,
            ..Self::spaced(REQUEST_SPACING)
        }
    }

    /// Lets everyone in at once, until the other side asks for a pause or keeps
    /// failing.
    pub fn open() -> Self {
        Self::spaced(Duration::ZERO)
    }

    fn spaced(spacing: Duration) -> Self {
        Self {
            spacing,
            rhythm: |_| Rhythm::Every(Duration::ZERO),
            times: Mutex::default(),
            turn: Condvar::new(),
        }
    }

    fn times(&self) -> MutexGuard<'_, Times> {
        self.times.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Gets a place in the line. `pace` says what for, when that has a limit of its
    /// own. With enough changes in the line there is no place for one more, however fast
    /// the others go.
    pub fn line_up(
        self: &Arc<Self>,
        urgency: Urgency,
        pace: Option<Pace>,
    ) -> Result<Ticket, Problem> {
        let mut times = self.times();
        // The second half belongs to a change that was let in already.
        let is_new = |pace: Pace| pace.is_change() && pace != Pace::RestOfProfile;
        if pace.is_some_and(is_new) && times.has_enough_changes() {
            return Err(Problem::TooManyRequests);
        }
        let place = (urgency, times.came);
        times.came += 1;
        times.waiting.insert(place, pace);
        let gate = self.clone();
        Ok(Ticket { gate, place })
    }

    /// Waits for this request's turn. It blocks, so never call it where the
    /// window is drawn. `even_if_resting` as in [`Ticket::turn`].
    pub fn enter(
        self: &Arc<Self>,
        urgency: Urgency,
        pace: Option<Pace>,
        stop: &Stop,
        even_if_resting: bool,
    ) -> Result<Turn, Problem> {
        let ticket = self.line_up(urgency, pace)?;
        let mut times = self.times();
        let outcome = loop {
            match ticket.try_turn(&mut times, stop, even_if_resting) {
                Ok(Some(turn)) => break Ok(turn),
                Ok(None) => {}
                Err(problem) => break Err(problem),
            }
            let wait = ticket.wait(&times);
            let woken = self.turn.wait_timeout(times, wait);
            times = woken.unwrap_or_else(PoisonError::into_inner).0;
        };
        // Leaving the line needs them, too.
        drop(times);
        outcome
    }

    /// The platform said "too many requests", and maybe for how long. A pause
    /// only ever gets longer.
    pub fn close(&self, asked: Option<Duration>) {
        let mut times = self.times();
        let doubled = COOLDOWN_FIRST.saturating_mul(1 << times.refusals.min(16));
        times.refusals = times.refusals.saturating_add(1);
        let pause = with_jitter(asked.unwrap_or(doubled.min(COOLDOWN_LONGEST)));
        let until = Instant::now() + pause;
        times.closed_until = times.closed_until.max(Some(until));
        drop(times);
        self.turn.notify_all();
    }

    /// Does what an answer with this status asks for. "Too many requests" is always a wish to
    /// wait. One that says that it is broken is so only when it says for how long.
    pub fn closes(&self, status: StatusCode, asked: Option<Duration>) {
        let is_too_many = status == StatusCode::TOO_MANY_REQUESTS;
        if is_too_many || status.is_server_error() && asked.is_some() {
            self.close(asked);
        }
    }

    /// Counts what goes out now. Whoever got in with [`Gate::enter`] can still find that
    /// nobody wants it anymore, so they say it themselves.
    pub fn count(&self) {
        self.times().count(Instant::now());
    }

    /// How many went out within the last hour.
    pub fn asked(&self) -> Asked {
        let mut times = self.times();
        times.forget_old(Instant::now());
        times.asked()
    }

    /// How long the pause the platform asked for still lasts.
    pub fn opens_in(&self) -> Duration {
        let until = self.times().closed_until;
        until.map_or(Duration::ZERO, |until| {
            until.saturating_duration_since(Instant::now())
        })
    }

    /// The platform answered normally. During a pause that answer is from before it, and
    /// says nothing about whether the next one has to be longer.
    pub fn answered(&self) {
        let mut times = self.times();
        if times
            .closed_until
            .is_none_or(|until| until <= Instant::now())
        {
            times.refusals = 0;
        }
        times.failures = 0;
        times.resting_until = None;
    }

    /// The platform is broken or did not answer. After a few times in a row it
    /// is left alone for a while.
    pub fn failed(&self) {
        let mut times = self.times();
        times.failures = times.failures.saturating_add(1);
        if times.failures >= FAILURES_IN_A_ROW {
            times.resting_until = Some(Instant::now() + PAUSE_AFTER_FAILURES);
        }
    }
}

/// The wait, and a little more.
pub fn with_jitter(wait: Duration) -> Duration {
    wait + wait.mul_f64(JITTER * fastrand::f64())
}

#[cfg(test)]
mod tests {
    use std::thread;

    use super::*;

    fn enter(gate: &Arc<Gate>) -> Result<(), Problem> {
        enter_for(gate, None)
    }

    fn enter_for(gate: &Arc<Gate>, pace: Option<Pace>) -> Result<(), Problem> {
        let turn = gate.enter(Urgency::Now, pace, &Stop::default(), false);
        turn.map(drop)
    }

    #[test]
    fn only_a_few_wait_for_their_answers_at_once() {
        let gate = Arc::new(Gate::open());
        let enter = || gate.enter(Urgency::Now, None, &Stop::default(), false);
        let mut turns: Vec<_> = (0..REQUESTS_AT_ONCE).map(|_| enter()).collect();
        thread::scope(|scope| {
            let next = scope.spawn(|| enter().map(drop));
            while gate.times().waiting.is_empty() {
                thread::yield_now();
            }
            assert_eq!(gate.times().under_way, REQUESTS_AT_ONCE);
            turns.pop();
            assert_eq!(next.join().expect("no panic"), Ok(()));
        });
        drop(turns);
        assert_eq!(gate.times().under_way, 0);
    }

    #[test]
    fn requests_keep_their_distance() {
        let spacing = Duration::from_secs_f64(0.04);
        let gate = Arc::new(Gate::spaced(spacing));
        let start = Instant::now();
        thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| enter(&gate).expect("the gate is open"));
            }
        });
        assert!(start.elapsed() >= spacing * 3);
    }

    #[test]
    fn what_the_user_waits_for_goes_first() {
        let gate = Arc::new(Gate::spaced(Duration::from_secs_f64(0.06)));
        enter(&gate).expect("the gate is open");
        let went = Mutex::new(Vec::new());
        let queue = [Urgency::Later, Urgency::Soon, Urgency::Later, Urgency::Now];
        thread::scope(|scope| {
            for (place, urgency) in queue.into_iter().enumerate() {
                let (gate, went) = (&gate, &went);
                scope.spawn(move || {
                    let turn = gate.enter(urgency, None, &Stop::default(), false);
                    assert!(turn.is_ok());
                    went.lock().expect("nobody panicked").push(place);
                });
                // So that they come in this order.
                while gate.times().waiting.len() <= place {
                    thread::yield_now();
                }
            }
        });
        assert_eq!(*went.lock().expect("nobody panicked"), [3, 1, 0, 2]);
    }

    /// The wait counts from when the last one really went, however long that one
    /// was in the line, and nobody else waits for it.
    #[test]
    fn the_same_thing_again_waits_longer_than_something_else() {
        let pace = Duration::from_secs_f64(0.25);
        let gate = Arc::new(Gate {
            rhythm: |_| Rhythm::Every(Duration::from_secs_f64(0.25)),
            ..Gate::spaced(Duration::from_secs_f64(0.02))
        });
        let went = Mutex::new(Vec::new());
        let queue = [
            Some(Pace::Answer),
            Some(Pace::Answer),
            None,
            Some(Pace::Search),
        ];
        let first = line_up(&gate, None);
        thread::scope(|scope| {
            for (place, what) in queue.into_iter().enumerate() {
                let (gate, went) = (&gate, &went);
                scope.spawn(move || {
                    enter_for(gate, what).expect("the gate is open");
                    let now = Instant::now();
                    went.lock().expect("nobody panicked").push((place, now));
                });
                while gate.times().waiting.len() <= place + 1 {
                    thread::yield_now();
                }
            }
            // All of them wait for longer than any of them has to.
            thread::sleep(pace);
            drop(first);
        });
        let went = went.into_inner().expect("nobody panicked");
        let order: Vec<_> = went.iter().map(|(place, _)| *place).collect();
        assert_eq!(order, [0, 2, 3, 1]);
        let between = went[3].1.duration_since(went[0].1);
        // Noting the time takes a moment, too.
        assert!(between >= pace.mul_f64(0.9), "{between:?}");
    }

    fn line_up(gate: &Arc<Gate>, pace: Option<Pace>) -> Ticket {
        let ticket = gate.line_up(Urgency::Now, pace);
        ticket.expect("a place in the line")
    }

    fn turn_for(gate: &Arc<Gate>, pace: Pace) -> (Ticket, Option<Turn>) {
        let ticket = line_up(gate, Some(pace));
        let turn = ticket.turn(&Stop::default(), false);
        (ticket, turn.expect("the gate is open"))
    }

    /// While one change waits for its answer, whatever it is about, the next one does
    /// not go out. Everything else does.
    #[test]
    fn one_change_at_a_time() {
        let gate = Arc::new(Gate::open());
        let (_, under_way) = turn_for(&gate, Pace::Part);
        assert!(under_way.is_some());
        for pace in [Pace::Part, Pace::Answer, Pace::Rate, Pace::Profile] {
            assert!(turn_for(&gate, pace).1.is_none(), "{pace:?}");
        }
        assert!(turn_for(&gate, Pace::Look).1.is_some());
        assert_eq!(enter(&gate), Ok(()));
        drop(under_way);
        assert!(turn_for(&gate, Pace::Answer).1.is_some());
    }

    /// Slow ones leave room for everything else, however many there are.
    #[test]
    fn one_picture_at_a_time() {
        let gate = Arc::new(Gate::open());
        let (_, under_way) = turn_for(&gate, Pace::Picture);
        assert!(under_way.is_some());
        let next = line_up(&gate, Some(Pace::Picture));
        let turn = || {
            next.turn(&Stop::default(), false)
                .map(|turn| turn.is_some())
        };
        assert_eq!(turn(), Ok(false));
        assert_eq!(enter(&gate), Ok(()));
        assert!(turn_for(&gate, Pace::Invite).1.is_some());
        drop(under_way);
        assert_eq!(turn(), Ok(true));
    }

    /// A slow platform must not get the next one right after its answer.
    #[test]
    fn the_wait_after_a_change_begins_with_its_answer() {
        const WAIT: Duration = Duration::from_secs(60);
        let gate = Arc::new(Gate {
            rhythm: |_| Rhythm::Every(WAIT),
            ..Gate::open()
        });
        let starts = |pace| gate.times().starts(Some(pace));
        let (_, first) = turn_for(&gate, Pace::Profile);
        assert_eq!(starts(Pace::Profile), None, "nobody knows yet");
        let answered = Instant::now();
        drop(first);
        let after_first = starts(Pace::Profile).expect("a wait");
        assert!(after_first >= answered + WAIT);

        // The rest of it goes at once, and the wait begins anew.
        let (_, rest) = turn_for(&gate, Pace::RestOfProfile);
        gate.times().paces.clear();
        let answered = Instant::now();
        drop(rest.expect("its turn"));
        let after_rest = starts(Pace::Profile).expect("a wait");
        assert!(after_rest >= answered + WAIT);
        assert_eq!(starts(Pace::RestOfProfile), None);
    }

    /// The one that is under way counts, too. Its own second half always gets in. Who
    /// comes when it is full is turned away for good, and not let in once the others
    /// went.
    #[test]
    fn only_so_many_changes_wait() {
        let gate = Arc::new(Gate::open());
        let (_, under_way) = turn_for(&gate, Pace::Profile);
        assert!(under_way.is_some());
        let mut line: Vec<_> = (1..CHANGES_AT_ONCE)
            .map(|_| line_up(&gate, Some(Pace::Part)))
            .collect();
        let has_turn = |ticket: &Ticket| {
            let turn = ticket.turn(&Stop::default(), false);
            turn.map(|turn| turn.is_some())
        };
        for ticket in &line {
            assert_eq!(has_turn(ticket), Ok(false));
        }
        // However urgent it is.
        for urgency in [Urgency::Now, Urgency::Later] {
            let too_many = gate.line_up(urgency, Some(Pace::Answer)).map(drop);
            assert_eq!(too_many, Err(Problem::TooManyRequests));
        }
        assert_eq!(enter(&gate), Ok(()), "everything else goes on");
        line.pop();
        let one_more = line_up(&gate, Some(Pace::Answer));
        assert_eq!(has_turn(&one_more), Ok(false));
        let rest = line_up(&gate, Some(Pace::RestOfProfile));
        assert_eq!(has_turn(&rest), Ok(false));
        drop(under_way);
        assert_eq!(has_turn(&line[0]), Ok(true));
    }

    /// Whatever is full lets everything else by.
    #[test]
    fn only_so_many_of_a_kind_start_within_a_minute() {
        let gate = Arc::new(Gate {
            rhythm: Pace::rhythm,
            ..Gate::open()
        });
        for _ in 0..SIGN_INS_A_MINUTE {
            assert_eq!(enter_for(&gate, Some(Pace::SignIn)), Ok(()));
        }
        let turned_away = Err(Problem::TooManyRequests);
        assert_eq!(enter_for(&gate, Some(Pace::SignIn)), turned_away);
        assert_eq!(enter_for(&gate, Some(Pace::Code)), Ok(()));

        for _ in 0..LOOKS_A_MINUTE {
            assert_eq!(enter_for(&gate, Some(Pace::Look)), Ok(()));
        }
        let looks = line_up(&gate, Some(Pace::Look));
        let turn = |ticket: &Ticket| ticket.turn(&Stop::default(), false).map(|it| it.is_some());
        assert_eq!(turn(&looks), Ok(false), "it waits");
        assert_eq!(enter(&gate), Ok(()));
        // What VRX looks up by itself takes no room from the user, and has a limit too.
        for _ in 0..LOOK_UPS_A_MINUTE {
            assert_eq!(enter_for(&gate, Some(Pace::LookUp)), Ok(()));
        }
        let look_up = line_up(&gate, Some(Pace::LookUp));
        assert_eq!(turn(&look_up), Ok(false));

        // As soon as the first one is a minute old, one more can start.
        let mut times = gate.times();
        let past = Instant::now().checked_sub(MINUTE).expect("no new computer");
        times.recent.entry(Pace::Look).or_default()[0] = past;
        times.recent.entry(Pace::Look).or_default()[1] = past;
        times.paces.insert(Pace::Look, past);
        drop(times);
        assert_eq!(turn(&looks), Ok(true));
        let one_more = line_up(&gate, Some(Pace::Look));
        assert_eq!(turn(&one_more), Ok(true));
        let too_many = line_up(&gate, Some(Pace::Look));
        assert_eq!(turn(&too_many), Ok(false));
    }

    #[test]
    fn whoever_is_stopped_leaves_the_queue() {
        let gate = Arc::new(Gate::spaced(Duration::from_secs(60)));
        enter(&gate).expect("the gate is open");
        let stop = Stop::default();
        thread::scope(|scope| {
            let waiting = scope.spawn(|| gate.enter(Urgency::Soon, None, &stop, false).map(drop));
            stop.now();
            assert_eq!(waiting.join().ok(), Some(Err(Problem::Stopped)));
        });
        assert!(gate.times().waiting.is_empty());
    }

    #[test]
    fn a_pause_lets_nothing_through_and_never_gets_shorter() {
        let gate = Arc::new(Gate::open());
        assert_eq!(enter(&gate), Ok(()));
        gate.close(Some(Duration::from_secs(60)));
        let until = gate.times().closed_until;
        gate.close(None);
        assert_eq!(enter(&gate), Err(Problem::TooManyRequests));
        assert_eq!(gate.times().closed_until, until);
        assert!(gate.opens_in() > Duration::from_secs(50));
    }

    #[test]
    fn unsaid_pauses_double_until_the_platform_answers() {
        let gate = Arc::new(Gate::open());
        let pause = || {
            gate.times().closed_until = None;
            gate.close(None);
            gate.opens_in()
        };
        let about = |pause: Duration, seconds: f64| {
            let share = pause.as_secs_f64() / seconds;
            share > 0.95 && share < 1.0 + JITTER
        };
        for seconds in [1.0, 2.0, 4.0, 8.0, 16.0, 30.0, 30.0] {
            assert!(about(pause(), seconds), "{seconds}");
            // To a question from before the pause.
            gate.answered();
        }
        gate.times().closed_until = None;
        gate.answered();
        assert!(about(pause(), 1.0));
    }

    #[test]
    fn someone_waiting_stops_when_the_platform_asks_for_a_pause() {
        let gate = Arc::new(Gate::spaced(Duration::from_secs(60)));
        enter(&gate).expect("the gate is open");
        thread::scope(|scope| {
            let waiting = scope.spawn(|| enter(&gate));
            while gate.times().waiting.is_empty() {
                thread::yield_now();
            }
            gate.close(None);
            assert_eq!(waiting.join().ok(), Some(Err(Problem::TooManyRequests)));
        });
    }

    #[test]
    fn a_platform_that_keeps_failing_is_left_alone() {
        let gate = Arc::new(Gate::open());
        for _ in 1..FAILURES_IN_A_ROW {
            gate.failed();
        }
        gate.answered();
        for _ in 0..FAILURES_IN_A_ROW {
            assert_eq!(enter(&gate), Ok(()));
            gate.failed();
        }
        assert_eq!(enter(&gate), Err(Problem::ServiceDown));
        let anyway = gate.enter(Urgency::Now, None, &Stop::default(), true);
        assert!(anyway.is_ok());
        gate.answered();
        assert_eq!(enter(&gate), Ok(()));
    }

    #[test]
    fn it_counts_what_went_through_within_the_last_hour() {
        let now = Instant::now() + HOUR * 2;
        let mut times = Times::default();
        // An hour and a half with one every two minutes, and ten at once in between.
        let later = |seconds| now - Duration::from_secs(seconds);
        for minute in (0..90).rev().step_by(2) {
            times.count(later(minute * 60 + 30));
            if minute == 41 {
                (0..10).for_each(|second| times.count(later(minute * 60 + 20 - second)));
            }
        }
        times.forget_old(now);
        let asked = times.asked();
        assert_eq!((asked.in_all, asked.in_a_minute), (30 + 10, 11));
        times.forget_old(now + HOUR);
        assert_eq!(times.asked(), Asked::default());

        // What is said over a live connection goes out with its turn. Whoever just gets
        // in says when.
        let gate = Arc::new(Gate::open());
        assert!(enter(&gate).is_ok());
        assert_eq!(gate.asked().in_all, 0);
        let turn = line_up(&gate, None).turn(&Stop::default(), false);
        assert!(matches!(turn, Ok(Some(_))));
        gate.count();
        assert_eq!(gate.asked().in_all, 2);
    }
}
