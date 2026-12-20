#!/bin/sh
# Throwaway: starts the trial's computer, a container with systemd as its first process on the internal network.
#   REPO=<the checkout> ./up.sh [more docker flags]
# The capabilities are what system mode's isolation uses on a real computer as root: mounts for each agent's view
# (SYS_ADMIN), nftables for the loopback guard (NET_ADMIN), systemd's bind programs (BPF, PERFMON). Not --privileged.
# seccomp off: Chrome's own sandbox needs user namespaces, which Docker's default profile refuses a plain user.
set -eu
REPO=${REPO:?a checkout}
P=${PREFIX:-visit-trial}
docker run -d --name $P-computer --hostname computer --network $P-net --ip 172.31.63.20 \
  --add-host portal.test:172.31.63.10 --add-host a.portal.test:172.31.63.10 --add-host b.a.portal.test:172.31.63.10 \
  --add-host other.test:172.31.63.10 --add-host second.test:172.31.63.10 --add-host files.test:172.31.63.10 \
  --add-host plain.test:172.31.63.10 \
  --cap-add SYS_ADMIN --cap-add NET_ADMIN --cap-add BPF --cap-add PERFMON --cap-add SYS_RESOURCE --cap-add SYS_PTRACE \
  --security-opt seccomp=unconfined --cgroupns=private --tmpfs /run --tmpfs /run/lock --tmpfs /tmp:exec \
  --memory "${MEMORY:-2800m}" --shm-size 1g -v "$REPO:/repo:ro" -v "$P-certs:/certs:ro" "$@" "$P-visit:throwaway" >/dev/null
# An internal network has no gateway. The runner's guard lets agents out only through the interface of the default
# route (anything else of kind veth or bridge is taken for this computer's own containers), so the stand-in sites'
# container is named as the gateway. It forwards nothing: there is still no way out.
docker exec $P-computer ip route add default via 172.31.63.10 dev eth0
for i in $(seq 1 60); do
  [ "$(docker exec $P-computer systemctl is-system-running 2>/dev/null)" = running ] && exit 0
  sleep 0.5
done
docker exec $P-computer systemctl list-units --failed --no-legend
