//! Puts a release on GitHub, all at once.
//!
//! VRX asks GitHub which releases there are, so a release must have its files before anybody
//! can see it. First comes a draft, which nobody sees, with all files. Then the tag. Then the
//! draft becomes a release. When something goes wrong on the way, the draft is left, and
//! maybe the tag. The next try uses that tag, and begins by throwing the draft away.

use std::{collections::BTreeMap, path::Path, time::Duration};

use anyhow::{Context, Error, Result, bail, ensure};
use serde_json::{Value, json};
use vrx_updates::Version;

use crate::{
    decide::{is_latest, is_newest},
    folder::{Sum, sums},
    github::{Draft, GitHub, tagged, text},
    version::{read, tag},
};

/// Who the release workflow is on GitHub. Drafts of anybody else stay.
const WORKFLOW: &str = "github-actions[bot]";
/// How often it looks for what it just made, and what is between.
const LOOKS: usize = 10;
const LOOKS_EVERY: Duration = Duration::from_secs(3);

/// What to publish.
pub struct Wanted<'a> {
    pub version: &'a Version,
    pub commit: &'a str,
    pub notes: &'a str,
    pub folder: &'a Path,
}

fn is(value: &Value, name: &str) -> bool {
    value.get(name).and_then(Value::as_bool).unwrap_or_default()
}

fn number(release: &Value) -> Result<u64> {
    let number = release.get("id").and_then(Value::as_u64);
    number.context("GitHub does not say which release it is")
}

fn page(release: &Value) -> &str {
    text(release, "html_url").unwrap_or("the page with all releases")
}

/// Every release that somebody can have, by its version.
pub fn published(releases: &[Value]) -> Vec<Version> {
    let theirs = releases.iter().filter(|release| !is(release, "draft"));
    theirs
        .filter_map(|release| read(text(release, "tag_name").ok()?).ok())
        .collect()
}

/// All releases, and drafts when this may see them.
pub fn releases(github: &dyn GitHub) -> Result<Vec<Value>> {
    github.all("releases?per_page=100")
}

/// The ones of a tag. More than one can wait as a draft.
fn of_tag(github: &dyn GitHub, tag: &str) -> Result<Vec<Value>> {
    let mut releases = releases(github)?;
    releases.retain(|release| text(release, "tag_name").is_ok_and(|name| name == tag));
    Ok(releases)
}

/// Whether GitHub has exactly these files, whole.
fn has(release: &Value, files: &BTreeMap<String, Sum>) -> bool {
    let assets = release.get("assets").and_then(Value::as_array);
    let assets = assets.map(Vec::as_slice).unwrap_or_default();
    let is_there = |asset: &Value| {
        let sum = files.get(text(asset, "name").ok()?)?;
        let is_whole = text(asset, "state").ok()? == "uploaded"
            && asset.get("size")?.as_u64()? == sum.size
            && text(asset, "digest").ok()?.strip_prefix("sha256:")? == sum.sha256;
        is_whole.then_some(())
    };
    assets.len() == files.len() && assets.iter().all(|asset| is_there(asset).is_some())
}

/// Throws away what an earlier try left. A draft that somebody wrote stays, and stops this.
fn clear(github: &dyn GitHub, drafts: &[Value]) -> Result<()> {
    for draft in drafts {
        let author = draft.pointer("/author/login").and_then(Value::as_str);
        ensure!(
            author == Some(WORKFLOW),
            "Somebody made a draft for this version already: {}. Delete it, then try again.",
            page(draft)
        );
        github.send(
            "DELETE",
            &format!("releases/{}", number(draft)?),
            &json!({}),
        )?;
    }
    Ok(())
}

/// Looks until GitHub has the draft that was just made, and all of its files.
fn drafted(github: &dyn GitHub, tag: &str, files: &BTreeMap<String, Sum>) -> Result<u64> {
    for _ in 0..LOOKS {
        if let [draft] = of_tag(github, tag)?.as_slice()
            && is(draft, "draft")
            && has(draft, files)
        {
            return number(draft);
        }
        github.wait(LOOKS_EVERY);
    }
    bail!("The draft for {tag} does not have exactly these files. Nothing was published.")
}

/// Whether everybody can see it.
enum Shown {
    Yes,
    /// Nobody can.
    No(Error),
    /// GitHub does not say.
    Unknown(Error),
}

