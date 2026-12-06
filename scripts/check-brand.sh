#!/bin/sh
# The brand guard: the contract owns the list of product names a plugin may not carry, so this repository runs its
# check rather than copying the list. `ci` needs the job that calls this script.
set -eu
exec npx --no-install plugin-kit forbidden
