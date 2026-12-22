# The images, each by its digest.
IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes@sha256:d463a23ca6df4e830d29c9e750d75cd7b05928c1ec25d4e0390c4f2fe4bb58e4}   # the product's, of 22 December 2026
MINIO=${MINIO:-pgsty/minio@sha256:b6bfe7239bfc83fb90d31612d9704d86039dd714f7904b3f1ad68f211e602372}
POSTGRES=${POSTGRES:-pgvector/pgvector:0.8.7-pg18@sha256:2358fcba361ed2233a5ed81b5fe4ca779ccb304120ce531a3bf51c0ed7e2bc11}
PLAYWRIGHT=${PLAYWRIGHT:-mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199}
DEBIAN=${DEBIAN:-debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979}
PYTHON=${PYTHON:-python:3.13-alpine@sha256:2dafa4c95926379dcc636436837cce19e084c7c42cf65f141e011529febca06e}
