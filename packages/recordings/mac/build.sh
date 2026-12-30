#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export MACOSX_DEPLOYMENT_TARGET=14.0
swift build --arch arm64 -c release --product ContextASR >&2
bin="$(swift build --arch arm64 -c release --show-bin-path)"
lib="$bin/libContextASR.dylib"
nm -gU "$lib" | grep '_context_asr_run$' >&2
echo "$lib"
