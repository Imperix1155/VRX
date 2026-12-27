#!/bin/sh
# Installs what VRX needs to build on Ubuntu and Debian. The list is from gpui-ce's SETUP.md.
set -eu
as_root=sudo
[ "$(id -u)" != 0 ] || as_root=
$as_root apt-get update
$as_root apt-get install --yes --no-install-recommends \
  build-essential pkg-config \
  libxkbcommon-dev libxkbcommon-x11-dev libwayland-dev libx11-dev \
  libxcb-shape0-dev libxcb-xfixes0-dev libxcb-randr0-dev libxcb-xinput-dev \
  libegl1-mesa-dev libgles2-mesa-dev libglib2.0-dev libfontconfig-dev
