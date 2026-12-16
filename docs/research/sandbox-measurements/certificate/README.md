# A client certificate as the server would hold it: opened over pipes, signing, and a server that asks by renegotiation

A throwaway measurement. The server holds no client certificate today. This tries the whole path in the product's
image (Bun 1.4.4, whose TLS is BoringSSL; the image's `openssl` program, 3.5.7): a `.pfx` opened by `openssl` with
nothing on disk, the certificate's facts, signing with the key, a call to a server that asks for the certificate
only after the request, and the key packed again for a browser. Every certificate is made up at run time, and
nothing was sent to a real service. Nothing here is product code.

It follows [the earlier measurement](../outbound-guard/README.md), which sent a `.pfx` through the outbound guard
(`packages/engine/src/net-guard.ts`) but read the file from disk, signed with SHA-256 only and called no server
that renegotiates.

State: done on x86_64, on a machine shared with other work (so the times wander: read them as ranges).

## The answers

- **Does opening over pipes work for every packing and key type tried?** Yes. Eleven files (modern, legacy RC2-40,
  3DES, accented passwords, an empty password, the newer PBMAC1 integrity check; RSA 2048, P-256 and P-384) opened
  with `openssl pkcs12 -noenc -legacy -passin fd:3`, the file on standard input and the password on a fourth
  descriptor, in a container with no path to write to. 10 to 17 ms each (median). The legacy provider is in the
  image, as a Debian package of its own.
- **Which signing schemes work in the server's process?** All that were chosen: RSA PKCS#1 v1.5 with SHA-1, SHA-256,
  SHA-384 and SHA-512, RSA-PSS with SHA-256, SHA-384 and SHA-512, and ECDSA on P-256 and P-384. Each signature was
  checked by `openssl`. One XML signed in the NF-e form (RSA-SHA1) was accepted by `xmlsec1`. Bun does not refuse a
  scheme asked of the wrong kind of key, so the signing call has to check that itself.
- **Does Bun reach a server that asks by renegotiation?** **Yes.** A renegotiation the server starts is answered by
  the guard's pinned `node:https` request, by `fetch`, by a bare `node:tls` socket and by `Bun.connect`, with the
  key and certificate as PEM, GET and POST. What Bun's documentation says always fails is `tlsSocket.renegotiate()`,
  the client starting one, and that is so. No other caller is needed. One case Bun does not answer: a server that
  allows TLS 1.3 and asks after the request by post-handshake authentication; holding the request to TLS 1.2 gets
  through.
- **If it ever could not**, in order of cost: the image's own `openssl s_client` (nothing to add, a process per
  call, 17 to 20 ms), `curl` (16 MB added, a process per call, 19 to 25 ms), Node.js (121 MB added; 64 to 78 ms as a
  process per call, 10 to 14 ms inside a helper that stays up). All three kept the guard's rules. None is needed today.
- **Does a file packed anew work for a browser's certificate store?** Yes for the store Chrome and Chromium read on
  Linux (NSS): `openssl`'s default packing, made over pipes with a one-time password in 11 to 21 ms, was imported
  and Chromium then presented the certificate. Not the PBMAC1 variant, which an older NSS refuses. The stores of
  macOS and Windows were not tried.

## How to run it

```sh
mkdir certs
docker run --rm --entrypoint sh --network none -v "$PWD":/bench:ro -v "$PWD/certs":/certs \
  ghcr.io/agentes-chat/agentes:latest /bench/make-certs.sh /certs
CERTS="$PWD/certs" GUARD=/path/to/packages/engine/src/net-guard.ts ./run.sh
```

`run.sh` needs Docker, the product's image, `httpd:2.4`, `node:24.22.3-slim`, `debian:trixie-slim` and Playwright's
image (`mcr.microsoft.com/playwright:v1.63.0-noble`, for its Chromium); it builds two small images of second tools
(`tools.Dockerfile`: `xmlsec1`, NSS's tools, `curl`; `browser.Dockerfile`: Chromium with NSS's tools). `PREFIX` names
its containers. `certs/` is ignored by git.

