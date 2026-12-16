#!/bin/sh
# extra-checks.sh: two small questions, asked inside an image (run with --network none --read-only --tmpfs /tmp and
# the certificates at /certs). What the image holds, and how long a password the pipe carries.
echo "Bun $(bun --version); $(openssl version); legacy provider loads: $(openssl list -providers -provider legacy 2>&1 | grep -c 'OpenSSL Legacy Provider'); $(dpkg-query -W -f '${Package} ${Version}; ' openssl openssl-provider-legacy 2>/dev/null)"
echo "other programs that could make a TLS call: $(for p in curl wget python3 node socat stunnel gnutls-cli; do command -v $p >/dev/null 2>&1 && printf '%s (%s) ' $p "$(readlink -f "$(command -v $p)")"; done)"
echo "certificate authorities the openssl program trusts by default: $(ls /etc/ssl/certs/*.pem 2>/dev/null | wc -l) files in /etc/ssl/certs"
[ -d /certs ] || exit 0
cd /tmp
for n in 1022 1023 1024 1100; do
  p=$(head -c $n /dev/zero | tr '\0' a)
  openssl pkcs12 -export -inkey /certs/client.key -in /certs/client.pem -passout "pass:$p" -out long$n.pfx; printf '%s\n' "$p" > pw$n
  printf 'a password of %s characters, handed over descriptor 3: ' $n
  if openssl pkcs12 -noenc -legacy -passin fd:3 -in long$n.pfx 3<pw$n 2>/tmp/err | grep -q "BEGIN PRIVATE KEY"; then echo opened; else echo "not opened: $(head -1 /tmp/err)"; fi
done
