#!/bin/sh
# What the stand-in saw: the TLS version, the client certificate's subject, and the request body's size and digest.
body=$(sha256sum | cut -c1-16)
printf 'Content-Type: text/plain\r\n\r\n'
printf 'tls=%s client=%s method=%s body-bytes=%s body-sha256=%s\n' "$SSL_PROTOCOL" "${SSL_CLIENT_S_DN:-none}" "$REQUEST_METHOD" "${CONTENT_LENGTH:-0}" "$body"