| File | What it is |
| --- | --- |
| `make-certs.sh` | The made-up authority, the client certificates and every `.pfx`, made by the image's `openssl` |
| `certificate.ts` | Opening, facts, signing, the signed XML and packing anew (`ONLY=open,facts,sign,xml,pack`) |
| `standin/httpd.conf`, `standin/echo.cgi` | The stand-in portal: Apache httpd 2.4.72 with mod_ssl (OpenSSL 3.5.10) |
| `standin/prove.sh` | The referee: `openssl s_client` shows what the stand-in does before Bun is tried |
| `bun-calls.ts` | Bun against the stand-in |
| `fallback-openssl.ts`, `fallback-curl.sh`, `fallback-node.mjs` | The three other callers |
| `browser-store.sh` | The packed files into NSS, and Chromium presenting them |
| `extra-checks.sh` | What the image holds; how long a password the pipe carries |
| `out/` | The raw output of the run reported here. A second whole run, on fresh certificates, gave the same outcomes |

Where it ran (`out/where.txt`): the image `ghcr.io/agentes-chat/agentes:latest` created 2026-11-12 (Debian 13,
Bun 1.4.4, BoringSSL `41bf9b5`), Linux 7.3.7, 12 cores. The server's side ran as the image's own user with a
read-only root, no capabilities and, for opening and packing, no network and no writable path except the two
memory-backed ones Docker always mounts (`/dev/shm`, `/dev/mqueue`), which stayed empty.

## 1. Opening over pipes

`out/certificate-no-disk.txt`, `out/extra-checks.txt`.

```ts
spawn("openssl", ["pkcs12", "-noenc", "-legacy", "-passin", "fd:3"], { stdio: ["pipe", "pipe", "pipe", "pipe"] })
// the file to standard input, the password and a newline to descriptor 3; PEM comes back on standard output
```

| The `.pfx` | Opened | Median of 20 |
| --- | --- | --- |
| Modern packing (AES-256, SHA-256), RSA 2048 | yes | 16.7 ms |
| Legacy packing (RC2-40 and 3DES, SHA-1), RSA 2048 | yes | 12.2 ms |
| 3DES packing (SHA-1), RSA 2048 | yes | 15.2 ms |
| A password with accents, modern packing | yes | 11.7 ms |
| A password with accents, legacy packing | yes | 11.6 ms |
| Elliptic-curve key P-256, modern packing | yes | 13.3 ms |
| Elliptic-curve key P-256, legacy packing | yes | 15.3 ms |
| Elliptic-curve key P-384, modern packing | yes | 15.9 ms |
| The newer integrity check (PBMAC1), RSA 2048 | yes | 13.2 ms |
| An empty password | yes | 10.6 ms |
| No issuing authority inside | yes | 9.9 ms |

The fastest run of each was 8 to 11 ms; an earlier, quieter run had medians of 8 to 12 ms. A child that only prints
`openssl version` took 4.7 ms, so about half the time is starting a process. Ten files opened at once took 31 ms
in all.

**How the two go in.**

- The file on standard input and the password on descriptor 3 works, through `node:child_process`. `Bun.spawn`'s
  own `stdio` is documented with three entries; a fourth given to it hung the child in a first try, which was not
  looked into.
- The password as the first line of standard input and the file right after it (`-passin stdin`) also works, with
  three descriptors.
- The password in the child's environment (`-passin env:`) works; OpenSSL's documentation warns against it.
- The file on descriptor 3 by path (`-in /dev/fd/3`) does **not** work: Bun hands a child sockets, and a socket
  cannot be opened again by its path ("No such device or address"). Standard input is a socket too.
- A password is read up to 1,023 bytes. One of 1,024 says "invalid password".

**What each failure says.** The words on the left of each arrow are what `openssl` gives; the server has to turn
them into its own.

