#!/bin/sh
# Runs after the package is there. So `vrx` starts it in a terminal, too.
# shellcheck disable=SC2016 # The packing tool puts in what stands in the braces.
set -e
ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
