# A client certificate and an outbound WebSocket through the outbound guard

A throwaway measurement. The server makes neither kind of call today. This tries both in the product's image
(Bun 1.4.4), against made-up services on a network that leads nowhere, with the repository's own outbound guard
(`packages/engine/src/net-guard.ts`) doing the checking. Nothing here is product code, and nothing was sent to a real
service.

State: done on x86_64. Both work, and the guard needs no change for either. One part needs a new piece: signing with
a certificate's key needs the `.pfx` opened by something other than Bun.

## How to run it

```sh
mkdir certs && docker run --rm --entrypoint sh -v "$PWD":/bench:ro -v "$PWD/certs":/certs \
  ghcr.io/agentes-chat/agentes:latest /bench/make-certs.sh /certs
CERTS="$PWD/certs" GUARD=/path/to/packages/engine/src/net-guard.ts ./run.sh
```

`ONLY=cert,sign,open,relay` picks parts. The run reported here is `out/x86_64.txt`;
`out/certificate-part-again.txt` is the certificate part run once more, with the `openssl` program tried on every file.

Two containers of the product's image on a Docker network marked internal. `outguard-up` holds the outside services at
`44.55.66.10`, an address the guard counts as public, under made-up names (`mtls.measure.example`,
`chat.measure.example`). `outguard-srv` is the server's side and runs `measure.ts`. The certificates are made by the
image's own `openssl`: a root, an issuing authority under it, a client certificate shaped like a Brazilian company's
(a made-up name and a number of zeros, RSA 2048), and that certificate as a `.pfx` packed five ways.

The service that demands a client certificate is `openssl s_server`, so the referee is not Bun.

## 1. A call with a client certificate

**It works, and the `.pfx` is used as it is.** The guard's fetch (`publicHttpsFetch`) already takes the function it
sends with. Wrapping that function to add `pfx` and `passphrase` is all it took:

```ts
publicHttpsFetch({ request: (o, cb) => https.request({ ...o, pfx, passphrase }, cb) })
```

Every check and the pinning stay the guard's own code.

| The `.pfx` | Result |
| --- | --- |
| Modern packing (AES-256, SHA-256) | accepted; the service read the company's name |
| Legacy packing (RC2-40 and 3DES, SHA-1), as older exports are | accepted |
| 3DES packing (SHA-1) | accepted |
| A password with accents, modern and legacy packing | accepted |
| The wrong password, or none | refused before any connection: "PFX MAC verification failed - is the passphrase correct?" |
| No certificate (the control) | refused by the service: certificate required |
| A certificate from an authority the service does not know | refused by the service: unknown CA |
| A service that trusts the root alone, `.pfx` with its chain | accepted: the issuing authority's certificate is sent too |
| The same, `.pfx` without its chain | refused: unknown CA |

With the certificate attached the guard still refused a name that resolves to a private address, a name that resolves
to a public and a private address, a private address typed as a number, and `http://`. A name the resolver could not
find again still connected, to the address checked before.

Other facts:

- **The guard ties no certificate to a host.** A call to another service with the certificate attached went through
  (that service asked for none). Attaching it only for the account's hosts is the caller's work.
- **No socket is shared between calls.** A call with no certificate, and a call with another certificate, right after
  one with the certificate were both refused by the service. Each call is a new TLS handshake: about 5 ms here, median
  of 20.
- **Bun's own `fetch` does not take a `.pfx`.** `fetch(url, { tls: { pfx, passphrase } })` sent no certificate and
  said nothing about it. `tls: { cert, key }` works. The guard sends with `node:https`, which does take the `.pfx`.

## 2. Signing with the certificate's key

**The signing works; getting the key does not, in Bun alone.** Bun (like Node) gives no key out of a `.pfx`:
`createPrivateKey` refuses the file, and a TLS context made from it signs handshakes and nothing else. So to sign
bytes, the `.pfx` has to be opened by something else first. A TLS call does not need this; signing does.

| What opens the `.pfx` | Modern | Legacy | 3DES | Accents, modern | Accents, legacy |
| --- | --- | --- | --- | --- | --- |
| node-forge 1.4.0, in this process | yes, 98 ms | yes, 38 ms | yes, 32 ms | **no** | yes |
| The image's `openssl` program, with `-legacy` | yes, 7 ms | yes | yes | yes | yes |

- **node-forge** is pure JavaScript and keeps the key in the process. It is in the image today only through the phone
  app's build tooling, so the server would have to depend on it (BSD-3-Clause or GPL-2.0). It could not open the
  modern packing with an accented password, given the password as text or as UTF-8 bytes.
- **`openssl`** is in the image (3.5.7, with its legacy provider). With `-legacy` it opened all five; without it,
  the legacy packing fails. The key then crosses a pipe from another process.

Once the key is a key object:

- RSA with SHA-256 over a short XML fragment: a 2,048-bit signature, checked here against the certificate and checked
  again by the `openssl` program ("Verified OK"; with one byte added, "Verification failure").
- 0.54 ms a signature; 14 ms for one over 5 MB.
- Held as a WebCrypto key marked not extractable, it signs the same bytes and refuses to be exported
  ("key is not extractable").

This was signing bytes. Signed XML also needs the XML put in canonical form first, which was not tried.