/// Shows it to everybody. When GitHub does not answer, it may have done it all the same.
fn show(github: &dyn GitHub, release: u64, how: &Value) -> Shown {
    let path = format!("releases/{release}");
    let Err(why) = github.send("PATCH", &path, how) else {
        return Shown::Yes;
    };
    for _ in 0..LOOKS {
        github.wait(LOOKS_EVERY);
        match github.get(&path) {
            Ok(Some(release)) if is(&release, "draft") => {}
            Ok(Some(_)) => return Shown::Yes,
            Ok(None) | Err(_) => return Shown::Unknown(why),
        }
    }
    Shown::No(why)
}

/// Returns the address of the release.
pub fn publish(github: &dyn GitHub, wanted: &Wanted) -> Result<String> {
    let Wanted {
        version,
        commit,
        notes,
        folder,
    } = wanted;
    let tag = tag(version);
    let files = sums(folder)?;
    let is_here = tagged(github, &tag)?;
    ensure!(
        is_here.as_deref().is_none_or(|on| on == *commit),
        "The tag {tag} is on another commit. Take another version."
    );

    let all = of_tag(github, &tag)?;
    let (drafts, mut out): (Vec<_>, Vec<_>) = all.into_iter().partition(|it| is(it, "draft"));
    if let Some(release) = out.pop() {
        // An earlier try got all the way, and only its end is missing.
        ensure!(
            is_here.is_some() && has(&release, &files),
            "{version} is published already, with other files: {}. Take another version.",
            page(&release)
        );
        return Ok(page(&release).to_owned());
    }
    // A newer one may have come out while this one was built.
    is_newest(version, &published(&releases(github)?))?;
    clear(github, &drafts)?;
    github.draft(&Draft {
        tag: &tag,
        title: &version.to_string(),
        notes,
        is_early: !version.is_finished(),
        folder,
        files: files.keys().map(String::as_str).collect(),
    })?;
    let draft = drafted(github, &tag, &files)?;
    let is_latest = is_latest(version, &published(&releases(github)?));
    let how = json!({
        "draft": false,
        "prerelease": !version.is_finished(),
        "make_latest": is_latest.to_string(),
    });

    // A release would make its tag by itself, but then GitHub refuses a commit whose
    // workflows are not those of the main branch.
    if is_here.is_none() {
        let on = json!({ "ref": format!("refs/tags/{tag}"), "sha": commit });
        github.send("POST", "git/refs", &on)?;
    }
    match show(github, draft, &how) {
        Shown::Yes => {}
        // Somebody may have it already, and their links go through the tag.
        Shown::Unknown(why) => {
            return Err(why.context("GitHub does not say whether it is out. Try again"));
        }
        Shown::No(why) => {
            // Without a release, the tag would only be in the way.
            if is_here.is_none() {
                github
                    .send("DELETE", &format!("git/refs/tags/{tag}"), &json!({}))
                    .context("The tag is there without a release")?;
            }
            return Err(why.context("Nothing was published"));
        }
    }
    let release = github.get(&format!("releases/tags/{tag}"))?;
    let release = release.context("GitHub does not show the release yet")?;
    ensure!(
        has(&release, &files),
        "{} is out, but not with these files",
        page(&release)
    );
    Ok(page(&release).to_owned())
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use tempfile::TempDir;

    use super::*;
    use crate::folder::tests::release;

    /// What can go wrong once.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum Fails {
        /// Only some files get there.
        Upload,
        /// One is cut short on the way, and nobody says so.
        Short,
        Tag,
        Show,
        /// It works, but the answer does not come back.
        Answer,
        /// The same, and then GitHub says nothing at all.
        Silence,
        Clear,
    }

    /// A GitHub that keeps everything here, and says when somebody could see a release that
    /// is not whole.
    struct Pretend {
        releases: RefCell<Vec<Value>>,
        tag: RefCell<Option<String>>,
        fails: Cell<Option<Fails>>,
        next: Cell<u64>,
        files: usize,
    }

    impl Pretend {
        fn new(releases: Vec<Value>) -> Self {
            Self {
                releases: RefCell::new(releases),
                tag: RefCell::default(),
                fails: Cell::default(),
                next: Cell::new(100),
                files: 7,
            }
        }

        fn fails(&self, at: Fails) -> bool {
            let is_now = self.fails.get() == Some(at);
            if is_now {
                self.fails.set(None);
            }
            is_now
        }

        fn out(&self) -> Vec<Value> {
            let releases = self.releases.borrow();
            let mut out: Vec<_> = releases
                .iter()
                .filter(|it| !is(it, "draft"))
                .cloned()
                .collect();
            out.retain(|release| number(release).unwrap() >= 100);
            for release in &out {
                assert_eq!(release["assets"].as_array().unwrap().len(), self.files);
                assert!(self.tag.borrow().is_some());
            }
            out
        }
    }

    fn is_number(release: &Value, text: &str) -> bool {
        text.parse() == Ok(number(release).unwrap())
    }

    impl GitHub for Pretend {
        fn get(&self, path: &str) -> Result<Option<Value>> {
            if path.starts_with("git/ref/tags/") {
                let tag = self.tag.borrow();
                let on = |sha: &String| json!({ "object": { "type": "commit", "sha": sha } });
                return Ok(tag.as_ref().map(on));
            }
            ensure!(!self.fails(Fails::Silence), "no answer either");
            let what = path.strip_prefix("releases/").unwrap();
            let releases = self.releases.borrow();
            let is_it = |release: &&Value| match what.strip_prefix("tags/") {
                Some(tag) => release["tag_name"] == tag && !is(release, "draft"),
                None => is_number(release, what),
            };
            Ok(releases.iter().find(is_it).cloned())
        }

        fn all(&self, _: &str) -> Result<Vec<Value>> {
            self.out();
            Ok(self.releases.borrow().clone())
        }

        fn send(&self, method: &str, path: &str, body: &Value) -> Result<()> {
            match (method, path) {
                ("POST", "git/refs") => {
                    ensure!(!self.fails(Fails::Tag), "no tag");
                    assert_eq!(body["ref"], "refs/tags/v2.0.0-dev.2");
                    *self.tag.borrow_mut() = Some(body["sha"].as_str().unwrap().to_owned());
                }
                ("DELETE", "git/refs/tags/v2.0.0-dev.2") => *self.tag.borrow_mut() = None,
                ("DELETE", path) => {
                    ensure!(!self.fails(Fails::Clear), "not deleted");
                    let number = path.strip_prefix("releases/").unwrap();
                    self.releases
                        .borrow_mut()
                        .retain(|it| !is_number(it, number));
                }
                ("PATCH", path) => {
                    ensure!(!self.fails(Fails::Show), "not shown");
                    let number = path.strip_prefix("releases/").unwrap();
                    let mut releases = self.releases.borrow_mut();
                    let mut it = releases.iter_mut().find(|it| is_number(it, number));
                    let release = it.as_mut().unwrap().as_object_mut().unwrap();
                    release.extend(body.as_object().unwrap().clone());
                    drop(releases);
                    self.out();
                    let is_silent = self.fails.get() == Some(Fails::Silence);
                    ensure!(!self.fails(Fails::Answer) && !is_silent, "no answer");
                }
                (method, path) => unreachable!("{method} {path}"),
            }
            Ok(())
        }

        fn draft(&self, draft: &Draft) -> Result<()> {
            let sums = sums(draft.folder)?;
            let mut assets: Vec<_> = draft
                .files
                .iter()
                .map(|name| {
                    let Sum { size, sha256 } = &sums[*name];
                    json!({ "name": name, "size": size, "digest": format!("sha256:{sha256}"),
                        "state": "uploaded" })
                })
                .collect();
            let stops = self.fails(Fails::Upload);
            if stops {
                assets.truncate(2);
            }
            if self.fails(Fails::Short) {
                assets[1]["size"] = json!(1);
            }
            let id = self.next.replace(self.next.get() + 1);
            self.releases.borrow_mut().push(json!({
                "id": id, "tag_name": draft.tag, "draft": true, "prerelease": draft.is_early,
                "author": { "login": WORKFLOW }, "assets": assets, "body": draft.notes,
                "html_url": format!("https://example.com/{id}"),
            }));
            ensure!(!stops, "no more");
            Ok(())
        }

        fn wait(&self, _: Duration) {}
    }

    fn try_it(github: &Pretend, folder: &TempDir, commit: &str) -> Result<String> {
        let version = read("2.0.0-dev.2").unwrap();
        let folder = folder.path();
        publish(
            github,
            &Wanted {
                version: &version,
                commit,
                notes: "- New.",
                folder,
            },
        )
    }

    fn folder() -> TempDir {
        release(&read("2.0.0-dev.2").unwrap())
    }

    #[test]
    fn a_release_is_there_with_everything_at_once() {
        let github = Pretend::new(vec![
            json!({ "id": 1, "tag_name": "v1.5.2", "draft": false }),
        ]);
        assert_eq!(
            try_it(&github, &folder(), "a1").unwrap(),
            "https://example.com/100"
        );
        let out = github.out();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["prerelease"], true);
        assert_eq!(out[0]["make_latest"], "false");
        assert_eq!(out[0]["body"], "- New.");
        assert_eq!(github.tag.borrow().as_deref(), Some("a1"));
    }

    #[test]
    fn a_failed_try_leaves_nothing_and_the_next_one_works() {
        for fails in [Fails::Upload, Fails::Short, Fails::Tag, Fails::Show] {
            let github = Pretend::new(Vec::new());
            github.fails.set(Some(fails));
            assert!(try_it(&github, &folder(), "a1").is_err(), "{fails:?}");
            assert!(
                github.out().is_empty() && github.tag.borrow().is_none(),
                "{fails:?}"
            );
            assert_eq!(github.releases.borrow().len(), 1, "the draft");

            // Even when that one stops at the draft that is left.
            github.fails.set(Some(Fails::Clear));
            assert!(try_it(&github, &folder(), "a1").is_err(), "{fails:?}");
            assert!(github.out().is_empty());

            try_it(&github, &folder(), "a1").unwrap();
            assert_eq!(github.out().len(), 1);
            assert_eq!(github.releases.borrow().len(), 1, "no draft is left");
        }
    }

    #[test]
    fn it_is_out_although_the_answer_got_lost() {
        let github = Pretend::new(Vec::new());
        github.fails.set(Some(Fails::Answer));
        let folder = folder();
        let page = try_it(&github, &folder, "a1").unwrap();
        // Once more changes nothing.
        assert_eq!(try_it(&github, &folder, "a1").unwrap(), page);
        assert_eq!(github.releases.borrow().len(), 1);
        // The same version with something else in it does not go.
        std::fs::write(folder.path().join("dev.yml"), "other").unwrap();
        assert!(try_it(&github, &folder, "a1").is_err());
        assert!(try_it(&github, &folder, "b2").is_err());
        assert_eq!(github.releases.borrow().len(), 1);
    }

    #[test]
    fn what_may_be_out_keeps_its_tag() {
        let github = Pretend::new(Vec::new());
        github.fails.set(Some(Fails::Silence));
        let folder = folder();
        assert!(try_it(&github, &folder, "a1").is_err());
        assert_eq!(github.out().len(), 1, "it is out, and nobody said so");
        assert_eq!(github.tag.borrow().as_deref(), Some("a1"));
        try_it(&github, &folder, "a1").unwrap();
        assert_eq!(github.releases.borrow().len(), 1);
    }

    #[test]
    fn a_tag_that_was_there_before_stays() {
        let github = Pretend::new(Vec::new());
        *github.tag.borrow_mut() = Some("a1".into());
        github.fails.set(Some(Fails::Show));
        assert!(try_it(&github, &folder(), "a1").is_err());
        assert!(github.out().is_empty());
        assert_eq!(github.tag.borrow().as_deref(), Some("a1"));
    }

    /// Two versions are built at once, and the older one takes longer.
    #[test]
    fn an_older_one_does_not_come_out_after_a_newer_one() {
        for (newer, is_out) in [("v2.0.0-dev.3", false), ("v2.0.0", false), ("v1.9.0", true)] {
            let release = json!({ "id": 5, "tag_name": newer, "draft": false });
            let github = Pretend::new(vec![release]);
            assert_eq!(try_it(&github, &folder(), "a1").is_ok(), is_out, "{newer}");
            assert_eq!(github.out().len(), usize::from(is_out));
            assert_eq!(github.tag.borrow().is_some(), is_out);
        }
    }

    #[test]
    fn it_leaves_alone_what_others_made() {
        let draft = json!({ "id": 5, "tag_name": "v2.0.0-dev.2", "draft": true,
                            "author": { "login": "somebody" } });
        let github = Pretend::new(vec![draft]);
        assert!(try_it(&github, &folder(), "a1").is_err());
        assert_eq!(github.releases.borrow().len(), 1);

        let github = Pretend::new(Vec::new());
        *github.tag.borrow_mut() = Some("b2".into());
        assert!(try_it(&github, &folder(), "a1").is_err());
        assert_eq!(github.tag.borrow().as_deref(), Some("b2"));
        assert!(github.releases.borrow().is_empty());
    }
}
