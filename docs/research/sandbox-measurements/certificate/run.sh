#!/bin/sh
# run.sh   The whole measurement. Everything that stands for the server runs in the product's image; the stand-in
# portal is Apache httpd on a Docker network that leads nowhere, at an address the outbound guard counts as public.
# CERTS is the folder make-certs.sh filled (it makes the `work` folder the second tools read from); GUARD is the
# path of packages/engine/src/net-guard.ts. Output goes to out/. Every container, network and built image is named
# with PREFIX and removed at the end; pulled images (httpd, node, debian) are left for the caller to remove.
here=$(cd "$(dirname "$0")" && pwd); IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; NODE_IMAGE=${NODE_IMAGE:-node:24.22.3-slim}
CERTS=${CERTS:?the folder of made-up certificates}; GUARD=${GUARD:?the path of packages/engine/src/net-guard.ts}
OUT=${OUT:-$here/out}; REPEAT=${REPEAT:-20}; P=${PREFIX:-certmeasure}; mkdir -p "$OUT"
clean() { docker rm -f $P-apache $P-cert $P-xml $P-prove $P-bun $P-fallback $P-curl $P-node $P-nss $P-chrome >/dev/null 2>&1; docker network rm $P-int >/dev/null 2>&1; [ -n "$KEEP_IMAGES" ] || docker rmi $P-tools $P-chrome >/dev/null 2>&1; }
clean; trap clean EXIT INT TERM
docker image inspect $P-tools >/dev/null 2>&1 || docker build -q -t $P-tools -f "$here/tools.Dockerfile" "$here" >/dev/null || exit 1
docker image inspect $P-chrome >/dev/null 2>&1 || docker build -q -t $P-chrome -f "$here/browser.Dockerfile" "$here" >/dev/null || exit 1
lock="--cap-drop ALL --security-opt no-new-privileges --read-only"; mounts="-v $here:/bench:ro -v $CERTS:/certs:ro"
{ echo "image: $IMAGE $(docker image inspect "$IMAGE" --format '{{.Id}} created {{.Created}} {{.Architecture}}')"; echo "host: $(uname -srm), $(nproc) cores, shared with other work; $(date -u +%FT%TZ)"; } > "$OUT/where.txt"

