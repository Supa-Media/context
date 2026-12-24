# Shared by the packaging scripts. Source it; it does nothing by itself.
# shellcheck shell=bash
tauri_folder="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo_root="$(cd "$tauri_folder/../.." && pwd)"
out="$tauri_folder/packaging/out"
# The bundler is npm's prebuilt one: the same program, without compiling it.
TAURI_CLI_VERSION="2.13.1"

tauri() { npx --yes "@tauri-apps/cli@$TAURI_CLI_VERSION" "$@"; }

# The runner behind "Let Tex use this Mac", for one processor. The Electron app
# carried both processors' copies in every download.
build_runner() {
  local target="$1"
  mkdir -p "$out"
  MACOSX_DEPLOYMENT_TARGET=13.0 cargo build --release --locked --manifest-path "$repo_root/apps/machine-runner/Cargo.toml" --target "$target"
  cp "$repo_root/apps/machine-runner/target/$target/release/context-machine" "$out/context-machine-$target"
}

# Say how large a file is, against the same file of the last Electron release,
# and fail when it is past its budget.
weigh() {
  local file="$1" before="$2" budget="$3" size
  size="$(wc -c < "$file" | tr -d ' ')"
  local line
  line="$(awk -v n="$(basename "$file")" -v a="$size" -v b="$before" \
    'BEGIN { printf "%s: %.1f MB, was %.1f MB (%.0f times smaller)", n, a / 1e6, b / 1e6, b / a }')"
  echo "$line"
  [ -z "${GITHUB_STEP_SUMMARY:-}" ] || echo "- $line" >> "$GITHUB_STEP_SUMMARY"
  [ "$size" -le "$budget" ] || { echo "::error::$(basename "$file") is over its budget of $budget bytes."; return 1; }
}

# The newest version of the app anybody can have installed, like 0.2.4. The
# runner's releases are tagged differently and do not count.
newest_release() {
  local tags
  tags="$(git ls-remote --tags https://github.com/Supa-Media/context 'v*')"
  sed -nE 's#.*refs/tags/v([0-9]+\.[0-9]+\.[0-9]+)$#\1#p' <<<"$tags" | sort -V | tail -n 1 | grep .
}

# `$1` with its last number one higher.
after() { echo "${1%.*}.$((${1##*.} + 1))"; }

# The version a release build gets: `<major>.<minor>.<run>` in the deploy
# workflow, as the Electron app is numbered, and otherwise one past the newest.
# An installed app ignores anything not above its own number, so that fails.
release_version() {
  local newest version
  newest="$(newest_release)"
  version="$(after "$newest")"
  if [ -n "${RELEASE_RUN:-}" ]; then
    version="$(node -p 'require(process.argv[1]).version.split(".").slice(0, 2).join(".")' "$repo_root/apps/desktop/package.json").$RELEASE_RUN"
  fi
  if [ "$version" = "$newest" ] || [ "$(printf '%s\n%s\n' "$newest" "$version" | sort -V | tail -n 1)" != "$version" ]; then
    echo "::error::$version is not above $newest, the newest release, so no installed app would take it." >&2
    return 1
  fi
  echo "$version"
}

# Read a Mac script's two arguments into arch, target, before, kind, name, app.
# shellcheck disable=SC2034 # read by the scripts that source this
mac_build() {
  arch="$1" kind="$2"
  case "$arch" in
    arm64) target=aarch64-apple-darwin; before=132607182 ;;
    x64) target=x86_64-apple-darwin; before=139214951 ;;
    *) echo "arm64 or x64, not $arch" >&2; return 1 ;;
  esac
  case "$kind" in
    preview) name="Context Preview" ;;
    release) name="Context" ;;
    *) echo "preview or release, not $kind" >&2; return 1 ;;
  esac
  app="$out/$name.app"
}

# Apple's tools name the signer. Logs here are public, so that line is cut.
redact() { sed -E -e 's/(Developer ID [A-Za-z ]*: ).*/\1[redacted]/' -e 's/\([A-Z0-9]{10}\)/([redacted])/g' -e 's/(TeamIdentifier=).*/\1[redacted]/'; }

# Run something of Apple's, and show what it said only when it fails.
quietly() {
  local said
  said="$("$@" 2>&1)" || { echo "$said" | redact >&2; echo "::error::$1 ${2:-} failed" >&2; return 1; }
}
