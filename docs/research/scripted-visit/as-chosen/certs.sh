#!/bin/sh
# Throwaway: two made-up authorities, a server certificate for the stand-in names and client certificates as .pfx
# files. Made again on every run in a volume that is removed with it: nothing here is a real key.
set -e
D=${1:?where}; mkdir -p "$D"; cd "$D"; rm -f ./*
q() { "$@" 2>/dev/null; }
q openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -subj "/CN=Trial Authority" -days 3
q openssl req -x509 -newkey rsa:2048 -nodes -keyout ca2.key -out ca2.crt -subj "/CN=Second Authority" -days 3
q openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=portal.test"
printf 'subjectAltName=DNS:portal.test,DNS:a.portal.test,DNS:b.a.portal.test,DNS:other.test,DNS:second.test,DNS:files.test,DNS:plain.test\nextendedKeyUsage=serverAuth\n' > server.ext
q openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 3 -extfile server.ext
printf 'extendedKeyUsage=clientAuth\n' > client.ext
client() { # file name, subject, authority
  q openssl req -newkey rsa:2048 -nodes -keyout "$1.key" -out "$1.csr" -subj "$2"
  q openssl x509 -req -in "$1.csr" -CA "$3.crt" -CAkey "$3.key" -CAcreateserial -out "$1.crt" -days 3 -extfile client.ext
  q openssl pkcs12 -export -inkey "$1.key" -in "$1.crt" -certfile "$3.crt" -name "$1" -passout pass:trial -out "$1.pfx"
}
client client-a "/CN=Client A/O=Made Up Accounting" ca
client client-b "/CN=Client B/O=Made Up Bakery" ca
client client-c "/CN=Client C/O=Made Up Clinic" ca2
# A larger one, as a company's certificate with a longer chain often is: a 4096-bit key under two intermediates.
printf 'basicConstraints=critical,CA:TRUE\nkeyUsage=keyCertSign,cRLSign\n' > inter.ext
q openssl req -newkey rsa:4096 -nodes -keyout inter1.key -out inter1.csr -subj "/CN=Trial Intermediate One/O=Made Up Authority"
q openssl x509 -req -in inter1.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out inter1.crt -days 3 -extfile inter.ext
q openssl req -newkey rsa:4096 -nodes -keyout inter2.key -out inter2.csr -subj "/CN=Trial Intermediate Two/O=Made Up Authority"
q openssl x509 -req -in inter2.csr -CA inter1.crt -CAkey inter1.key -CAcreateserial -out inter2.crt -days 3 -extfile inter.ext
q openssl req -newkey rsa:4096 -nodes -keyout client-big.key -out client-big.csr -subj "/CN=Client Big/O=Made Up Holdings/OU=Finance/C=BR"
q openssl x509 -req -in client-big.csr -CA inter2.crt -CAkey inter2.key -CAcreateserial -out client-big.crt -days 3 -extfile client.ext
cat inter2.crt inter1.crt ca.crt > big-chain.crt
q openssl pkcs12 -export -inkey client-big.key -in client-big.crt -certfile big-chain.crt -name client-big -passout pass:trial -out client-big.pfx
chmod 644 ./*
