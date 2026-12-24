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
  cargo build --release --locked --manifest-path "$repo_root/apps/machine-runner/Cargo.toml" --target "$target"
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
