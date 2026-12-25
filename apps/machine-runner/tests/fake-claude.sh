#!/bin/bash
# A stand-in `claude`: answers `auth status`, reads stream-json from stdin,
# prints an init with the session id it was given, a tool step, waits as the
# brief says, echoes any mail it was sent, then a result.
if [ "$1" = "auth" ]; then echo '{"loggedIn": true}'; exit 0; fi
sid=""; prev=""
for a in "$@"; do
  if [ "$prev" = "--session-id" ] || [ "$prev" = "--resume" ]; then sid="$a"; fi
  prev="$a"
done
pwd > "$FAKE_LOG.cwd"
echo $$ > "$FAKE_LOG.pid"
printf '%s\n' "$@" > "$FAKE_LOG.argv"
echo "{\"type\":\"system\",\"subtype\":\"init\",\"session_id\":\"$sid\"}"
IFS= read -r first
echo "$first" > "$FAKE_LOG.first"
echo '{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"Plan the fix."},{"type":"text","text":"Running the tests."},{"type":"tool_use","name":"Bash","input":{"command":"SECRET=x cargo test"}}]}}'
secs=$(echo "$first" | sed -n 's/.*sleep:\([0-9]*\).*/\1/p')
[ -n "$secs" ] && sleep "$secs"
extra=""
while IFS= read -r -t 1 line; do extra="$line"; done
res="all done"
case "$extra" in *Mail*vouch*) res="got mail";; esac
echo "{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"$res\",\"usage\":{\"input_tokens\":5,\"output_tokens\":7}}"
# "linger": a background command left running holds the output open after the answer, as a backgrounded
# `gh auth login` did on 2026-11-05.
case "$first" in *linger*) (sleep 600) & ;; esac
