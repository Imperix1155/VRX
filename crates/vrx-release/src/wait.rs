//! Waits until CI has looked at a commit.

use std::time::Duration;

use anyhow::{Result, bail};
use serde_json::Value;

use crate::github::{GitHub, text};

/// The job that says how all of them went. Branches are protected with this name, too.
const LAST_JOB: &str = "ci-success";
const LOOKS_EVERY: Duration = Duration::from_secs(30);
/// How often it looks until it gives up: an hour and a half.
const LOOKS: u32 = 180;
/// The same when CI has not even begun: ten minutes.
const LOOKS_FOR_A_RUN: u32 = 20;

#[derive(Debug, PartialEq, Eq)]
enum State {
    NotBegun,
    Runs,
    Passed,
    Failed(String),
}

/// Only the run for the push itself counts. The one for a pull request looked at what it
/// would become, and that can be something else.
fn state(github: &dyn GitHub, branch: &str, commit: &str) -> Result<State> {
    let runs = format!(
        "actions/workflows/ci.yml/runs?event=push&branch={branch}&head_sha={commit}&per_page=1"
    );
    let runs = github.get(&runs)?.unwrap_or_default();
    let Some(run) = runs.pointer("/workflow_runs/0") else {
        return Ok(State::NotBegun);
    };
    let number = run.get("id").and_then(Value::as_u64).unwrap_or_default();
    let jobs = format!("actions/runs/{number}/jobs?filter=latest&per_page=100");
    let jobs = github.get(&jobs)?.unwrap_or_default();
    let jobs = jobs.get("jobs").and_then(Value::as_array);
    let is_last = |job: &&Value| text(job, "name").is_ok_and(|name| name == LAST_JOB);
    let last = jobs.and_then(|jobs| jobs.iter().find(is_last));
    let is_over = |value: &Value| text(value, "status").is_ok_and(|status| status == "completed");
    let how = |value: &Value| {
        let how = text(value, "conclusion").unwrap_or("nothing");
        let page = text(value, "html_url").unwrap_or_default();
        State::Failed(format!("{how}, see {page}"))
    };
    Ok(match last {
        Some(job) if !is_over(job) => State::Runs,
        Some(job) if text(job, "conclusion").is_ok_and(|how| how == "success") => State::Passed,
        Some(job) => how(job),
        None if is_over(run) => how(run),
        None => State::Runs,
    })
}

pub fn wait(github: &dyn GitHub, branch: &str, commit: &str) -> Result<()> {
    for look in 0..LOOKS {
        match state(github, branch, commit) {
            Ok(State::Passed) => return Ok(()),
            Ok(State::Failed(how)) => {
                bail!("CI did not pass on {commit}: {how}. Nothing was published.");
            }
            Ok(State::NotBegun) if look >= LOOKS_FOR_A_RUN => {
                bail!("CI never ran for {commit} on {branch}. Nothing was published.");
            }
            Ok(State::NotBegun) => println!("CI has not begun yet"),
            Ok(State::Runs) => println!("CI is still at it"),
            // GitHub may answer the next time.
            Err(why) => println!("{why:#}"),
        }
        github.wait(LOOKS_EVERY);
    }
    bail!("CI took too long on {commit}. Nothing was published.")
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use serde_json::json;

    use super::*;
    use crate::github::Draft;

    /// Answers with one of these after the other: how the run goes, and how its last job
    /// does. It stays at the last one.
    struct Pretend(RefCell<Vec<(Value, Value)>>);

    impl GitHub for Pretend {
        fn get(&self, path: &str) -> Result<Option<Value>> {
            let first = self.0.borrow().first().cloned();
            let (run, job) = first.unwrap();
            if path.starts_with("actions/workflows/ci.yml/runs") {
                assert!(path.contains("head_sha=a1") && path.contains("branch=dev"));
                let runs: Vec<_> = [run].into_iter().filter(|run| !run.is_null()).collect();
                return Ok(Some(json!({ "workflow_runs": runs })));
            }
            assert_eq!(path, "actions/runs/7/jobs?filter=latest&per_page=100");
            let others = json!({ "name": "rules", "status": "completed", "conclusion": "success" });
            let jobs: Vec<_> = [others, job]
                .into_iter()
                .filter(|job| !job.is_null())
                .collect();
            Ok(Some(json!({ "jobs": jobs })))
        }
        fn all(&self, _: &str) -> Result<Vec<Value>> {
            unreachable!()
        }
        fn send(&self, _: &str, _: &str, _: &Value) -> Result<()> {
            unreachable!()
        }
        fn draft(&self, _: &Draft) -> Result<()> {
            unreachable!()
        }
        fn wait(&self, _: Duration) {
            let mut answers = self.0.borrow_mut();
            if answers.len() > 1 {
                answers.remove(0);
            }
        }
    }

    fn run(status: &str) -> Value {
        json!({ "id": 7, "status": status, "conclusion": "cancelled" })
    }

    fn job(status: &str, conclusion: &str) -> Value {
        json!({ "name": LAST_JOB, "status": status, "conclusion": conclusion })
    }

    fn passes(answers: Vec<(Value, Value)>) -> bool {
        wait(&Pretend(RefCell::new(answers)), "dev", "a1").is_ok()
    }

    #[test]
    fn it_waits_until_ci_passed() {
        let nothing = Value::Null;
        assert!(passes(vec![
            (nothing.clone(), nothing.clone()),
            (run("queued"), nothing.clone()),
            (run("in_progress"), job("queued", "")),
            (run("in_progress"), job("completed", "success")),
        ]));
    }

    #[test]
    fn nothing_else_is_a_pass() {
        let nothing = Value::Null;
        for how in ["failure", "cancelled", "skipped", "timed_out"] {
            assert!(
                !passes(vec![(run("completed"), job("completed", how))]),
                "{how}"
            );
        }
        assert!(
            !passes(vec![(run("completed"), nothing.clone())]),
            "it never got there"
        );
        assert!(
            !passes(vec![(nothing.clone(), nothing.clone())]),
            "it never began"
        );
        assert!(
            !passes(vec![(run("in_progress"), nothing)]),
            "it never ends"
        );
    }
}
