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

impl GitHub for Gh {
    fn get(&self, path: &str) -> Result<Option<Value>> {
        match run(&mut self.api(path)) {
            Ok(answer) => Ok(Some(serde_json::from_slice(&answer)?)),
            Err(why) if why.to_string().contains("(HTTP 404)") => Ok(None),
            Err(why) => Err(why.context(format!("GitHub does not say what {path} is"))),
        }
    }

    fn all(&self, path: &str) -> Result<Vec<Value>> {
        let answer = run(self.api(path).args(["--paginate", "--slurp"]))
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
