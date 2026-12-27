#!/bin/sh
# Looks at everything that GitHub looks at before a change may go in. GitHub runs this very
# file, so what passes here passes there, too, on this system.
#
#   scripts/ci.sh             all of it
#   scripts/ci.sh rules       what needs no building: format, packages, secrets, workflows
#   scripts/ci.sh clippy      what Rust's own adviser says
#   scripts/ci.sh tests       every test
#   scripts/ci.sh program     whether VRX itself builds, without what only the tests need
#   scripts/ci.sh documents   what a change needs that only touches documents
#
# On Windows, run it in Git Bash. The rules are only looked at on Linux and Macs.
set -eu
cd "$(dirname "$0")/.."

# GitHub builds without what helps to look for a mistake: that is quicker, and smaller.
profile=
if [ "${CI:-}" ]; then profile="--profile ci"; fi

failed=
# Goes on after a mistake, so that all of them show at once.
look() {
  what=$1
  shift
  printf '\n%s\n' "== $what"
  "$@" || failed="$failed
  $what"
}

rules() {
  look "Format: cargo fmt --all puts it right" cargo fmt --all --check
  if ! scripts/ci-tools.sh; then
    # On GitHub, nothing may be left out.
    if [ "${CI:-}" ]; then exit 1; fi
    echo "Only GitHub looks at the rest of the rules, then."
    return
  fi
  PATH="$PWD/target/ci-tools:$PATH"
  look "Packages: licenses, known problems, where they come from (deny.toml)" \
    cargo-deny --all-features check --hide-inclusion-graph
  look "Secrets in any commit (.github/gitleaks.toml)" \
    gitleaks git --no-banner --redact --config .github/gitleaks.toml --log-opts=HEAD .
  look "Workflows: mistakes" actionlint
  look "Workflows: safety" zizmor --quiet .github
  look "Scripts" shellcheck scripts/*.sh
}

clippy() {
  # shellcheck disable=SC2086 # It is empty, or two words.
  look "Clippy" cargo clippy $profile --workspace --all-targets --all-features --locked -- -D warnings
}

tests() {
  # One of them fails when crates/vrx-licenses/LICENSES.txt is not up to date.
  # shellcheck disable=SC2086
  look "Tests" cargo test $profile --workspace --all-features --locked --no-fail-fast
}

program() {
  # The tests bring platforms along that do not exist. Without them, something can be missing.
  # shellcheck disable=SC2086
  look "The program" cargo build $profile --package vrx-app --locked
}

documents() {
  # Links between documents, the notes of this version, and the forms on GitHub.
  # shellcheck disable=SC2086
  look "Documents" cargo test $profile --package vrx-release --locked
}

case ${1:-all} in
  all) rules; clippy; tests; program ;;
  rules | clippy | tests | program | documents) "$1" ;;
  *) sed -n '2,14s/^# \{0,1\}//p' "$0"; exit 2 ;;
esac
if [ "$failed" ]; then
  printf '\nNot right yet:%s\n' "$failed" >&2
  exit 1
fi
printf '\nAll right.\n'
