#!/bin/sh
# down.sh   Removes everything up.sh made.
docker rm -f wf67-up wf67-srv wf67-box wf67-certs wf67-probe >/dev/null 2>&1
docker network rm wf67-out wf67-inner >/dev/null 2>&1
exit 0