# 1. Opening, the facts and packing anew, with no path to write to and no network.
docker run --rm --name $P-cert --network none $lock --memory 1g $mounts -e ONLY=open,facts,pack -e REPEAT=$REPEAT --entrypoint bun "$IMAGE" /bench/certificate.ts > "$OUT/certificate-no-disk.txt" 2>&1
# 2. Signing and the signed XML (the checking tools read files in /tmp and /work), and the packed files kept for the browser.
docker run --rm --name $P-cert --network none $lock --tmpfs /tmp --memory 1g $mounts -v "$CERTS/work":/work -e ONLY=sign,xml,pack -e KEEP_PACKED=1 -e REPEAT=5 --entrypoint bun "$IMAGE" /bench/certificate.ts > "$OUT/certificate-signing.txt" 2>&1
docker run --rm --name $P-xml --network none $lock $mounts $P-tools sh -c '
  echo "## The signed XML checked by $(xmlsec1 --version)"; cd /certs/work
  v() { xmlsec1 --verify --id-attr:Id http://www.portalfiscal.inf.br/nfe:infNFe "$@" 2>&1 | grep -E "^OK|^FAIL|References|do not match|verification failed" | cut -c1-200 | head -4 | tr "\n" ";"; echo; }
  printf "%-58s " "nfe-signed.xml (RSA-SHA1), the made-up root trusted:"; v --trusted-pem /certs/ca.pem --untrusted-pem /certs/int.pem nfe-signed.xml
  printf "%-58s " "nfe-tampered.xml (the total changed after signing):"; v --trusted-pem /certs/ca.pem --untrusted-pem /certs/int.pem nfe-tampered.xml
  printf "%-58s " "nfe-sha256.xml (RSA-SHA256):"; v --trusted-pem /certs/ca.pem --untrusted-pem /certs/int.pem nfe-sha256.xml
  printf "%-58s " "nfe-signed.xml with no root trusted:"; v nfe-signed.xml
  echo "what xmlsec1 digested for the signed element (its canonical form):"; xmlsec1 --verify --store-references --id-attr:Id http://www.portalfiscal.inf.br/nfe:infNFe --trusted-pem /certs/ca.pem --untrusted-pem /certs/int.pem nfe-signed.xml 2>&1 | grep -A1 "PreDigest data - start" | tail -1' > "$OUT/signed-xml-check.txt" 2>&1

# 3. The stand-in, its referee, then Bun and the fallbacks.
docker network create --internal --subnet 44.55.77.0/24 $P-int >/dev/null || exit 1
docker run -d --name $P-apache --network $P-int --ip 44.55.77.10 --user 33:33 $lock --tmpfs /tmp --memory 512m \
  --network-alias asks-later.measure.example --network-alias asks-first.measure.example --network-alias elsewhere.measure.example \
  $mounts httpd:2.4 httpd -DFOREGROUND -f /bench/standin/httpd.conf >/dev/null || exit 1
n=0; until docker logs $P-apache 2>&1 | grep -q "resuming normal operations" || [ $n -ge 40 ]; do sleep 0.25; n=$((n+1)); done
docker run --rm --name $P-prove --network $P-int $lock $mounts --entrypoint sh "$IMAGE" /bench/standin/prove.sh > "$OUT/standin-proof.txt" 2>&1
docker run --rm --name $P-bun --network $P-int $lock --tmpfs /tmp --memory 1g $mounts -v "$GUARD":/app/packages/engine/src/net-guard.ts:ro -e NODE_EXTRA_CA_CERTS=/certs/ca.pem --entrypoint bun "$IMAGE" /bench/bun-calls.ts > "$OUT/bun-calls.txt" 2>&1
docker run --rm --name $P-fallback --network $P-int $lock --memory 1g $mounts --entrypoint bun "$IMAGE" /bench/fallback-openssl.ts > "$OUT/fallback-openssl.txt" 2>&1
docker run --rm --name $P-curl --network $P-int $lock --tmpfs /tmp --memory 512m $mounts $P-tools /bench/fallback-curl.sh > "$OUT/fallback-curl.txt" 2>&1
pem() { sed 's/$/\\n/' "$@" | tr -d '\n'; }
json() { printf '{"cert":"%s","key":"%s","ca":"%s"}' "$(pem "$CERTS/client.pem" "$CERTS/int.pem")" "$(pem "$CERTS/client.key")" "$(pem "$CERTS/ca.pem")"; }
{ json | docker run --rm -i --name $P-node --network $P-int $lock --memory 512m $mounts --entrypoint node "$NODE_IMAGE" /bench/fallback-node.mjs
  printf '%-62s ' "30 calls, a Node process each (start to end)"
  json | docker run --rm -i --name $P-node --network $P-int $lock --tmpfs /tmp --memory 512m $mounts --entrypoint sh "$NODE_IMAGE" -c 'cat > /tmp/in.json; for i in $(seq 30); do s=$(date +%s%N); node /bench/fallback-node.mjs once < /tmp/in.json >/dev/null; e=$(date +%s%N); echo $(( (e - s) / 10000 )); done | sort -n | awk "{a[NR]=\$1} END {printf \"median %.1f ms, fastest %.1f, slowest %.1f\n\", a[16]/100, a[1]/100, a[NR]/100}"; ls -l /usr/local/bin/node | awk "{printf \"the node program: %.0f MB\n\", \$5/1048576}"'; } > "$OUT/fallback-node.txt" 2>&1

# 4. The packed files and a browser's certificate store.
docker run --rm --name $P-nss --network none $lock --tmpfs /tmp $mounts $P-tools /bench/browser-store.sh > "$OUT/browser-store.txt" 2>&1
docker run --rm --name $P-chrome --network $P-int --security-opt no-new-privileges --tmpfs /tmp:exec,size=1500m --shm-size 256m --memory 2g $mounts $P-chrome /bench/browser-store.sh chrome >> "$OUT/browser-store.txt" 2>&1
{ echo; echo "## What the stand-in logged for Chromium's calls (port, TLS version, request, status, the client certificate it saw)"; docker logs $P-apache 2>&1 | grep '^port=' | grep 'file=' | grep -v favicon | sed 's/ keepalive-request=.*//' | cut -c1-210; } >> "$OUT/browser-store.txt"

# The stand-in's own account of the run: every request, and how many times it started a renegotiation.
{ echo "## The stand-in's log: $(docker logs $P-apache 2>&1 | grep -c AH02221) renegotiations requested (AH02221), $(docker logs $P-apache 2>&1 | grep -c 'port=8444') requests reached the redirect's target (8444)"
  docker logs $P-apache 2>&1 | grep -E "resuming normal operations|compiled against" | cut -c1-200
  echo "requests, counted by port, version, request line, status and whether a client certificate was seen:"
  docker logs $P-apache 2>&1 | grep '^port=' | grep -v 'file=' | sed 's/ keepalive-request=.*//; s/client="-"/no certificate/; s/client="CN=\([^,:]*\).*/certificate of \1/' | sort | uniq -c; } > "$OUT/standin-log.txt" 2>&1
echo "done: $(ls "$OUT" | tr '\n' ' ')"
