#!/usr/bin/env bash
# Start the app, quit it the way the Dock does, and check that it ended well and
# ran none of the exit handlers that can abort a busy process (app/src/leave.rs).
#
#   bash packaging/quit-mac.sh <binary>
#
# The binary has to be one that cargo made: a signed one refuses the library.
set -euo pipefail
bin="$1"
work="$(mktemp -d)"
cat > "$work/watch.c" <<'C'
#include <stdio.h>
#include <stdlib.h>
static void mark(const char *name) {
  char path[1024];
  snprintf(path, sizeof path, "%s/%s", getenv("QUIT_WATCH"), name);
  FILE *file = fopen(path, "w");
  if (file) fclose(file);
}
__attribute__((constructor)) static void begin(void) { mark("loaded"); }
__attribute__((destructor)) static void end(void) { mark("handlers-ran"); }
C
cat > "$work/quit.swift" <<'S'
import AppKit
let app = NSRunningApplication(processIdentifier: pid_t(CommandLine.arguments[1])!)
exit(app?.terminate() == true ? 0 : 1)
S
cc -dynamiclib -o "$work/watch.dylib" "$work/watch.c"
swiftc -o "$work/quit" "$work/quit.swift"

mkdir "$work/seen"
QUIT_WATCH="$work/seen" DYLD_INSERT_LIBRARIES="$work/watch.dylib" \
  "$bin" --fake-signals "--user-data-dir=$work/data" &
pid=$!
sleep 10
"$work/quit" "$pid" || { echo "::error::The app was not there to quit."; kill -9 "$pid" || true; exit 1; }
(sleep 60; kill -9 "$pid" 2> /dev/null) &
watchdog=$!
status=0
wait "$pid" || status=$?
kill "$watchdog" 2> /dev/null || true
[ "$status" = 0 ] || { echo "::error::Quitting ended with $status."; exit 1; }
[ -e "$work/seen/loaded" ] || { echo "::error::The watching library was not loaded, so this proves nothing."; exit 1; }
[ ! -e "$work/seen/handlers-ran" ] || { echo "::error::Quitting ran the exit handlers."; exit 1; }
echo "It quit, and ran no exit handler."
