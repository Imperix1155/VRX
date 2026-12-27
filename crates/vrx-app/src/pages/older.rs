//! What friends did before anything VRX has in memory, for whoever looks for something on
//! the Activity page or goes back further. It is all in the history on this computer, and
//! no platform is asked.

use std::{
    rc::Rc,
    time::{Duration, SystemTime},
};

use gpui::{Context, Task};

use crate::{
    data::Entry,
    events::{Kind, Sought},
    history::{LookFor, Names, Owner, PAGE},
    store::Store,
};

/// What the user looks for in the file.
#[derive(Clone, PartialEq)]
pub struct Asked {
    /// Each account, with the last entry in memory where the file has older ones, and with
    /// the lowest number where only its names are of use.
    pub of: Vec<(Owner, i64)>,
    pub kind: Kind,
    pub sought: Sought,
    pub since: Option<SystemTime>,
    pub until: Option<SystemTime>,
    /// How often something was deleted. What was found before may be gone.
    pub deletions: u64,
}

impl Asked {
    /// Whether it is the same but for where the memory ends, and what was deleted since.
    fn is_like(&self, other: &Self) -> bool {
        let (of, deletions) = (other.of.clone(), other.deletions);
        let whose = |all: &Self| all.of.iter().map(|(owner, _)| owner.clone()).collect();
        let (mine, theirs): (Vec<Owner>, Vec<Owner>) = (whose(self), whose(other));
        let like_it = Self {
            of,
            deletions,
            ..self.clone()
        };
        mine == theirs && like_it == *other
    }
}

#[derive(Default)]
pub struct Older {
    asked: Option<Asked>,
    /// How many the user wants to see.
    most: usize,
    found: Rc<[Entry]>,
    /// How often something was deleted before that was read.
    found_after: u64,
    /// What friends are called and were, as far as the file knows.
    names: Names,
    /// The file said something about this already.
    has_answer: bool,
    has_more: bool,
    /// The file did not say.
    has_failed: bool,
    reading: Option<Task<()>>,
    /// Nobody waits for that: it only follows the memory, which ends later now.
    is_quiet: bool,
}

impl Older {
    /// Finds this, unless it did already.
    pub fn look_for(&mut self, asked: Asked, cx: &mut Context<Self>) {
        if self.asked.as_ref() == Some(&asked) {
            return;
        }
        let before = self.asked.replace(asked.clone());
        let is_like = before.as_ref().is_some_and(|before| before.is_like(&asked));
        let is_quiet = is_like && self.has_answer && !self.is_reading();
        if !is_like {
            (self.found, self.has_more) = (Rc::default(), false);
            self.has_answer = false;
            self.most = PAGE;
        }
        // Whoever types goes on in a moment.
        let types = !is_like && before.is_some_and(|before| before.sought != asked.sought);
        self.read(types, cx);
        self.is_quiet = is_quiet;
    }

    /// Nobody looks for anything.
    pub fn stop(&mut self) {
        if self.asked.is_some() {
            *self = Self::default();
        }
    }

    pub fn show_more(&mut self, cx: &mut Context<Self>) {
        if !self.has_failed {
            self.most += PAGE;
        }
        self.read(false, cx);
        cx.notify();
    }

    fn read(&mut self, waits: bool, cx: &mut Context<Self>) {
        let Some(asked) = self.asked.clone() else {
            return;
        };
        (self.has_failed, self.is_quiet) = (false, false);
        if asked.of.is_empty() {
            (self.found, self.has_more) = (Rc::default(), false);
            self.has_answer = true;
            self.reading = None;
            return;
        }
        let most = self.most;
        self.reading = Some(cx.spawn(async move |this, cx| {
            if waits {
                let moment = Duration::from_secs(1) / 4;
                cx.background_executor().timer(moment).await;
            }
            let Asked {
                of,
                kind,
                sought,
                since,
                until,
                deletions,
            } = asked;
            let what = LookFor {
                of,
                since,
                until,
                by_name: !sought.is_nothing(),
                has: Box::new(move |event, names| {
                    kind.has(&event.what) && sought.is_in(event, names)
                }),
            };
            // One more than that says whether there are more.
            let found = cx.update(|cx| Store::of(cx).history.look_for(cx, what, most + 1));
            let found = found.await;
            this.update(cx, |this, cx| {
                this.reading = None;
                this.has_failed = found.is_none();
                if this.found_after != deletions {
                    // What was found before may be gone. It stayed until now, so the page
                    // does not jump when only old things are tidied away.
                    (this.found, this.has_more) = (Rc::default(), false);
                    (this.has_answer, this.found_after) = (false, deletions);
                }
                if let Some((found, names)) = found {
                    this.names = names;
                    this.take_in(found, most);
                }
                cx.notify();
            })
            .ok();
        }));
    }

