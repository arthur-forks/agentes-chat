#!/bin/sh
# make-certs.sh <folder>: made-up certificates for the measurement, by the product image's own openssl.
# Nothing here belongs to a real person, company or authority. The folder is never committed.
set -e; cd "$1"; q() { "$@" >/dev/null 2>&1; }
# a root and an issuing authority under it, as real client certificates have
q openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 30 -subj "/O=Measurement/CN=Measurement Root CA"
printf 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n' > int.ext
q openssl req -newkey rsa:2048 -nodes -keyout int.key -out int.csr -subj "/O=Measurement/CN=Measurement Issuing CA"
q openssl x509 -req -in int.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out int.pem -days 30 -extfile int.ext
cat ca.pem int.pem > roots.pem
# the made-up services' certificate
printf 'subjectAltName=DNS:chat.relay.example,DNS:cert.relay.example,DNS:elsewhere.relay.example,DNS:reconnect.relay.example,DNS:unapproved.relay.example,DNS:hostile.relay.example,DNS:closer.relay.example\nextendedKeyUsage=serverAuth\n' > server.ext
q openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=relay.example"
q openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out server.pem -days 30 -extfile server.ext
# the client certificate, shaped like a company's (a made-up name and a number of zeros), with its key as PEM
printf 'extendedKeyUsage=clientAuth\nkeyUsage=critical,digitalSignature,nonRepudiation,keyEncipherment\n' > client.ext
q openssl req -newkey rsa:2048 -nodes -keyout client.key -out client.csr -subj "/C=BR/O=Example Contabilidade Ltda/CN=EXAMPLE CONTABILIDADE LTDA:00000000000000"
q openssl x509 -req -in client.csr -CA int.pem -CAkey int.key -CAcreateserial -out client.pem -days 30 -extfile client.ext
# a certificate from an authority the services do not know
q openssl req -x509 -newkey rsa:2048 -nodes -keyout strangerca.key -out strangerca.pem -days 30 -subj "/O=Stranger/CN=Stranger CA"
q openssl req -newkey rsa:2048 -nodes -keyout stranger.key -out stranger.csr -subj "/O=Stranger/CN=stranger"
q openssl x509 -req -in stranger.csr -CA strangerca.pem -CAkey strangerca.key -CAcreateserial -out stranger.pem -days 30 -extfile client.ext
rm -f *.csr *.ext *.srl; chmod 644 *; ls
