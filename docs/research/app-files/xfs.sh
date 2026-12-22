#!/bin/sh
# xfs.sh <volume>   On GitHub's machine only: a volume on XFS, a file system that can share blocks between two files.
set -e; img=$HOME/appfiles-xfs.img; truncate -s 8G "$img"; command -v mkfs.xfs >/dev/null || sudo apt-get install -y -qq xfsprogs >/dev/null
mkfs.xfs -q "$img"; dev=$(sudo losetup -f --show "$img"); docker volume create --opt type=xfs --opt device="$dev" "$1" >/dev/null
