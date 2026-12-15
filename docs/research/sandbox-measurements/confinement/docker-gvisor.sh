#!/bin/sh
# docker-gvisor.sh   Run inside a Docker that has gVisor as a runtime (`runsc`): the container-limits test under runc
# and under gVisor with a 1 GB container on one and on four CPUs, then the whole suite under gVisor with Docker's limits.
cd "$(dirname "$0")" || exit 1
export PROFILE=best PROFILES=none,seccomp,best GATE_PROFILE=seccomp
for cpus in 1 4; do
  MEM=1g CPUS=$cpus ONLY=e12-container-limits ./ci.sh x86_64-runc-docker-1g-${cpus}cpu --security-opt seccomp=unconfined
  MEM=1g CPUS=$cpus ONLY=e12-container-limits ./ci.sh x86_64-gvisor-docker-1g-${cpus}cpu --runtime=runsc
done
ONLY="e4-memory e5-cpu" MEM=1g ./ci.sh x86_64-gvisor-docker-1g-4cpu --runtime=runsc
./ci.sh x86_64-gvisor-docker --runtime=runsc
echo ALL DONE