| Case | `openssl` | What the server can say |
| --- | --- | --- |
| The wrong password; none where one is needed; the accents left out; Latin-1 bytes instead of UTF-8 | exit 1, `Mac verify error: invalid password?` | the password is wrong |
| No key inside (certificates only) | **exit 0**, certificates and no key | the file holds no private key |
| A key and no certificate | **exit 0**, a key and no certificate | the file holds no certificate |
| The file cut short; an empty file | exit 1, `asn1 encoding routines ... not enough data` | not a certificate file |
| Random bytes; a PEM file named `.pfx` | exit 1, `asn1 encoding routines ... wrong tag` | not a certificate file |
| Legacy packing opened without `-legacy` | exit 1, `Error outputting keys and certificates ... unsupported` | a packing this server cannot read |
| The legacy provider missing (any file, with `-legacy`; simulated by pointing OpenSSL at an empty module folder) | exit 1, `pkcs12: unable to load provider legacy` | this server cannot open certificates |
| No `openssl` program | the spawn fails: `ENOENT: Executable not found in $PATH` | this server cannot open certificates |
| A certificate already run out, or not yet valid | **exit 0**: `openssl` opens it without a word | ran out on (its date) |

Three of these are the server's own checks, since `openssl` exits 0: no key, no certificate, and the dates. One
message covers every wrong password, and a damaged integrity check would read the same.

With `-legacy` on the command line a server without the legacy provider opens nothing, not even a modern file.
Without `-legacy` it opens modern files only. So either the provider is required, or the server tries without it
second.

**What the image holds.** `/usr/bin/openssl`, OpenSSL 3.5.7 (Debian `openssl 3.5.7-1~deb13u3`), and the legacy
provider at `/usr/lib/x86_64-linux-gnu/ossl-modules/legacy.so`, which is **a package of its own**,
`openssl-provider-legacy`. An image built from the main branch on 2026-12-15 holds the same two. The repository's
`Dockerfile` names neither: both come with the base image (`oven/bun:1.4.4`). The image has no `curl`, Python or
Node (`node` there is Bun).

## 2. The certificate's facts

`out/certificate-no-disk.txt`, under "The certificate's facts".

The certificate that belongs to the key is the one `X509Certificate.checkPrivateKey(key)` accepts; the others are
its chain. Bun's `node:crypto` `X509Certificate` then gives, in under 3 ms:

| Fact | From | Example |
| --- | --- | --- |
| Who it names | `subject` | `C=BR, O=Example Contabilidade Ltda, OU=Certificado PJ A1, CN=EXAMPLE CONTABILIDADE LTDA:00000000000000` |
| Who issued it | `issuer` | `O=Measurement, CN=Measurement Issuing CA` |
| Its dates | `validFrom`, `validTo` | `Dec 16 00:01:27 2026 GMT`, which `new Date()` reads |
| Its fingerprint | `fingerprint256` (and `fingerprint` for SHA-1) | `20:F9:5A:…:F7:D8` |
| Its serial, its key | `serialNumber`, `publicKey.asymmetricKeyType` | `rsa` 2048, `ec` `prime256v1` |

The fingerprint, serial and both dates agreed with `openssl x509` reading the same certificate over a pipe, for the
RSA, the elliptic-curve and the run-out certificate.

- **A certificate already run out is refused** by comparing `validTo` with the clock: the file that ran out the day
  before was refused with its date, and so was one that starts the next day. `openssl x509 -checkend 0` agrees (exit
  1). Nothing in the opening refuses it by itself.
- **One fact Bun cannot read.** The made-up certificate was given the company's number twice: after the colon in
  its common name, and in an `otherName` (2.16.76.1.3.3) among its alternative names. Bun gives the second as
  `othername:<unsupported>`. `openssl x509 -ext subjectAltName` prints it
  (`othername: 2.16.76.1.3.3:00000000000000`). No real certificate was read here.

## 3. Signing with that key

`out/certificate-signing.txt`, `out/signed-xml-check.txt`.

The key that came over the pipe became a key object (`createPrivateKey`) and signed 104 bytes. Each signature was
checked by the `openssl` program against the certificate's public key, and again with one byte added to the data,
which every check refused.

| Scheme | In `node:crypto` | Checked by `openssl` | Each |
| --- | --- | --- | --- |
| RSA PKCS#1 v1.5 with SHA-1 | `sign("sha1", data, key)` | Verified OK | 0.55 ms |
| RSA PKCS#1 v1.5 with SHA-256, SHA-384, SHA-512 | `sign("sha256", …)` | Verified OK | 0.52 to 0.54 ms |
| RSA-PSS with SHA-256, SHA-384, SHA-512 | `padding: RSA_PKCS1_PSS_PADDING`, `saltLength: RSA_PSS_SALTLEN_DIGEST` | Verified OK | 0.53 to 0.60 ms |
| ECDSA P-256 with SHA-256 (also SHA-384, SHA-512) | `sign("sha256", data, key)`, a DER signature | Verified OK | 0.02 ms |
| ECDSA P-384 with SHA-384 | the same | Verified OK | 0.55 ms |
| ECDSA, the raw form (r then s) that XML signatures and JOSE use | `dsaEncoding: "ieee-p1363"` | Verified OK, once rewritten as DER | as above |

