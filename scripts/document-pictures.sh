#!/bin/sh
# Draws every picture that README.md and docs/ show, and puts it into docs/pictures. Each one
# has the name of a picture of `cargo run --example pictures`, so a document shows a new one by
# naming it: docs/pictures/dark-friends.jpg. Works on a Mac.
set -eu
cd "$(dirname "$0")/.."
# As people have it, without the word "Preview".
export VRX_RELEASED=1
cargo build --quiet --example pictures --package vrx-app --all-features
mkdir -p docs/pictures
names=$(grep -ohE '\]\((docs/)?pictures/[a-z0-9-]+\.jpg' README.md docs/*.md | sed 's|.*/||; s|\.jpg$||' | sort -u)
# What no document shows anymore goes.
for file in docs/pictures/*.jpg; do
  name=$(basename "$file" .jpg)
  echo "$names" | grep -qx "$name" || rm -f "$file"
done
for name in $names; do
  cargo run --quiet --example pictures --package vrx-app --all-features -- "$name" > /dev/null 2>&1
  [ -f "shots/$name.png" ] || { echo "There is no picture $name." >&2; exit 1; }
  sips --setProperty format jpeg --setProperty formatOptions 82 --resampleWidth 1400 \
    "shots/$name.png" --out "docs/pictures/$name.jpg" > /dev/null
done
ls -l docs/pictures
