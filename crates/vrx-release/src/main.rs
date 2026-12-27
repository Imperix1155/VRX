//! Checks and publishes a version of VRX. The workflows in .github/workflows and people use
//! the same commands, so that nothing about a release is decided in two places.

mod decide;
mod folder;
mod github;
mod notes;
mod publish;
mod version;
mod wait;

use std::{
    env,
    fs::OpenOptions,
    io::Write,
    path::Path,
    process::{Command, ExitCode},
};

use anyhow::{Result, bail, ensure};
use vrx_updates::Version;

use crate::{
    decide::{Decision, Facts, decide},
    github::{Gh, tagged},
    version::{branch, fits, read, tag, version_in, version_of, workspace},
};

const HELP: &str = "\
Checks and publishes a version of VRX. Without VERSION, it is the one in Cargo.toml.

  version                    says which version this is
  channel [VERSION] [BRANCH] says which channel a version is for, and whether it fits a branch
  notes [VERSION]            says what CHANGELOG.md has about a version
  files [VERSION]            says which files a release has
  sums FOLDER                writes the SHA-256 of all files into the folder
  check FOLDER [VERSION]     looks whether the folder has all of a release, and whether VRX
                             finds the right files with it

Only the workflows need these, and `gh` for them:

  plan BRANCH [BEFORE]       says whether a push publishes this version. BEFORE is the commit
                             before the push. Without it, somebody started this by hand.
  wait BRANCH COMMIT         waits until CI has passed on a commit
  publish FOLDER COMMIT      publishes the folder as a release of that commit";

/// What `git` has of Cargo.toml in another commit.
fn version_at(commit: &str) -> Option<Version> {
    let file = format!("{commit}:Cargo.toml");
    let shown = Command::new("git").args(["show", &file]).output().ok()?;
    version_of(&String::from_utf8(shown.stdout).ok()?)
}

/// Tells the steps after this one, when it runs in a workflow.
fn tell(lines: &str) -> Result<()> {
    let Some(file) = env::var_os("GITHUB_OUTPUT") else {
        return Ok(());
    };
    OpenOptions::new()
        .append(true)
        .open(file)?
        .write_all(lines.as_bytes())?;
    Ok(())
}

fn plan(workspace: &Path, version: &Version, branch: &str, before: &str) -> Result<()> {
    let github = Gh::new()?;
    let published = publish::published(&publish::releases(&github)?);
    let commit = env::var("GITHUB_SHA").unwrap_or_default();
    let decision = decide(&Facts {
        version,
        was: version_at(before),
        by_hand: before.is_empty(),
        branch,
        commit: &commit,
        tagged: tagged(&github, &tag(version))?,
        published: &published,
    })?;
    match decision {
        Decision::Publish => {
            let notes = notes::notes_in(workspace, version)?;
            println!("{version} goes to everybody on {branch}, with these notes:\n\n{notes}");
        }
        Decision::Nothing(why) => {
            println!("{why} Nothing to publish.");
            return tell("publish=false\n");
        }
    }
    tell(&format!("publish=true\nversion={version}\n"))
}

fn publish(workspace: &Path, version: &Version, folder: &str, commit: &str) -> Result<()> {
    // Nobody does this from their own computer by mistake.
    ensure!(
        env::var("GITHUB_ACTIONS").is_ok(),
        "Only the release workflow publishes. Merge a new version, or start it on GitHub."
    );
    let folder = Path::new(folder);
    folder::check(folder, version)?;
    let notes = notes::notes_in(workspace, version)?;
    let page = publish::publish(
        &Gh::new()?,
        &publish::Wanted {
            version,
            commit,
            notes: &notes,
            folder,
        },
    )?;
    println!("{version} is out: {page}");
    Ok(())
}

fn run(arguments: &[&str]) -> Result<()> {
    let workspace = workspace()?;
    let here = version_in(&workspace)?;
    let or_here = |text: Option<&&str>| text.map_or(Ok(here.clone()), |text| read(text));
    match arguments {
        ["version"] => println!("{here}"),
        ["channel", rest @ ..] if rest.len() < 3 => {
            let version = or_here(rest.first())?;
            if let Some(on) = rest.get(1) {
                fits(&version, on)?;
            }
            println!(
                "{} from the branch {}",
                version.channel_name(),
                branch(&version)?
            );
        }
        ["notes", rest @ ..] if rest.len() < 2 => {
            println!("{}", notes::notes_in(&workspace, &or_here(rest.first())?)?);
        }
        ["files", rest @ ..] if rest.len() < 2 => {
            println!("{}", version::files(&or_here(rest.first())?).join("\n"));
        }
        ["sums", folder] => folder::write_sums(Path::new(folder))?,
        ["check", folder, rest @ ..] if rest.len() < 2 => {
            let version = or_here(rest.first())?;
            folder::check(Path::new(folder), &version)?;
            println!("{folder} has all of {version}, and VRX finds the right files with it.");
        }
        ["plan", branch] => plan(&workspace, &here, branch, "")?,
        ["plan", branch, before] => plan(&workspace, &here, branch, before)?,
        ["wait", branch, commit] => wait::wait(&Gh::new()?, branch, commit)?,
        ["publish", folder, commit] => publish(&workspace, &here, folder, commit)?,
        ["help" | "--help" | "-h"] => println!("{HELP}"),
        _ => bail!("Nobody knows this command.\n\n{HELP}"),
    }
    Ok(())
}

fn main() -> ExitCode {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let arguments: Vec<&str> = arguments.iter().map(String::as_str).collect();
    let Err(why) = run(&arguments) else {
        return ExitCode::SUCCESS;
    };
    let why = format!("{why:#}");
    if env::var_os("GITHUB_ACTIONS").is_some() {
        // So it shows on the page of the run, too. One line is all that has room there.
        println!("::error::{}", why.replace('\n', "%0A"));
    }
    eprintln!("{why}");
    ExitCode::FAILURE
}