Those times are from a quiet moment; on the busier full run the RSA ones were 0.7 to 0.9 ms. One RSA-SHA1 signature
over 5 MB took 8 ms.

- **Held as WebCrypto keys marked not extractable**, the same keys signed every scheme above, SHA-1 included (each
  checked by `openssl`), and refused to be exported ("key is not extractable"). WebCrypto signs ECDSA in the raw
  form only.
- **Bun does not refuse a scheme the key cannot do.** RSA-PSS asked of the elliptic-curve key returned a plain ECDSA
  signature; a raw ECDSA signature asked of the RSA key returned a plain PKCS#1 one; MD5 and RSA-PSS with SHA-1
  signed. Only a digest that does not exist was refused. The list of schemes and the match with the key's kind
  (`key.asymmetricKeyType`, `asymmetricKeyDetails.namedCurve`) are the signing call's own checks.

**One signed XML in the NF-e form.** An enveloped signature over the element named by `Id`: canonical XML 1.0, a
SHA-1 digest, RSA-SHA1, the certificate embedded in `KeyInfo`. The document was written already in canonical form
(no space between tags, no self-closing tags, attributes in order), so the canonical bytes are string work: the
signed element and `SignedInfo` each get the namespace they inherit, and nothing else changes. 2,935 bytes, built
and signed in under 1 ms.

`xmlsec1` 1.2.41, in another container, with the made-up root trusted:

| Document | `xmlsec1 --verify` |
| --- | --- |
| The signed one (RSA-SHA1) | OK, 1 reference of 1 |
| The same with its total changed after signing | FAIL: "data and digest do not match" |
| The same form with RSA-SHA256 and a SHA-256 digest | OK |

The canonical form `xmlsec1` says it digested is the string this script digested, accents and `&amp;` included.

## 4. A server that asks by renegotiation

`out/standin-proof.txt`, `out/bun-calls.txt`, `out/standin-log.txt`.

**The stand-in.** Apache httpd on a Docker network that leads nowhere, at `44.55.77.10`, which the guard counts as
public. Port 443 speaks TLS 1.2 only and asks for nothing in its handshake; the path `/asks` has a per-location
`SSLVerifyClient require`, which Apache's documentation describes as forcing a renegotiation "after the HTTP request
was read but before the HTTP response is sent". Port 8443 asks in the first handshake. The answer says what the
server saw: the TLS version, the client certificate's subject, the body's size and digest.

**The referee, first.** `openssl s_client` 3.5.7, from the product's image, on `/asks` with the certificate:

```
>>> ClientHello   <<< Certificate   >>> Finished   <<< Finished      the first handshake: nothing asked
<<< HelloRequest                                                      after the request: the server starts another
>>> ClientHello   <<< Certificate   <<< CertificateRequest
>>> Certificate   >>> CertificateVerify   >>> Finished   <<< Finished
HTTP/1.1 200 OK   tls=TLSv1.2 client=CN=EXAMPLE CONTABILIDADE LTDA:00000000000000,…
```

With `-no_renegotiation` the same client answers the HelloRequest with a `no_renegotiation` warning and the server
ends the connection. So the stand-in does renegotiate, and a client gets through only if it goes along.

**Bun, with the key and certificate as PEM.**

| Way | First handshake (8443) | Renegotiation (443 `/asks`) |
| --- | --- | --- |
| The guard's pinned request: `publicHttpsFetch({ request: (o, cb) => https.request({ ...o, cert, key }, cb) })`, GET | 200 | **200** |
| The same, a POST of 20,000 bytes | 200 | **200**, the body whole |
| Bun's `fetch` with `tls: { cert, key }`, by name, GET | 200 | **200** |
| The same, a POST of 20,000 bytes | not tried | **200** |
| Bun's `fetch` to the address, with `Host` and `tls.serverName` | 200 | **200** |
| A bare `node:tls` socket to the address, the request written by hand | 200 | **200** |
| `Bun.connect` with `tls` | 200 | **200**; its `handshake` callback ran twice |

