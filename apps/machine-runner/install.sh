#!/bin/sh
# Installs context-machine from its GitHub Release. No sudo: it goes in your home.
# (Setting a computer up for bots is the exception: --service=system, below.)
#
#   curl -fsSL https://raw.githubusercontent.com/Supa-Media/context/main/apps/machine-runner/install.sh | sh
#   sh install.sh --version 0.1.0
#   curl -fsSL .../install.sh | sh -s -- --service
#
# --service also pairs this computer (it prints a link and a short code; a person
# says yes in Context) and installs the background service for your user, so one
# line takes a computer from nothing to connected.
#
#   curl -fsSL .../install.sh | sudo sh -s -- --service=system
#
# --service=system sets the computer up for bots, and is the one that needs an
# administrator: this computer's key goes in a system account of its own, where no
# bot can read it, and the program where only root can change it. It starts at boot.
# The work still runs in your account (or --for NAME's), never as root.
#
# It asks GitHub for the newest release whose tag starts with machine-runner-v,
# because "latest" belongs to whichever release was made last in this repository.
# A prerelease is never picked: name it with --version.
# CONTEXT_MACHINE_VERSION (or --version) pins one; CONTEXT_MACHINE_DIR changes the
# install root (default: $HOME/.context-machine); CONTEXT_RELEASE_REPO (owner/name)
# reads another repository's releases (default: Supa-Media/context).
set -eu

REPO="${CONTEXT_RELEASE_REPO:-Supa-Media/context}"
case "$REPO" in
  */*/* | /* | */ | *[!A-Za-z0-9._/-]*) echo "install.sh: CONTEXT_RELEASE_REPO must be owner/name, not $REPO" >&2; exit 1 ;;
  */*) ;;
  *) echo "install.sh: CONTEXT_RELEASE_REPO must be owner/name, not $REPO" >&2; exit 1 ;;
esac
TAG_PREFIX="machine-runner-v"
INSTALL_DIR="${CONTEXT_MACHINE_DIR:-$HOME/.context-machine}"
BIN_DIR="$INSTALL_DIR/bin"
VERSION="${CONTEXT_MACHINE_VERSION:-}"
SERVICE=""
PERSON=""
SERVER=""

die() {
  echo "install.sh: $*" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version)
      [ $# -ge 2 ] || die "--version needs a value, e.g. --version 0.1.0"
      VERSION="$2"
      shift 2
      ;;
    --version=*)
      VERSION="${1#--version=}"
      shift
      ;;
    --service)
      SERVICE="user"
      shift
      ;;
    --service=user|--service=system)
      SERVICE="${1#--service=}"
      shift
      ;;
    --service=*)
      die "--service takes user or system, not ${1#--service=}"
      ;;
    --for)
      [ $# -ge 2 ] || die "--for needs an account's name"
      PERSON="$2"
      shift 2
      ;;
    --server)
      SERVER=1
      shift
      ;;
    -h|--help)
      echo "usage: install.sh [--version X] [--service[=user|system]] [--for NAME] [--server]   (X is 0.1.0 or machine-runner-v0.1.0)"
      exit 0
      ;;
    *)
      die "unknown argument: $1"
      ;;
  esac
done

if [ "$SERVICE" = "system" ] && [ "$(id -u)" != 0 ]; then
  echo "Setting a computer up for bots needs an administrator: its key goes in a system" >&2
  echo "account of its own, where no bot can read it. Run this instead:" >&2
  echo "  curl -fsSL https://raw.githubusercontent.com/$REPO/main/apps/machine-runner/install.sh | sudo sh -s -- --service=system" >&2
  exit 1
fi
if [ "$SERVICE" = "system" ]; then
  # A Mac's sudo keeps the person's PATH: as root, no program comes from a folder of theirs.
  PATH="/usr/bin:/bin:/usr/sbin:/sbin"
  export PATH
fi
# `curl -q` below: nor does curl read a settings file of theirs.
command -v curl >/dev/null 2>&1 || die "curl is required"
[ -z "$PERSON" ] || [ "$SERVICE" = "system" ] || die "--for goes with --service=system"
[ -z "$SERVER" ] || [ "$SERVICE" = "system" ] || die "--server goes with --service=system"

# Work out the release tag: pinned, or the newest machine-runner-v* release.
if [ -n "$VERSION" ]; then
  case "$VERSION" in
    "$TAG_PREFIX"*) TAG="$VERSION" ;;
    *) TAG="${TAG_PREFIX}${VERSION}" ;;
  esac
else
  # GitHub lists drafts and prereleases beside releases, and says which each is after its tag. One of those installs
  # only when it is named: a prerelease is how a version is tried on our own computers first.
  TAG="$(curl -q -fsSL "https://api.github.com/repos/$REPO/releases?per_page=30" \
    | tr ',{' '\n\n' \
    | sed -n -e 's/^ *"tag_name": *"\([^"]*\)".*/tag \1/p' \
        -e 's/^ *"draft": *\([a-z]*\).*/draft \1/p' \
        -e 's/^ *"prerelease": *\([a-z]*\).*/prerelease \1/p' \
    | awk -v prefix="$TAG_PREFIX" '
        $1 == "tag" { tag = $2; draft = "" }
        $1 == "draft" { draft = $2 }
        $1 == "prerelease" && $2 == "false" && draft == "false" && index(tag, prefix) == 1 && !found { print tag; found = 1 }
      ' || true)"
  [ -n "$TAG" ] || die "no machine-runner release found in the last 30 releases"