## 3. An outbound WebSocket

**It works, and four of the five ways tried keep the guard's guarantees.** The guard's exported check for a direct
connection (`publicHostAddress`, used for databases today) returns the checked address; the socket then goes to that
address and never to the name again.

| Way | Opens | Pinned to the checked address | A 307 at the handshake | A certificate for another name |
| --- | --- | --- | --- | --- |
| 1. Bun's `WebSocket`, by name | yes | **no**: it resolves the name itself and takes no resolver | not followed | refused |
| 2. Bun's `WebSocket` to the address, with `Host` and `tls.servername` | yes | yes | not followed | refused |
| 3. The `ws` package (Bun's own), with `lookup` and `servername` | yes | yes | not tried | not tried |
| 4. `node:https` with Upgrade headers and the guard's pinned lookup | yes | yes | comes back as a plain 307 | not tried |
| 5. TLS to the address and the handshake written by hand | yes | yes | refused, and it says where it pointed | refused |

In every 307 case the service it pointed to was never reached.

For ways 2 and 5:

- **The name is checked and sent.** Without `tls.servername` the connection to the bare address is refused (the
  certificate names no address). An endpoint that accepts one server name only accepted the right name and refused
  another, so the name is what TLS sends.
- **The guard's refusals apply:** a name that resolves to a private address, one that resolves to a public and a
  metadata address, a local name and `ws://` were refused before any connection.
- **A port other than 443.** The guard has no rule on ports. The account's host list decides, with a rule of ten
  lines here: `chat.measure.example:5222` allows port 5222, and `chat.measure.example` alone refuses it.
- **A credential is swapped in at the handshake.** The app's side sent `Authorization: Bearer STAND-IN`; the service
  read the real token and the right `Host`.
- **A client certificate on the handshake works** with the `.pfx` as it is in way 5, and with `tls: { cert, key }` in
  way 2. Way 2 with `tls: { pfx }` sends no certificate, as with `fetch`.

### Relaying

Three relays were built on those sockets, each between a socket from the app's side and the outbound one:

- **tunnel**: the server reads the app's own handshake, checks it, writes it again to the service (way 5), and after
  that passes bytes untouched.
- **messages, by hand**: the server ends the app's WebSocket itself and speaks WebSocket outward over way 5 with a
  frame reader and writer of 32 lines (`wsframes.ts`).
- **messages, Bun's socket**: the same with way 2 outward, and no frame code at all.

One socket through each, and one straight to the service, carried the same traffic for 225 seconds: 40 s of messages
(text every second, 64 kB of bytes every ten, one message of 8 MB), 150 s of silence, 30 s of messages.

| | Straight | tunnel | messages, by hand | messages, Bun's socket |
| --- | --- | --- | --- | --- |
| Messages back whole, of 78 (8.9 MB) | 78 | 78 | 78 | 78 |
| Echo time, median | 0.9 ms | 1.1 ms | 1.3 ms | 1.3 ms |
| Open after 150 s of silence | yes | yes | yes | yes |
| Closed from the server's side: the app's side saw | | 1001, clean, 2 ms | 4001, clean, 2 ms | 4001, clean, 2 ms |
| ... and the service saw | | 1001 | 1001 | 1000 |
| Both sockets cut with no close frame | | 1006 on both sides | 1006 on both sides | 1006 on both sides |
| The service closes with its own code 4100 | | the app's side saw 4100, clean | the same | the same |
| Sockets the relay still held afterwards | | 0 | 0 | 0 |

Each relay refused, with a 502 to the app's side, a target whose handshake answers 307 and a target with a local
name.

**The relays differ in one thing that matters: who holds what a slow service has not read.** A sender in its own
process pushed 100 messages of 1 MB at once.

| | To a service that reads at once | To a service that reads slowly, after 8 s |
| --- | --- | --- |
| tunnel | all arrived in 0.2 s; relay memory +35 MB | relay memory +28 MB; 69 MB still waiting in the sender |
| messages, by hand | 0.4 s; +36 MB | relay memory **+294 MB**; nothing waiting in the sender |
| messages, Bun's socket | 0.3 s; +38 MB | relay memory **+227 MB**; nothing waiting in the sender |

The tunnel passes the slowness back to the sender. A message relay takes everything in and holds it, so it needs a
rule of its own (a cap on what it holds, then a close). No such rule was built here.

What the tunnel costs in exchange: it needs the app's side as a plain socket (a `node:net` server here, which works in
Bun); it cannot count messages, only bytes; and it can only add a close frame of its own between two frames, which
this run did during silence.

## What Bun could not do

- `fetch` and `WebSocket` with `tls: { pfx }`: no certificate is sent, with no error. `node:https` and `node:tls` take
  the `.pfx`.
- Give a private key out of a `.pfx`.
- Take a resolver for its own `WebSocket`. It takes an address and a server name, which does the same.

## Not measured

- A real service, and how long one leaves a silent socket open.
- IPv6 addresses.
- Compression on the WebSocket (`permessage-deflate`).
- Hundreds of sockets at once.
- A certificate with an elliptic-curve key, and one on a hardware token.
- Signed XML (canonical form).
- Another library for opening a `.pfx` in the process.
- arm64.
