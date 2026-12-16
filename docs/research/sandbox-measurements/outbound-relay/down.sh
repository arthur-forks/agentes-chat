#!/bin/sh
# down.sh   Removes everything up.sh made.
docker rm -f wf57-up wf57-srv wf57-box wf57-certs >/dev/null 2>&1
docker network rm wf57-out wf57-inner >/dev/null 2>&1
exit 0