In every 200 the stand-in read the company's name from the certificate, and its log counts 342 renegotiations
requested in the whole run.

`tlsSocket.renegotiate()` returns `false` and calls back with `ERR_TLS_RENEGOTIATION_UNSUPPORTED` ("TLS session
renegotiation is unsupported by this TLS implementation"). That is the client starting a renegotiation, which is
what Bun's documentation says always fails. A renegotiation the server starts is another thing, and Bun answers it.

**Older servers' shapes**, each on a port of its own, each asking by renegotiation:

| The stand-in | Bun (the guard's request and `fetch`) | `openssl s_client` 3.5.7 |
| --- | --- | --- |
| Only the suites with RSA key exchange and CBC (AES256-SHA, AES128-SHA) | 200 | 200 |
| No extended master secret | 200 | 200 |
| Both of those | 200 | 200 |
| A certificate request that lists SHA-1 signatures only | 200 | refused, until its security level is lowered |
| TLS 1.3 allowed: asks after the request by post-handshake authentication | **403**, "Cannot perform Post-Handshake Authentication" | 403, and 200 with `-enable_pha` |
| The same server, the request held to TLS 1.2 (`maxVersion: "TLSv1.2"`) | 200, by renegotiation | |

**Refusals, through the guard**, when the server asks by renegotiation:

| Case | What comes back |
| --- | --- |
| No certificate to give | `TypeError: error:10000410:SSL routines:OPENSSL_internal:SSLV3_ALERT_HANDSHAKE_FAILURE` |
| A certificate from an authority the server does not know | `…:TLSV1_ALERT_UNKNOWN_CA` |
| A certificate that ran out the day before | `…:SSLV3_ALERT_CERTIFICATE_EXPIRED` |
| A redirect (`/moved`, 307 to another host) | `TypeError: A redirect isn't followed for this address`; with `redirect: "manual"` the 307 itself. The other host was never reached |
| A POST of 200,000 bytes on a new connection | 413 from the stand-in |

The 413 is the stand-in's, not Bun's. A server that renegotiates has to hold the request's body while it does
(Apache's `SSLRenegBufferSize`, 131,072 bytes by default); 100,000 bytes passed and 200,000 did not. The same
200,000 bytes passed where the certificate is asked in the first handshake, and on a connection an earlier call had
already renegotiated. A real portal has a limit of its own, which was not looked at.

**Sockets are kept and shared, by certificate.** The stand-in keeps connections alive, and Bun then sends the next
call with the same key and certificate down the same socket (the server's log numbers them), through the guard as
well as through `fetch`. The earlier measurement saw no sharing because its server closed every connection.

| Calls in a row, to the same host | 1 as A | 2 with no certificate | 3 as B | 4 as A |
| --- | --- | --- | --- | --- |
| Renegotiation, the guard and `fetch` | A | refused | B | A |
| First handshake, the guard and `fetch` | A | refused | B | A |
| A path that asks for nothing | A | nobody | B | A |

Thirty calls at once, half as A and half as B, were each answered as the right account. So a socket is not shared
across certificates, nor with a call that has none. Within one account it is: on the path that asks for nothing,
call 1 arrived with A's certificate because an earlier call of A's had renegotiated on that socket.

**Time per call**, 30 calls in a row, twice:

| | Median |
| --- | --- |
| The guard, first handshake | 3.9 to 5.3 ms |
| The guard, renegotiation, the socket kept | 3.7 to 4.1 ms |
| The guard, renegotiation, a new connection each (`Connection: close`) | 8.8 to 10.1 ms |
| Bun's `fetch`, renegotiation, the socket kept | 3.3 to 3.7 ms |
| Bun's `fetch`, renegotiation, `keepalive: false` | 7.4 to 8.8 ms |

A renegotiation is a second handshake inside the first, so a new connection costs about twice a kept one.

## 5. If Bun could not: the other callers

`out/fallback-openssl.txt`, `out/fallback-curl.txt`, `out/fallback-node.txt`.

Bun can, so none of this is needed today. It was measured as a fallback on record, with the guard's rules kept: the
socket goes to the checked address, the name is sent and checked in TLS, and no redirect is followed (the stand-in's
log shows no request ever reached the redirect's target).

| Caller | In the image | How it runs | Per call, renegotiation | How the key reaches it | Reaches |
| --- | --- | --- | --- | --- | --- |
| `openssl s_client`: `-connect <address>`, `-servername`, `-verify_hostname`, `-verify_return_error` | yes, 3.5.7 | a process per call | 17 ms (15 to 26); 20 ms in a second run | over descriptors, see below | both stand-ins; post-handshake authentication with `-enable_pha`; not the SHA-1-only one |
| `curl` 8.14.1 (OpenSSL): `--resolve name:443:<address>` | no: 23 packages, 14.8 MB (a 15.8 MB layer) | a process per call | 19 to 25 ms | the same way (files were used here) | both, and post-handshake authentication as it is; not the SHA-1-only one |
| Node.js 24.22.3 (OpenSSL 3.5.9): `https.request` with a pinned `lookup` | no: a 121 MB program | a process per call, or a helper that stays up | 64 to 78 ms per process; 10 to 14 ms in a helper | as JSON on standard input | both; not post-handshake authentication unless held to TLS 1.2; not the SHA-1-only one |
| The image's `libssl.so.3` called from Bun through `bun:ffi` | yes | in the server's process | not tried | never leaves the process | not tried |

- **`openssl s_client` carries bytes, not HTTP.** The request is written by hand and the answer read by hand
  (status line, headers, `Content-Length` or chunks: about fifteen lines here). It follows nothing, so a 307 comes
  back as a 307. A name the certificate does not carry and an authority not trusted were both refused before any
  request was sent ("hostname mismatch", "certificate verify failed"). It trusts the system's authorities
  (`/etc/ssl/certs`), not Bun's bundled ones. Ten calls at once took 52 ms.
- **The key without touching disk.** `-cert` and `-key` take paths, and the sockets Bun gives a child cannot be
  opened by path. A three-line `sh` reads the PEM from descriptors 3 to 5, hands each to `openssl` as a
  here-document (a pipe, in the image's `dash`) and replaces itself with `openssl`. While a call was under way the
  child's command line and environment held no key material.
- **The stand-in that lists SHA-1 signatures only** is refused by all three as they come (`s_client` gets through
  with its security level lowered), and answered by Bun. So the fallbacks are not a superset of what Bun reaches.
- **What adding `curl` costs** is in `out/curl-in-image.txt`: installed on top of the product's image it kept the
  image's OpenSSL 3.5.7.

## 6. A file for a browser

`out/certificate-no-disk.txt` under "packed into a new .pfx", `out/browser-store.txt`.

For a browser session that needs the certificate as a file, the kept key and certificates go back into a `.pfx`:

```ts
spawn("openssl", ["pkcs12", "-export", "-name", "certificate", "-passout", "fd:3"], { stdio: ["pipe", "pipe", "pipe", "pipe"] })
// the key, its certificate and the chain as PEM to standard input, a one-time password to descriptor 3; the .pfx comes back
```

Nothing is written to disk. Each file opened again with its password to the same key and certificate, chain
included, and was refused with another password. 11 to 21 ms each (median of 20).

The store tried is NSS, which Chrome and Chromium read on Linux (`~/.pki/nssdb`). Each file went into a store of its
own with `pk12util`; Chrome for Testing 153 (Playwright's Chromium, on Ubuntu 24.04) then called both stand-ins,
with a policy that lets it pick the certificate without a dialog. The verdict is the stand-in's log.

| Packing (`openssl pkcs12 -export` …) | NSS 3.110 (Debian 13) | NSS 3.98 (Ubuntu 24.04) | Chromium then presented it |
| --- | --- | --- | --- |
| The default: AES-256, SHA-256 | imported | imported | yes, on both stand-ins |
| `-legacy`: RC2-40 and 3DES, SHA-1 | imported | imported | yes |
| 3DES, SHA-1 | imported | imported | yes |
| AES-256 with a SHA-1 integrity check (`-macalg sha1`) | imported | imported | yes |
| `-pbmac1_pbkdf2` | imported | **refused**, as "the security password entered is incorrect" | no |

The same for the RSA and the P-256 key. With nothing imported Chromium was refused by both stand-ins.

Chromium also answers the renegotiation: on `/asks` the stand-in logged one refused request with no certificate and
then the same request with the certificate.

## What this changes in what was chosen

- **How calls to servers that renegotiate are made:** the same way as every other call, through the guard's pinned
  request with `cert` and `key`. Bun 1.4.4 answers the server's renegotiation.
- **A server that allows TLS 1.3 and asks after the request** is not reached unless the request is held to TLS 1.2.
  The portals seen asking after the request were seen doing it by TLS 1.2 renegotiation, so this may never come up;
  it is one option on the request if it does.
- **"No socket is shared between calls"**, from the earlier measurement, holds only for a server that closes each
  connection. With one that keeps them, calls with the same key and certificate share a socket, and calls with
  another certificate or none never do.
- **The image has two things to name**, not one: `openssl` and `openssl-provider-legacy`. Legacy files need the
  second, and with `-legacy` on the command line every file does.
- **Three refusals are the server's own**, since `openssl` exits 0: no key, no certificate, and a certificate out of
  its dates.
- **The signing call checks the scheme against the key's kind itself.** Bun signs whatever it is asked, with
  whatever the key can do.
- **The password goes on a fourth descriptor through `node:child_process`**, or as the first line of standard
  input. It is read up to 1,023 bytes.
- **The company's number in the certificate's `otherName`** cannot be read with Bun's `X509Certificate`. The common
  name carries it, or `openssl x509 -ext subjectAltName` reads it.
- **A file for a browser uses `openssl`'s default packing**, not PBMAC1.

## What was not measured

- A real portal: none was called. So not their TLS software, their suites, whether they renegotiate securely
  (a server without the renegotiation extension of RFC 5746 could not be built here), the size of request they hold
  while renegotiating, or which authorities' roots the server has to trust to call them.
- A `.pfx` made by anything but OpenSSL 3.5.7: Windows' export, Java's `keytool`, a certificate authority's own tool.
  Among them, an accented password as those tools encode it.
- A real certificate: its fields, its chain, where it carries the company's number.
- RSA keys other than 2048, curves other than P-256 and P-384, a certificate on a hardware token.
- A WebSocket handshake against a server that renegotiates.
- A renegotiation in the middle of a body sent in chunks or without its length.
- XML that is not already written in canonical form (prefixes, white space, comments), and any XML library.
- The stores of macOS (Keychain) and Windows, Firefox's own store, and Chromium's dialog without the policy. How the
  packed file reaches the browser's computer, how the import is driven there, and removing the key afterwards.
- Many renegotiations at once, and the memory of the child processes.
- The `bun:ffi` caller, and any TLS library written in JavaScript.
- arm64.

## What was read

- Bun's documentation, as served for 1.4.2 (the runtime here is 1.4.4):
  [Node.js compatibility, `node:tls`](https://github.com/oven-sh/bun/blob/bun-v1.4.2/docs/runtime/nodejs-compat.mdx)
  ("Bun uses BoringSSL, so `tlsSocket.renegotiate()` always fails"),
  [`fetch` and its `tls` option](https://github.com/oven-sh/bun/blob/bun-v1.4.2/docs/runtime/networking/fetch.mdx),
  [child processes](https://github.com/oven-sh/bun/blob/bun-v1.4.2/docs/runtime/child-process.mdx).
- OpenSSL: [pass phrase options](https://github.com/openssl/openssl/blob/master/doc/man1/openssl-passphrase-options.pod)
  (`fd:`, `stdin`, `env:`, one line read), the option tables of
  [`pkcs12`](https://github.com/openssl/openssl/blob/master/apps/pkcs12.c) and
  [`s_client`](https://github.com/openssl/openssl/blob/master/apps/s_client.c), and the `-help` of each in the image.
- Apache httpd 2.4, [mod_ssl](https://httpd.apache.org/docs/2.4/mod/mod_ssl.html): `SSLVerifyClient` in
  per-directory context, `SSLRenegBufferSize`.
