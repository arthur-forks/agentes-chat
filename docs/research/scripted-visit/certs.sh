#!/bin/sh
# Throwaway: a made-up authority, a server certificate for the two test names and a client certificate as a .pfx.
# Made again on every run and never kept: nothing here is a real key.
set -e
D=${1:?where}; mkdir -p "$D"; cd "$D"
openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -subj "/CN=Trial Authority" -days 3 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=site.test" 2>/dev/null
printf 'subjectAltName=DNS:site.test,DNS:other.test\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 3 -extfile server.ext 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout client.key -out client.csr -subj "/CN=Trial Client/O=Made Up Accounting" 2>/dev/null
printf 'extendedKeyUsage=clientAuth\n' > client.ext
openssl x509 -req -in client.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out client.crt -days 3 -extfile client.ext 2>/dev/null
openssl pkcs12 -export -inkey client.key -in client.crt -certfile ca.crt -name "trial-client" -passout pass:trial -out client.pfx
chmod 644 ca.crt server.crt server.key client.pfx
