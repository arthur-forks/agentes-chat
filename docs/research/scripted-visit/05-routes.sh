#!/bin/sh
# Throwaway: 05-routes.ts as a plain user, the policy folders opened to it for the trial. Not product code.
# In a container whose /opt/google/chrome is hidden, the runner downloads its pinned Chrome for Testing instead.
set -u
umask 022
cd /repo/apps/server/trial
DIRS=/etc/opt/chrome/policies/managed,/etc/opt/chrome_for_testing/policies/managed,/etc/chromium/policies/managed
for d in $(echo $DIRS | tr ',' ' '); do mkdir -p $d && chmod 777 $d; done
rm -rf /home/visitor/.pki /home/visitor/agentes
setpriv --reuid=visitor --regid=visitor --init-groups env HOME=/home/visitor USER=visitor MODE=single POLICY_DIRS=$DIRS timeout 900 bun 05-routes.ts 2>&1 | grep -v responseMode
for d in $(echo $DIRS | tr ',' ' '); do rm -rf $d; done