    /// The newest `most` of what is on file, and one more if there are more.
    fn take_in(&mut self, mut found: Vec<Entry>, most: usize) {
        let has_more = found.len() > most;
        found.truncate(most);
        // What the memory let go of comes before what was here, so as many as before no
        // longer go back as far. What the user sees stays.
        let last = found.last().map(|entry| entry.id);
        if has_more && self.found.first().map(|entry| entry.id) >= last {
            let further = self.found.iter().filter(|entry| Some(entry.id) < last);
            found.extend(further.cloned());
        }
        // The end of those was looked at before.
        if found.len() <= most {
            self.has_more = has_more;
        }
        self.has_answer = true;
        self.most = most.max(found.len());
        self.found = found.into();
    }

    pub const fn names(&self) -> &Names {
        &self.names
    }

    /// Without what is in memory by now.
    pub fn found(&self) -> impl Iterator<Item = &Entry> {
        let ends = self.asked.iter().flat_map(|asked| &asked.of);
        let ends: Vec<_> = ends.map(|(owner, end)| (owner.platform, *end)).collect();
        self.found.iter().filter(move |entry| {
            let is_older =
                |(platform, end): &(_, i64)| *platform == entry.event.platform && entry.id < *end;
            ends.iter().any(is_older)
        })
    }

    /// The oldest entry before which nothing is missing. Memory goes back further for one
    /// platform than for another, so what is older than this waits: more would come in
    /// between later. `None` when nothing is missing at all.
    pub fn complete_from(&self) -> Option<i64> {
        if self.has_answer {
            let last = self.found.last().filter(|_| self.has_more);
            return last.map(|entry| entry.id);
        }
        let of = self.asked.iter().flat_map(|asked| &asked.of);
        of.map(|(_, end)| *end).max()
    }

    /// The user waits for more.
    pub const fn is_reading(&self) -> bool {
        self.reading.is_some() && !self.is_quiet
    }

    pub const fn has_failed(&self) -> bool {
        self.has_failed
    }

    pub const fn has_more(&self) -> bool {
        self.has_more
    }
}

#[cfg(test)]
mod tests {
    use gpui::{AppContext, TestAppContext};
    use vrx_core::{Happening, Platform};

    use super::*;
    use crate::start::{set_up_sample, tests::Vrx};

    #[test]
    fn nothing_shows_before_everything_newer_is_there() {
        let cx = Vrx(TestAppContext::single());
        cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let page = i64::try_from(PAGE).unwrap();
        let mut asked = None;
        let older = cx.update(|cx| {
            let store = Store::of(cx);
            let owner = store.links.owner(Platform::ALL[0]).unwrap();
            let mut entry = store.data.events[0].clone();
            entry.event.platform = owner.platform;
            entry.event.what = Happening::Offline;
            let entries = (1..=page * 2).map(|id| Entry {
                id,
                ..entry.clone()
            });
            store.history.add(&owner, entries.collect());
            let asked_now = Asked {
                of: vec![(owner, page * 2 + 1)],
                kind: Kind::Offline,
                sought: Sought::new("", &store.data),
                since: None,
                until: None,
                deletions: store.history.deletions(),
            };
            asked = Some(asked_now.clone());
            cx.new(|cx| {
                let mut older = Older::default();
                assert_eq!(older.complete_from(), None);
                older.look_for(asked_now, cx);
                older
            })
        });
        let says = || {
            cx.read(|cx| {
                let older = older.read(cx);
                (older.found().count(), older.complete_from())
            })
        };
        assert_eq!(says(), (0, Some(page * 2 + 1)));
        cx.run_until_parked();
        assert_eq!(says(), (PAGE, Some(page + 1)));
        cx.update(|cx| older.update(cx, Older::show_more));
        assert_eq!(says(), (PAGE, Some(page + 1)));
        cx.run_until_parked();
        assert_eq!(says(), (PAGE * 2, None));

        // Friends do more, so the memory ends later. What the user got to stays, and nobody
        // waits for the rest.
        let mut asked = asked.unwrap();
        cx.update(|cx| older.update(cx, |older, _| older.most = PAGE));
        for more in [PAGE / 2, PAGE] {
            asked.of[0].1 += i64::try_from(more).unwrap();
            cx.update(|cx| {
                let store = Store::of(cx);
                let (owner, end) = &asked.of[0];
                let entry = |id| {
                    let mut entry = store.data.events[0].clone();
                    entry.event.platform = owner.platform;
                    (entry.id, entry.event.what) = (id, Happening::Offline);
                    entry
                };
                let entries = (*end - i64::try_from(more).unwrap()..*end).map(entry);
                store.history.add(owner, entries.collect());
                older.update(cx, |older, cx| {
                    older.look_for(asked.clone(), cx);
                    assert!(!older.is_reading());
                });
            });
            cx.run_until_parked();
        }
        assert_eq!(says(), (PAGE * 3 + PAGE / 2, None));

        // Only whoever looks for a name waits for the names.
        let has_names = |asked: Asked| {
            cx.update(|cx| older.update(cx, |older, cx| older.look_for(asked, cx)));
            cx.executor().advance_clock(Duration::from_secs(1));
            cx.run_until_parked();
            cx.read(|cx| !older.read(cx).names().is_empty())
        };
        asked.kind = Kind::All;
        assert!(!has_names(asked.clone()));
        asked.sought = cx.read(|cx| Sought::new("a", &Store::of(cx).data));
        assert!(has_names(asked));
    }
}
