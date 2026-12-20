# Throwaway: a Linux computer set up by the product's own installer in system mode, for the Visit trial "as chosen".
# Debian 13 with systemd as its first process (system mode needs systemd's BPF programs), then `install.sh --system
# --no-pair --no-start` exactly as a person would run it: the runner's Bun, agent-browser, Google Chrome from Google's
# apt repository, the root unit and the agents' slices. The context holds the installer's text and the runner bundle,
# both made from the checkout by run.sh. After it, the other Chromes the settings rule is tried on.
FROM debian:13
ENV container=docker DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      systemd systemd-sysv dbus libbpf1 ca-certificates curl gnupg unzip openssl libnss3-tools util-linux procps \
      iproute2 psmisc xz-utils fonts-liberation git \
 && rm -rf /var/lib/apt/lists/* \
 && systemctl mask getty.target console-getty.service systemd-udevd.service systemd-udev-trigger.service \
      apt-daily.timer apt-daily-upgrade.timer e2scrub_all.timer fstrim.timer systemd-tmpfiles-clean.timer
# A Bun to serve the bundle to the installer (which fetches its own, checked against its SHA-256).
RUN curl -fsSL https://bun.sh/install | BUN_INSTALL=/opt/bun bash -s "bun-v1.4.4" && ln -s /opt/bun/bin/bun /usr/local/bin/bun
COPY install.sh /srv/wf/install.sh
COPY agentes-runner.mjs /srv/wf/runner/agentes-runner.mjs
RUN (bun -e 'Bun.serve({ port: 8099, hostname: "127.0.0.1", fetch: (r) => new Response(Bun.file("/srv/wf" + new URL(r.url).pathname)) })' &) \
 && sleep 1 && sh /srv/wf/install.sh --system --no-pair --no-start \
 && systemctl mask agentes-chrome-update.timer 2>/dev/null; rm -rf /var/lib/apt/lists/*; test -x /opt/google/chrome/chrome && test -x /usr/local/bin/agentes-runner
# The other Chromes: Google's beta and dev channels (the next two versions), Debian's Chromium (what Linux on ARM
# runs) and the Chrome for Testing the runner pins outside system mode, checked against the runner's own SHA-256.
ARG CFT_VERSION
ARG CFT_SHA256
RUN apt-get update && apt-get install -y --no-install-recommends google-chrome-beta google-chrome-unstable chromium \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL -o /tmp/cft.zip "https://storage.googleapis.com/chrome-for-testing-public/${CFT_VERSION}/linux64/chrome-linux64.zip" \
 && echo "${CFT_SHA256}  /tmp/cft.zip" | sha256sum -c - \
 && mkdir -p /opt/chrome-for-testing && unzip -q /tmp/cft.zip -d /opt/chrome-for-testing && rm /tmp/cft.zip
# What a Debian server has and the bare image lacks: the protocols' names (nft reads them).
RUN apt-get update && apt-get install -y --no-install-recommends netbase && rm -rf /var/lib/apt/lists/*
# systemd as the first process: Docker hands a container its cgroups read-only, and systemd needs to write there.
RUN printf '#!/bin/sh\nmount -o remount,rw /sys/fs/cgroup\nexec /sbin/init\n' > /trial-init && chmod 755 /trial-init
STOPSIGNAL SIGRTMIN+3
CMD ["/trial-init"]
