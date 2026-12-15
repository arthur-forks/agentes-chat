#!/bin/sh
# docker-gvisor-fit.sh   How many idle apps fit in a 1 GB and a 2 GB container, under runc and under gVisor.
cd "$(dirname "$0")" || exit 1
export PROFILE=best
for mem in 1g 2g; do
  MEM=$mem ONLY=e13-fit ./ci.sh x86_64-runc-docker-$mem-4cpu --security-opt seccomp=unconfined
  MEM=$mem ONLY=e13-fit ./ci.sh x86_64-gvisor-docker-$mem-4cpu --runtime=runsc
done
echo ALL DONE
