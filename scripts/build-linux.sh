#!/bin/sh
# Builds VRX for the Linux of other people, into target/linux/release/vrx. It needs Docker.
#
# A program for Linux only runs where the C library is as new as where it was built. So this
# builds on an old Linux: packaging/linux/Dockerfile says which, and why.
set -eu
cd "$(dirname "$0")/.."
docker build --platform linux/amd64 --tag vrx-build --file packaging/linux/Dockerfile scripts
docker run --rm --platform linux/amd64 --user "$(id -u):$(id -g)" \
  --volume "$PWD:/vrx" --workdir /vrx --env CARGO_TARGET_DIR=target/linux \
  --env VRX_RELEASED --env CARGO_TERM_COLOR \
  vrx-build cargo build --release --locked --package vrx-app