fi

# The tag goes into a URL, so only accept what a release tag can look like.
case "$TAG" in
  "$TAG_PREFIX"[0-9]*) ;;
  *) die "not a machine-runner release tag: $TAG" ;;
esac
case "$TAG" in
  *[!A-Za-z0-9._+-]*) die "not a machine-runner release tag: $TAG" ;;
esac

# Pick the target triple this build is published under.
os="$(uname -s)"
machine="$(uname -m)"
case "$machine" in
  x86_64|amd64) arch="x86_64" ;;
  arm64|aarch64) arch="aarch64" ;;
  *) die "unsupported architecture: $machine" ;;
esac
case "$os" in
  Linux) target="$arch-unknown-linux-musl" ;;
  Darwin) target="$arch-apple-darwin" ;;
  *) die "unsupported operating system: $os" ;;
esac

ARCHIVE="context-machine-$target.tar.gz"
BASE="https://github.com/$REPO/releases/download/$TAG"

tmp=""
if [ "$SERVICE" = "system" ]; then
  # The program runs from here once, and some servers let nothing run from /tmp.
  for base in /var/lib /var/db; do
    [ -n "$tmp" ] || [ ! -d "$base" ] || tmp="$(mktemp -d "$base/context-machine-install.XXXXXX" 2>/dev/null || true)"
  done
  # Never the temporary folder a Mac's sudo keeps: it is the person's own.
  [ -n "$tmp" ] || die "no folder of root's to unpack in"
fi
[ -n "$tmp" ] || tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"

echo "Downloading context-machine $TAG for $target..."
curl -q -fsSL -o "$ARCHIVE" "$BASE/$ARCHIVE" || die "could not download $BASE/$ARCHIVE"
curl -q -fsSL -o "$ARCHIVE.sha256" "$BASE/$ARCHIVE.sha256" || die "could not download the checksum"

# Refuse anything that does not match the published digest.
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum -c "$ARCHIVE.sha256" >/dev/null 2>&1 || die "checksum mismatch; refusing to install"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 -c "$ARCHIVE.sha256" >/dev/null 2>&1 || die "checksum mismatch; refusing to install"
else
  die "need sha256sum or shasum to verify the download"
fi

tar -xzf "$ARCHIVE" context-machine || die "the archive does not contain context-machine"
[ -f context-machine ] || die "the archive does not contain context-machine"

if [ "$SERVICE" = "system" ]; then
  # 0.2.9 and older have no such service, and would set up something else under its name.
  chmod 0755 context-machine
  case "$(./context-machine --version)" in
    "context-machine 0.0."* | "context-machine 0.1."* | "context-machine 0.2."*)
      die "bots need context-machine 0.3.0 or newer, and the newest release is $TAG" ;;
  esac
  set -- service install --system
  [ -z "$PERSON" ] || set -- "$@" --for "$PERSON"
  [ -z "$SERVER" ] || set -- "$@" --server
  # Its folder is root's to clean up, whatever happens in it.
  ./context-machine "$@"
  exit 0
fi

mkdir -p "$BIN_DIR"
cp context-machine "$BIN_DIR/context-machine.new"
chmod 0755 "$BIN_DIR/context-machine.new"
mv -f "$BIN_DIR/context-machine.new" "$BIN_DIR/context-machine"

echo "Installed $BIN_DIR/context-machine"

path_hint() {
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *)
      echo
      echo "$BIN_DIR is not on your PATH. Add this line to your shell profile:"
      echo "  export PATH=\"$BIN_DIR:\$PATH\""
      ;;
  esac
}

if [ -n "$SERVICE" ]; then
  # The runner keeps its key and grant in the folder it was installed into.
  CONTEXT_MACHINE_DIR="$INSTALL_DIR"
  export CONTEXT_MACHINE_DIR
  cd "$HOME" 2>/dev/null || cd /
  echo
  # Pairing ends with a person's yes on the code it prints: a computer is never
  # trusted because it asked.
  "$BIN_DIR/context-machine" pair || die "pairing did not finish; run: $BIN_DIR/context-machine pair"
  echo
  "$BIN_DIR/context-machine" service install \
    || die "could not install the service; run: $BIN_DIR/context-machine service install"
  if [ "$os" = "Linux" ]; then
    echo
    echo "To keep it running after you log out, and start it at boot:"
    echo "  loginctl enable-linger \"\$USER\""
  fi
  path_hint
  exit 0
fi

echo
echo "Next:"
echo "  context-machine pair"
echo "  context-machine service install"
path_hint
