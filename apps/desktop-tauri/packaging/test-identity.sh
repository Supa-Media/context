#!/usr/bin/env bash
# Make a throwaway code-signing identity on a CI Mac, and print nothing secret.
#
#   bash packaging/test-identity.sh "Context test signing"
#
# The updater and the move from the Electron app both turn on one question:
# does the new app satisfy the signature rule of the one it replaces? Asking it
# for real needs two apps signed by the same certificate. Apple's stays out of
# pull requests, so this makes one that is trusted by this runner alone. It
# changes the machine's trust settings, so it refuses to run outside CI.
set -euo pipefail
name="$1"
[ "${CI:-}" = "true" ] || { echo "This changes the Mac's trust settings; it only runs in CI." >&2; exit 1; }
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
password="$(/usr/bin/openssl rand -hex 16)"
keychain="${RUNNER_TEMP:-/tmp}/context-test.keychain-db"

cat > "$dir/cert.conf" <<CONF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $name
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
CONF
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 2 -config "$dir/cert.conf" \
  -keyout "$dir/key.pem" -out "$dir/cert.pem" 2>/dev/null
/usr/bin/openssl pkcs12 -export -inkey "$dir/key.pem" -in "$dir/cert.pem" -out "$dir/id.p12" -passout "pass:$password"

/usr/bin/security create-keychain -p "$password" "$keychain"
/usr/bin/security set-keychain-settings -lut 21600 "$keychain"
/usr/bin/security unlock-keychain -p "$password" "$keychain"
/usr/bin/security import "$dir/id.p12" -k "$keychain" -f pkcs12 -P "$password" -T /usr/bin/codesign >/dev/null
/usr/bin/security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
# shellcheck disable=SC2046
/usr/bin/security list-keychains -d user -s "$keychain" $(/usr/bin/security list-keychains -d user | tr -d '"')
sudo /usr/bin/security add-trusted-cert -d -r trustRoot -p codeSign -k /Library/Keychains/System.keychain "$dir/cert.pem"
/usr/bin/security find-identity -v -p codesigning "$keychain" | grep -q "$name"
echo "This runner can sign as \"$name\"."
