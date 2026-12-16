#!/bin/sh
# browser-store.sh: does a browser's certificate store take the .pfx packed anew, and does the browser then present
# the certificate? The store is NSS (what Chrome and Chromium read on Linux, ~/.pki/nssdb). Each packed file goes
# into a store of its own with its one-time password; with `chrome` given, Chromium then calls the stand-in.
#   browser-store.sh            import only (pk12util)
#   browser-store.sh chrome     import, then Chromium headless against both stand-ins
W=/certs/work; C=/certs; MODE=$1
CHROME=$(find /ms-playwright -maxdepth 3 -name chrome -type f 2>/dev/null | head -1)
echo "## NSS $(dpkg-query -W -f '${Version}' libnss3)${MODE:+, $($CHROME --version 2>/dev/null)}"
pw() { sed 's/[{}]//g; s/,/\n/g' $W/packed-passwords.json | grep "\"$1\"" | cut -d'"' -f4; }
if [ -n "$MODE" ]; then
  # Chromium picks a certificate by itself only when a policy says so; without one it shows a dialog.
  for d in /etc/chromium/policies/managed /etc/opt/chrome_for_testing/policies/managed /etc/opt/chrome/policies/managed; do
    mkdir -p $d && printf '{"AutoSelectCertificateForUrls":["{\\"pattern\\":\\"https://[*.]measure.example\\",\\"filter\\":{}}"]}' > $d/measure.json
  done
fi
for f in $(ls $W | grep '^packed-.*\.pfx$'); do
  export HOME=/tmp/home-$f; rm -rf $HOME; mkdir -p $HOME/.pki/nssdb; DB=sql:$HOME/.pki/nssdb
  certutil -d $DB -N --empty-password
  certutil -d $DB -A -n measurement-root -t "C,," -i $C/ca.pem
  r=$(pk12util -d $DB -i $W/$f -W "$(pw $f)" 2>&1 | tr '\n' ' ')
  keys=$(certutil -d $DB -K 2>/dev/null | grep -c -E "rsa|ec ")
  wrong=$(pk12util -d /tmp/home-$f/.pki/nssdb -i $W/$f -W not-it 2>&1 | head -1 | cut -c1-90)
  printf '%-28s import: %s| private keys in the store: %s | with a wrong password: %s\n' "$f" "$r" "$keys" "$wrong"
  if [ -n "$MODE" ]; then
    # The verdict is the stand-in's own log (run.sh prints it): each call carries the file's name.
    for u in "https://asks-first.measure.example:8443/open?file=$f" "https://asks-later.measure.example/asks?file=$f"; do
      timeout 12 $CHROME --headless=new --no-sandbox --disable-gpu --user-data-dir=$HOME/profile --dump-dom "$u" >/dev/null 2>&1
    done
  fi
done
if [ -n "$MODE" ]; then
  export HOME=/tmp/home-none; mkdir -p $HOME/.pki/nssdb; certutil -d sql:$HOME/.pki/nssdb -N --empty-password; certutil -d sql:$HOME/.pki/nssdb -A -n measurement-root -t "C,," -i $C/ca.pem
  timeout 12 $CHROME --headless=new --no-sandbox --disable-gpu --user-data-dir=$HOME/profile --dump-dom "https://asks-first.measure.example:8443/open?file=nothing-imported" >/dev/null 2>&1
  timeout 12 $CHROME --headless=new --no-sandbox --disable-gpu --user-data-dir=$HOME/profile --dump-dom "https://asks-later.measure.example/asks?file=nothing-imported" >/dev/null 2>&1
fi
