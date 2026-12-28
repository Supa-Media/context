#!/usr/bin/env bash
# Make a keychain holding Apple's signing certificate, for one CI job.
#
#   bash packaging/signing-keychain.sh            # needs CSC_LINK, CSC_KEY_PASSWORD
#   bash packaging/signing-keychain.sh --delete
#
# This repository's logs are public, and the certificate names the company and
# its Apple team. So nothing here prints the certificate: the job gets its
# SHA-1 through GITHUB_ENV, masked. `deploy-desktop.yml` has the longer version
# of this, with the reasons, for the Electron app.
set -euo pipefail
[ "${CI:-}" = "true" ] || { echo "This changes the keychain search list; it only runs in CI." >&2; exit 1; }
dir="$RUNNER_TEMP/desktop-signing"
keychain="$dir/signing.keychain-db"

if [ "${1:-}" = "--delete" ]; then
  security list-keychains -d user -s login.keychain-db
  security delete-keychain "$keychain" 2> /dev/null || true
  rm -rf "$dir"
  exit 0
fi

: "${CSC_LINK:?the signing certificate is not set}" "${CSC_KEY_PASSWORD:?its password is not set}"
umask 077
mkdir -p "$dir"
trap 'rm -f "$dir/certificate.p12"' EXIT
printf '%s' "$CSC_LINK" | tr -d '\r\n' | openssl base64 -d -A > "$dir/certificate.p12"

password="$(openssl rand -hex 24)"
echo "::add-mask::$password"
security create-keychain -p "$password" "$keychain"
# Longer than a slow notarization, or the keychain is locked when it returns.
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$dir/certificate.p12" -k "$keychain" -f pkcs12 -P "$CSC_KEY_PASSWORD" -T /usr/bin/codesign > /dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" > /dev/null
security list-keychains -d user -s "$keychain" login.keychain-db

hash="$(security find-identity -v -p codesigning "$keychain" | awk '/Developer ID Application/ { print $2; exit }')"
[ -n "$hash" ] || { echo "::error::The keychain holds no valid Developer ID Application certificate."; exit 1; }
echo "::add-mask::$hash"
echo "SIGNING_HASH=$hash" >> "$GITHUB_ENV"
echo "The keychain holds a Developer ID Application certificate."
