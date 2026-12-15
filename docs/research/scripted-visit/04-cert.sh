#!/bin/sh
# Throwaway: the certificate trial, as root inside the trial container. Not product code.
# It opens Chrome's managed-policy folder to the trial's users (on a real computer only root writes there), runs
# 04-cert.ts as an agent's OS user (as system mode starts a worker: setpriv to that user) and as a plain user, and
# asks what a second OS user can reach.
set -u
umask 022
cd /repo/apps/server/trial
P=/etc/opt/chrome/policies/managed
echo "the policy folder as installed: $(stat -c '%U %a' /etc/opt/chrome 2>/dev/null || echo 'no /etc/opt/chrome') ; $(ls -ld $P 2>/dev/null || echo "$P is not there")"
mkdir -p $P && chmod 777 $P
as() { u=$1; shift; setpriv --reuid="$u" --regid="$u" --init-groups env HOME=/home/$u USER=$u "$@"; }
A=ag-aaaa1111; B=ag-bbbb2222
rm -rf /home/$A/.pki /home/$A/agentes /home/$B/.pki /home/visitor/.pki
echo; echo "# As an agent's own OS user (system mode's launch: setpriv to $A)"
as $A env MODE=system timeout 600 bun 04-cert.ts 2>&1 | grep -v responseMode
echo; echo "# A second OS user on the same computer ($B), while $A's certificate is in $A's store"
as $A sh -c 'mkdir -p ~/.pki/nssdb; [ -f ~/.pki/nssdb/cert9.db ] || certutil -d sql:$HOME/.pki/nssdb -N --empty-password; certutil -d sql:$HOME/.pki/nssdb -A -n trial-authority -t C,, -i /tmp/certs/ca.crt; pk12util -d sql:$HOME/.pki/nssdb -i /tmp/certs/client.pfx -W trial' | tail -1
printf '{"AutoSelectCertificateForUrls":["{\\"pattern\\":\\"https://site.test:8443\\",\\"filter\\":{}}"]}' > $P/trial-visit.json
echo "home of $A: $(stat -c '%U %a' /home/$A) ; its store: $(stat -c '%U %a' /home/$A/.pki/nssdb) ; key4.db: $(stat -c '%U %a' /home/$A/.pki/nssdb/key4.db)"
echo "$B reads $A's key file: $(as $B sh -c "cat /home/$A/.pki/nssdb/key4.db > /dev/null" 2>&1 || true)"
echo "$B lists $A's keys: $(as $B certutil -d sql:/home/$A/.pki/nssdb -K 2>&1 | tail -1)"
as $B sh -c 'mkdir -p ~/.pki/nssdb; certutil -d sql:$HOME/.pki/nssdb -N --empty-password; certutil -d sql:$HOME/.pki/nssdb -A -n trial-authority -t C,, -i /tmp/certs/ca.crt'
echo "$B's Chrome at the address, the policy on for everyone: $(as $B /opt/google/chrome/chrome --headless=new --user-data-dir=/tmp/b-chrome --no-first-run --dump-dom https://site.test:8443/ 2>/dev/null | grep -o '<p id="cert"[^<]*')"
echo "$A's own Chrome, for comparison: $(as $A /opt/google/chrome/chrome --headless=new --user-data-dir=/tmp/a-chrome --no-first-run --dump-dom https://site.test:8443/ 2>/dev/null | grep -o '<p id="cert"[^<]*')"
echo "root lists $A's keys: $(certutil -d sql:/home/$A/.pki/nssdb -K 2>&1 | grep -c '^<') key(s)"
echo "with $A's home at 755 (what useradd makes here by default: $(stat -c %a /home/visitor)), $B reads the key file: $(chmod 755 /home/$A; as $B sh -c "cat /home/$A/.pki/nssdb/key4.db > /dev/null && echo read it" 2>&1; chmod 700 /home/$A)"
rm -f $P/trial-visit.json; rm -rf /tmp/a-chrome /tmp/b-chrome /home/$A/.pki /home/$B/.pki
echo; echo "# As a plain user, not system mode (visitor)"
as visitor env MODE=single timeout 600 bun 04-cert.ts 2>&1 | grep -v responseMode
echo; echo "# A store for one Visit: the same as visitor with HOME set to a folder made for the Visit"
rm -rf /home/visitor/visit-1; as visitor mkdir -p /home/visitor/visit-1
setpriv --reuid=visitor --regid=visitor --init-groups env HOME=/home/visitor/visit-1 USER=visitor MODE=single timeout 600 bun 04-cert.ts 2>&1 | grep -v responseMode | grep -E "^mode|^## 3|after a restart|^## 6|bytes"
echo "the Visit's folder: $(du -sh /home/visitor/visit-1 | cut -f1) ; removed: $(rm -rf /home/visitor/visit-1 && echo yes) ; visitor's own store untouched: $(ls /home/visitor/.pki/nssdb 2>/dev/null | wc -l) files"
chmod 755 $P; rmdir $P 2>/dev/null; true
