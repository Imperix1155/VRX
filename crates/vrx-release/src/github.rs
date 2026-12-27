//! What GitHub knows about releases, asked with its own tool `gh`.

use std::{path::Path, process::Command, thread, time::Duration};

use anyhow::{Context, Result, bail, ensure};
use serde_json::Value;

/// What the rest of this program needs from GitHub. Tests play it.
pub trait GitHub {
    /// `None` when there is no such thing.
    fn get(&self, path: &str) -> Result<Option<Value>>;
    /// All of a list, however long it is.
    fn all(&self, path: &str) -> Result<Vec<Value>>;
    fn send(&self, method: &str, path: &str, body: &Value) -> Result<()>;
    /// Makes a release that nobody sees yet, with all files of the folder.
    fn draft(&self, draft: &Draft) -> Result<()>;
    /// Gives it a moment.
    fn wait(&self, time: Duration);
}

pub struct Draft<'a> {
    pub tag: &'a str,
    pub title: &'a str,
    pub notes: &'a str,
    pub is_early: bool,
    pub folder: &'a Path,
    pub files: Vec<&'a str>,
}

/// The real one, for one repository. `gh` takes the key from `GH_TOKEN`.
pub struct Gh {
    repository: String,
}

impl Gh {
    /// The repository whose workflow this is, or else VRX's own.
    pub fn new() -> Result<Self> {
        let here = std::env::var("GITHUB_REPOSITORY").ok();
        let theirs = vrx_updates::PAGE.strip_prefix("https://github.com/");
        let theirs = theirs.and_then(|page| page.strip_suffix("/releases"));
        let repository = here.or(theirs.map(str::to_owned));
        let repository = repository.context("Nobody says which repository this is")?;
        Ok(Self { repository })
    }

    fn api(&self, path: &str) -> Command {
        let mut gh = Command::new("gh");
        gh.args(["api", "--header", "X-GitHub-Api-Version: 2022-11-28"])
            .arg(format!("repos/{}/{path}", self.repository));
        gh
    }
}

/// What it says, or why it did not work.
fn run(gh: &mut Command) -> Result<Vec<u8>> {
    let output = gh
        .output()
        .context("Cannot start gh, see https://cli.github.com")?;
    if !output.status.success() {
        bail!("{}", String::from_utf8_lossy(&output.stderr).trim());
    }
    Ok(output.stdout)
}

/// How long it waits before it asks again. After the last one it gives up.
const PAUSES: [Duration; 3] = [
    Duration::from_secs(5),
    Duration::from_secs(20),
    Duration::from_secs(60),
];

/// Asks again when the connection broke or GitHub has trouble of its own. Only for what
/// changes nothing: anything else may have arrived although the answer did not.
fn read(gh: &mut Command) -> Result<Vec<u8>> {
    patiently(|| run(gh), thread::sleep)
}

fn patiently<T>(mut ask: impl FnMut() -> Result<T>, wait: impl Fn(Duration)) -> Result<T> {
    for pause in PAUSES {
        match ask() {
            // GitHub understood, and says no. It would say so again.
            Err(why) if !why.to_string().contains("(HTTP 4") => {
                eprintln!("{why:#}. Asking again in {} seconds", pause.as_secs());
                wait(pause);
            }
            answer => return answer,
        }
    }
    ask()
}

impl GitHub for Gh {
    fn get(&self, path: &str) -> Result<Option<Value>> {
        match read(&mut self.api(path)) {
            Ok(answer) => Ok(Some(serde_json::from_slice(&answer)?)),
            Err(why) if why.to_string().contains("(HTTP 404)") => Ok(None),
            Err(why) => Err(why.context(format!("GitHub does not say what {path} is"))),
        }
    }

    fn all(&self, path: &str) -> Result<Vec<Value>> {
        let answer = read(self.api(path).args(["--paginate", "--slurp"]))
            .with_context(|| format!("GitHub does not list {path}"))?;
        let pages: Vec<Vec<Value>> = serde_json::from_slice(&answer)?;
        Ok(pages.into_iter().flatten().collect())
    }

    fn send(&self, method: &str, path: &str, body: &Value) -> Result<()> {
        let mut gh = self.api(path);
        gh.args(["--method", method]);
        // `gh` sends the fields one by one: text as it is, and true and false as such.
        for (name, value) in body.as_object().into_iter().flatten() {
            let (flag, value) = match value.as_str() {
                Some(text) => ("--raw-field", text.to_owned()),
                None => ("--field", value.to_string()),
            };
            gh.arg(flag).arg(format!("{name}={value}"));
        }
        run(&mut gh).with_context(|| format!("GitHub refused to {method} {path}"))?;
        Ok(())
    }

    fn draft(&self, draft: &Draft) -> Result<()> {
        let mut gh = Command::new("gh");
        gh.args(["release", "create", draft.tag, "--draft"])
            .args([
                "--repo",
                &self.repository,
                "--title",
                draft.title,
                "--notes",
                draft.notes,
            ])
            .arg(format!("--prerelease={}", draft.is_early))
            .args(draft.files.iter().map(|name| draft.folder.join(name)));
        run(&mut gh).context("The files did not get to GitHub")?;
        Ok(())
    }

    fn wait(&self, time: Duration) {
        thread::sleep(time);
    }
}

/// The text at this name.
pub fn text<'a>(value: &'a Value, name: &str) -> Result<&'a str> {
    let text = value.get(name).and_then(Value::as_str);
    text.with_context(|| format!("GitHub does not say \"{name}\""))
}

/// The commit that a tag is on.
pub fn tagged(github: &dyn GitHub, tag: &str) -> Result<Option<String>> {
    let Some(found) = github.get(&format!("git/ref/tags/{tag}"))? else {
        return Ok(None);
    };
    let object = found
        .get("object")
        .context("GitHub does not say what the tag is on")?;
    ensure!(
        text(object, "type")? == "commit",
        "The tag {tag} was not made by the release workflow"
    );
    Ok(Some(text(object, "sha")?.to_owned()))
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use super::*;

    /// How it goes when GitHub answers with these, the last one over and over, and how long
    /// it waited in between.
    fn asked(answers: &[Result<u8, &'static str>]) -> (Result<u8>, usize, Vec<Duration>) {
        let (asked, waited) = (Cell::new(0), RefCell::new(Vec::new()));
        let answer = patiently(
            || {
                let answer = answers[asked.get().min(answers.len() - 1)];
                asked.set(asked.get() + 1);
                answer.map_err(anyhow::Error::msg)
            },
            |pause| waited.borrow_mut().push(pause),
        );
        (answer, asked.get(), waited.into_inner())
    }

    #[test]
    fn a_broken_connection_is_no_answer() {
        let broken = Err("dial tcp 192.0.2.1:443: i/o timeout");
        let trouble = Err("gh: Bad Gateway (HTTP 502)");
        let (answer, times, waited) = asked(&[broken, trouble, Ok(7)]);
        assert_eq!((answer.unwrap(), times), (7, 3));
        assert_eq!(waited, PAUSES[..2]);

        let (answer, times, waited) = asked(&[broken]);
        assert!(answer.unwrap_err().to_string().contains("i/o timeout"));
        assert_eq!((times, waited.as_slice()), (4, PAUSES.as_slice()));
    }

    #[test]
    fn a_no_is_an_answer() {
        for no in ["gh: Not Found (HTTP 404)", "gh: Forbidden (HTTP 403)"] {
            let (answer, times, waited) = asked(&[Err(no)]);
            assert_eq!(answer.unwrap_err().to_string(), no);
            assert_eq!((times, waited.len()), (1, 0));
        }
    }
}
