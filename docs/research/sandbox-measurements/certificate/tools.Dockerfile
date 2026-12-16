# The second tools of the measurement, none of them in the product's image: xmlsec1 checks the signed XML, pk12util and
# certutil are the browser's certificate store (NSS), curl is one of the candidates for a server that renegotiates.
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends xmlsec1 libnss3-tools curl openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
