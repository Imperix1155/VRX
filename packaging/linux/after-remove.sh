#!/bin/sh
# Runs after the package is gone, and also when a newer one takes its place.
# shellcheck disable=SC2016 # The packing tool puts in what stands in the braces.
set -e
case $1 in
  remove | purge) rm -f '/usr/bin/${executable}' ;;
esac
