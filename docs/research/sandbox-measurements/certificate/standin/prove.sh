#!/bin/sh
# prove.sh: the referee. Before Bun is tried, the image's own `openssl s_client` shows what the stand-in does:
# that /asks on 443 starts a second handshake after the request (a HelloRequest from the server, then a
# CertificateRequest), that a client which allows renegotiation gets through, and that one which refuses it does not.
C=/certs; A=44.55.77.10; N=asks-later.measure.example
req() { printf '%s /%s HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n%s\r\n%s' "$1" "$2" "$N" "$3" "$4"; }
sc() { port=$1; shift; openssl s_client -connect "$A:$port" -servername "$N" -verify_hostname "$N" -verify_return_error -CAfile $C/ca.pem -quiet -no_ign_eof "$@" 2>&1; }
shown() { grep -a -E "HelloRequest|CertificateRequest|ClientHello|ServerHello,|Certificate$|CertificateVerify|Finished|^HTTP/|^tls=|alert|error|Verification|renegotiat" | sed 's/^\(<<<\|>>>\) [^,]*, \(Handshake\|Alert\)[^,]*, /\1 /; s/ \[length.*//' | cut -c1-230 | uniq -c; }
echo "## openssl s_client $(openssl version | cut -d' ' -f2) against the stand-in (Apache httpd, mod_ssl)"
echo "--- 443 /open, no certificate: one handshake, nothing asked"
(req GET open; sleep 1) | sc 443 -msg | shown
echo "--- 443 /asks, with the certificate, renegotiation allowed (the default): messages in order"
(req GET asks; sleep 1) | sc 443 -cert $C/client.pem -cert_chain $C/int.pem -key $C/client.key -msg | shown
echo "--- 443 /asks, a POST of 20,000 bytes, with the certificate"
body=$(head -c 20000 /dev/zero | tr '\0' 'x')
(printf 'POST /asks HTTP/1.1\r\nHost: %s\r\nConnection: close\r\nContent-Type: application/soap+xml\r\nContent-Length: 20000\r\n\r\n%s' "$N" "$body"; sleep 1) | sc 443 -cert $C/client.pem -cert_chain $C/int.pem -key $C/client.key | shown
echo "--- 443 /asks, with the certificate, renegotiation refused (-no_renegotiation)"
(req GET asks; sleep 1) | sc 443 -cert $C/client.pem -cert_chain $C/int.pem -key $C/client.key -no_renegotiation -msg | shown
echo "--- 443 /asks, renegotiation allowed and no certificate to give"
(req GET asks; sleep 1) | sc 443 -msg | shown
echo "--- 443 /asks, a certificate from an authority the stand-in does not know"
(req GET asks; sleep 1) | sc 443 -cert $C/stranger.pem -key $C/stranger.key | shown
echo "--- 8443 (asks in the first handshake), with the certificate"
(req GET open; sleep 1) | sc 8443 -cert $C/client.pem -cert_chain $C/int.pem -key $C/client.key -msg | shown
echo "--- 8443, no certificate"
(req GET open; sleep 1) | sc 8443 | shown
echo "--- 9443 /asks (TLS 1.3 allowed), with the certificate, as s_client is by default"
(req GET asks; sleep 1) | sc 9443 -cert $C/client.pem -cert_chain $C/int.pem -key $C/client.key | shown
echo "--- 9443 /asks, with the certificate and post-handshake authentication offered (-enable_pha)"
(req GET asks; sleep 1) | sc 9443 -cert $C/client.pem -cert_chain $C/int.pem -key $C/client.key -enable_pha | shown
for p in 7443 7444 7445 7446; do
  echo "--- $p /asks (an older server's shape, see httpd.conf), with the certificate"
  (req GET asks; sleep 1) | openssl s_client -connect "$A:$p" -servername "$N" -verify_hostname "$N" -verify_return_error -CAfile $C/ca.pem -cert $C/client.pem -cert_chain $C/int.pem -key $C/client.key -msg 2>&1 | grep -a -E "HelloRequest|^HTTP/|^tls=|Cipher is|Extended master secret|alert|error" | sed 's/^ *//'  | sed 's/^\(<<<\|>>>\) [^,]*, \(Handshake\|Alert\)[^,]*, /\1 /; s/ \[length.*//' | cut -c1-200 | uniq -c
done
echo "--- 7445 again with the client's security level lowered (-cipher DEFAULT:@SECLEVEL=0)"
(req GET asks; sleep 1) | sc 7445 -cert $C/client.pem -cert_chain $C/int.pem -key $C/client.key -cipher DEFAULT:@SECLEVEL=0 | shown
echo "--- 443 /moved: the redirect the candidates must not follow"
(req GET moved; sleep 1) | sc 443 | grep -a -i -E "^HTTP/|^location" | cut -c1-200
