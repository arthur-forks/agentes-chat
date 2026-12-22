#!/bin/sh
# certs.sh   The stand-in service's certificate, made on the spot and never committed.
mkdir -p "$(dirname "$0")/certs" && cd "$(dirname "$0")/certs" && set -e
openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 3 -subj "/CN=app files trial" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout service.key -out s.csr -subj "/CN=service.test" 2>/dev/null
printf 'subjectAltName=DNS:service.test\n' > e; openssl x509 -req -in s.csr -CA ca.crt -CAkey ca.key -CAcreateserial -extfile e -out service.crt -days 3 2>/dev/null; chmod 644 *.key
