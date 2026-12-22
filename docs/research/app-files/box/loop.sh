#!/bin/sh
# loop.sh <name> <command...>   Runs the command again whenever it ends, so a script can kill the process alone and leave
# the container and its network. When the supervisor ends, its apps end with it, as they would with their container.
n=$1; shift; trap 'exit 0' TERM
while :; do "$@"; for p in /proc/[0-9]*; do [ "$(cat $p/comm 2>/dev/null)" = workerd ] && kill -9 ${p#/proc/}; done; sleep 0.2; done
