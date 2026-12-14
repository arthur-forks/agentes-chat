#!/bin/sh
# upstream.sh: the outside services of the measurement, all made up.
#   443   https that demands a client certificate from the root or the issuing authority (openssl s_server, the referee)
#   8443  the same, trusting the root alone: only a client that also sends the issuing authority's certificate passes
#   5222, 5223, 5224  WebSocket servers (ws-upstream.ts)
#   5225  https that accepts one server name only
C=/certs
( while :; do openssl s_server -accept 443 -cert $C/server.pem -key $C/server.key -CAfile $C/roots.pem -Verify 3 -verify_return_error -www -quiet; done ) >/tmp/s443.log 2>&1 &
( while :; do openssl s_server -accept 8443 -cert $C/server.pem -key $C/server.key -CAfile $C/ca.pem -Verify 3 -verify_return_error -www -quiet; done ) >/tmp/s8443.log 2>&1 &
# 5225: a TLS endpoint that refuses any handshake whose server name (SNI) is not chat.measure.example
( while :; do openssl s_server -accept 5225 -cert $C/server.pem -key $C/server.key -servername chat.measure.example -cert2 $C/server.pem -key2 $C/server.key -servername_fatal -www -quiet; done ) >/tmp/s5225.log 2>&1 &
exec bun /bench/ws-upstream.ts
