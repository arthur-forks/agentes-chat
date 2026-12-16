#!/bin/sh
# fallback-curl.sh: a candidate that is not in the product's image. curl built on OpenSSL, one process per call,
# pinned to the checked address with --resolve; it follows no redirect unless told to. Run in the tools image.
C=/certs; A=44.55.77.10; N=asks-later.measure.example
cat $C/client.pem $C/int.pem > /tmp/leafchain.pem
c() { curl -sS --http1.1 --max-time 10 --proto '=https' --resolve "$N:$PORT:$A" --cacert "${CA:-$C/ca.pem}" --cert /tmp/leafchain.pem --key $C/client.key -o /tmp/body -w 'status %{http_code}, %{time_total} s, redirects followed %{num_redirects}' "$@" 2>&1; echo "; $(head -c 150 /tmp/body 2>/dev/null | tr -d '\n')"; : > /tmp/body; }
echo "## $(curl -V | head -1 | cut -d' ' -f1-5)"
PORT=443;  printf '%-62s ' "renegotiation (443 /asks), GET"; c "https://$N/asks"
head -c 20000 /dev/zero | tr '\0' x > /tmp/post
PORT=443;  printf '%-62s ' "renegotiation (443 /asks), POST of 20,000 bytes"; c -H 'Content-Type: application/soap+xml' --data-binary @/tmp/post "https://$N/asks"
PORT=8443; printf '%-62s ' "first handshake (8443)"; c "https://$N:8443/open"
PORT=9443; printf '%-62s ' "TLS 1.3 allowed (9443 /asks)"; c "https://$N:9443/asks"
PORT=9443; printf '%-62s ' "TLS 1.3 allowed (9443 /asks), held to TLS 1.2 (--tls-max 1.2)"; c --tls-max 1.2 "https://$N:9443/asks"
PORT=7445; printf '%-62s ' "only SHA-1 signatures listed (7445)"; c "https://$N:7445/asks"
PORT=7446; printf '%-62s ' "no extended master secret, RSA key exchange with CBC (7446)"; c "https://$N:7446/asks"
PORT=443;  printf '%-62s ' "/moved: a redirect"; c "https://$N/moved"
PORT=443;  printf '%-62s ' "an authority this side does not trust"; CA=$C/strangerca.pem c "https://$N/asks"
PORT=443;  printf '%-62s ' "30 calls in a row, renegotiation: each process, start to end"
for i in $(seq 30); do s=$(date +%s%N); curl -sS --http1.1 --resolve "$N:443:$A" --cacert $C/ca.pem --cert /tmp/leafchain.pem --key $C/client.key -o /dev/null "https://$N/asks"; e=$(date +%s%N); echo $(( (e - s) / 10000 )); done | sort -n | awk '{a[NR]=$1} END {printf "median %.1f ms, fastest %.1f, slowest %.1f\n", a[16]/100, a[1]/100, a[NR]/100}'
