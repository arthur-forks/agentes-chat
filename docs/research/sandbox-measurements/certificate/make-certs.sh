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
# the stand-in servers' certificate
printf 'subjectAltName=DNS:asks-later.measure.example,DNS:asks-first.measure.example,DNS:elsewhere.measure.example\nextendedKeyUsage=serverAuth\n' > server.ext
q openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=measure.example"
q openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out server.pem -days 30 -extfile server.ext
# the client certificate, shaped like a company's (made-up name, a number of zeros), RSA 2048
printf 'extendedKeyUsage=clientAuth\nkeyUsage=critical,digitalSignature,nonRepudiation,keyEncipherment\nsubjectAltName=email:fiscal@contabilidade.example,otherName:2.16.76.1.3.3;UTF8:00000000000000\n' > client.ext
SUBJ="/C=BR/O=Example Contabilidade Ltda/OU=Certificado PJ A1/CN=EXAMPLE CONTABILIDADE LTDA:00000000000000"
q openssl req -newkey rsa:2048 -nodes -keyout client.key -out client.csr -subj "$SUBJ"
q openssl x509 -req -in client.csr -CA int.pem -CAkey int.key -CAcreateserial -out client.pem -days 30 -extfile client.ext
# the same certificate and key as .pfx files: the five packings of the earlier measurement
ex() { out=$1; pass=$2; shift 2; openssl pkcs12 -export -inkey client.key -in client.pem -certfile int.pem -name example -passout "pass:$pass" -out "$out" "$@"; }
ex modern.pfx "$PASS"
ex legacy.pfx "$PASS" -legacy
ex tripledes.pfx "$PASS" -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1
ex accent.pfx "$ACCENT"
ex accentlegacy.pfx "$ACCENT" -legacy
# more packings: the newer integrity check (PBMAC1), an empty password, no chain inside, no integrity check at all
ex pbmac1.pfx "$PASS" -pbmac1_pbkdf2
ex emptypass.pfx ""
openssl pkcs12 -export -inkey client.key -in client.pem -name example -passout "pass:$PASS" -out nochain.pfx
# elliptic-curve keys (P-256 and P-384), modern and legacy packing
for c in 256 384; do
  q openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-$c -nodes -keyout ec$c.key -out ec$c.csr -subj "/C=BR/O=Example Curva Ltda/CN=EXAMPLE CURVA LTDA:00000000000000"
  q openssl x509 -req -in ec$c.csr -CA int.pem -CAkey int.key -CAcreateserial -out ec$c.pem -days 30 -extfile client.ext
  openssl pkcs12 -export -inkey ec$c.key -in ec$c.pem -certfile int.pem -name curve -passout "pass:$PASS" -out ec$c.pfx
done
openssl pkcs12 -export -legacy -inkey ec256.key -in ec256.pem -certfile int.pem -name curve -passout "pass:$PASS" -out ec256legacy.pfx
# a certificate that ran out yesterday, and one that starts tomorrow
day() { date -u -d "$1" +%Y%m%d%H%M%SZ; }
q openssl x509 -req -in client.csr -CA int.pem -CAkey int.key -CAcreateserial -out expired.pem -not_before "$(day '-30 days')" -not_after "$(day '-1 day')" -extfile client.ext
openssl pkcs12 -export -inkey client.key -in expired.pem -certfile int.pem -name expired -passout "pass:$PASS" -out expired.pfx
q openssl x509 -req -in client.csr -CA int.pem -CAkey int.key -CAcreateserial -out notyet.pem -not_before "$(day '+1 day')" -not_after "$(day '+30 days')" -extfile client.ext
openssl pkcs12 -export -inkey client.key -in notyet.pem -certfile int.pem -name notyet -passout "pass:$PASS" -out notyet.pfx
# what must be refused: no key inside, a key with no certificate, a key that is not the certificate's, not a .pfx at all
openssl pkcs12 -export -nokeys -in client.pem -certfile int.pem -name nokey -passout "pass:$PASS" -out nokey.pfx
openssl pkcs12 -export -nocerts -inkey client.key -name keyonly -passout "pass:$PASS" -out keyonly.pfx 2>/dev/null || true
head -c 1200 modern.pfx > truncated.pfx
head -c 2600 /dev/urandom > garbage.pfx
cat client.pem client.key > pemrenamed.pfx
: > empty.pfx
# a certificate from an authority the servers do not know
q openssl req -x509 -newkey rsa:2048 -nodes -keyout strangerca.key -out strangerca.pem -days 30 -subj "/O=Stranger/CN=Stranger CA"
q openssl req -newkey rsa:2048 -nodes -keyout stranger.key -out stranger.csr -subj "/O=Stranger/CN=stranger"
q openssl x509 -req -in stranger.csr -CA strangerca.pem -CAkey strangerca.key -CAcreateserial -out stranger.pem -days 30 -extfile client.ext
for f in modern legacy tripledes pbmac1 ec256 ec256legacy; do printf '%s: ' $f; openssl pkcs12 -in $f.pfx -info -noout -passin "pass:$PASS" -legacy 2>&1 | tr '\n' ' ' | sed 's/  */ /g'; echo; done > pfx-info.txt
rm -f *.csr *.ext *.srl; chmod 644 *.pem *.key *.pfx *.txt
# what the second tools read (the signed XML, the files packed anew) is written here by another user
mkdir -p work && chmod 777 work; ls
