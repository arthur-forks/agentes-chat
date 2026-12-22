#!/bin/sh
# down.sh   Removes what up.sh and the scripts made, and nothing else.
P=${PRE:-appfiles}; for n in server sandbox bucket service pg cc deps own browser visit; do docker rm -f $P-$n >/dev/null 2>&1; done
docker volume rm $P-files $P-bucket >/dev/null 2>&1; docker network rm $P-net >/dev/null 2>&1; true
