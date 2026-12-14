#!/bin/sh
# make-certs.sh <folder>: made-up certificates for the measurement. Runs in the product's image (its own openssl).
# Nothing here belongs to a real person, company or authority.
set -e; cd "$1"; q() { "$@" >/dev/null 2>&1; }
PASS='made-up-password'; ACCENT='certificação-2026'
# a root and an issuing authority under it, as real client certificates have
q openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 30 -subj "/O=Measurement/CN=Measurement Root CA"
printf 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n' > int.ext
q openssl req -newkey rsa:2048 -nodes -keyout int.key -out int.csr -subj "/O=Measurement/CN=Measurement Issuing CA"
q openssl x509 -req -in int.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out int.pem -days 30 -extfile int.ext
cat ca.pem int.pem > roots.pem
# the test servers' certificate, and one for another name
printf 'subjectAltName=DNS:mtls.measure.example,DNS:chat.measure.example,DNS:pinned.measure.example,DNS:elsewhere.measure.example\nextendedKeyUsage=serverAuth\n' > server.ext
q openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=measure.example"
q openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out server.pem -days 30 -extfile server.ext
printf 'subjectAltName=DNS:other.measure.example\nextendedKeyUsage=serverAuth\n' > other.ext
q openssl req -newkey rsa:2048 -nodes -keyout other.key -out other.csr -subj "/CN=other.measure.example"
q openssl x509 -req -in other.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out other.pem -days 30 -extfile other.ext
# the client certificate, shaped like a company's (made-up name, a number of zeros)
printf 'extendedKeyUsage=clientAuth\nkeyUsage=critical,digitalSignature,nonRepudiation,keyEncipherment\n' > client.ext
q openssl req -newkey rsa:2048 -nodes -keyout client.key -out client.csr -subj "/C=BR/O=Example Contabilidade Ltda/CN=EXAMPLE CONTABILIDADE LTDA:00000000000000"
q openssl x509 -req -in client.csr -CA int.pem -CAkey int.key -CAcreateserial -out client.pem -days 30 -extfile client.ext
# the same certificate and key as .pfx files, packed five ways
openssl pkcs12 -export -inkey client.key -in client.pem -certfile int.pem -name example -passout "pass:$PASS" -out modern.pfx
openssl pkcs12 -export -legacy -inkey client.key -in client.pem -certfile int.pem -name example -passout "pass:$PASS" -out legacy.pfx
openssl pkcs12 -export -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 -inkey client.key -in client.pem -certfile int.pem -name example -passout "pass:$PASS" -out tripledes.pfx
openssl pkcs12 -export -inkey client.key -in client.pem -certfile int.pem -name example -passout "pass:$ACCENT" -out accent.pfx
openssl pkcs12 -export -legacy -inkey client.key -in client.pem -certfile int.pem -name example -passout "pass:$ACCENT" -out accentlegacy.pfx
openssl pkcs12 -export -inkey client.key -in client.pem -name example -passout "pass:$PASS" -out nochain.pfx
# a certificate from an authority the servers do not know
q openssl req -x509 -newkey rsa:2048 -nodes -keyout strangerca.key -out strangerca.pem -days 30 -subj "/O=Stranger/CN=Stranger CA"
q openssl req -newkey rsa:2048 -nodes -keyout stranger.key -out stranger.csr -subj "/O=Stranger/CN=stranger"
q openssl x509 -req -in stranger.csr -CA strangerca.pem -CAkey strangerca.key -CAcreateserial -out stranger.pem -days 30 -extfile client.ext
openssl pkcs12 -export -inkey stranger.key -in stranger.pem -name stranger -passout "pass:$PASS" -out stranger.pfx
for f in modern legacy tripledes accent nochain; do printf '%s: ' $f; openssl pkcs12 -in $f.pfx -info -noout -passin "pass:$([ $f = accent ] && echo "$ACCENT" || echo "$PASS")" $([ $f = legacy ] && echo -legacy) 2>&1 | tr '\n' ' ' | sed 's/  */ /g'; echo; done > pfx-info.txt
rm -f *.csr *.ext *.srl; chmod 644 *; ls
