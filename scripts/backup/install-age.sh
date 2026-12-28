#!/usr/bin/env bash
# Puts the pinned age and age-keygen into the given folder (Linux, x86-64). Stops when the download differs from the checksum.
set -euo pipefail
version="v1.4.0"
checksum="63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd"
target="${1:?Usage: install-age.sh <folder>}"
if [ "$(uname -s)-$(uname -m)" != "Linux-x86_64" ]; then
  echo "This script supports Linux on x86-64 only." >&2
  exit 1
fi
download="$(mktemp -d)"
trap 'rm -rf "$download"' EXIT
curl --fail --silent --show-error --location --proto '=https' --retry 3 --output "$download/age.tar.gz" \
  "https://github.com/FiloSottile/age/releases/download/${version}/age-${version}-linux-amd64.tar.gz"
if ! echo "${checksum}  ${download}/age.tar.gz" | sha256sum --check --status; then
  echo "The age download does not match its checksum. Nothing was installed." >&2
  exit 1
fi
mkdir -p "$target"
tar --extract --gzip --file "$download/age.tar.gz" --directory "$target" --strip-components=1 age/age age/age-keygen
echo "age ${version} installed."
