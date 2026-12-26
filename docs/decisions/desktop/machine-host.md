# The runner stays its own program

_Part of [the desktop shell](../desktop.md)._

"Let Tex use this Mac" runs `context-machine` (`apps/machine-runner`), which was
already Rust. `apps/desktop-tauri/crates/machine-host` starts it, watches it and
stops it. (Claude, for Dev, 2026-12-24.)

### It is not linked in, though it could be

The runner starts itself again for its hooks, handles its own signals, exits the
process when it is done, and aborts on a panic. Linked into the app, its crash
would end a meeting that is being recorded. In a release it sits beside the
app's own program.

### Its grant is a file for a moment, and never an argument

Any program of the same account can read another's arguments and environment. The
grant is kept in the keychain, written to a 0600 file in a new folder, and
deleted once the runner has said something that shows it was read. Electron
deleted it at the runner's first line, which is printed before the read.

### It ends with the app, however the app ends

A force quit gives the app no chance to stop anything, and Tex would go on
working on that computer with no switch to turn it off. So the app holds the
runner's stdin open and passes `--stop-with-stdin`. The system closes that pipe
when the app dies, and a Mac has no other signal for it. It is a flag because a
runner started from a terminal or as a service has no app to end with. Held by
`the_runner_and_its_job_end_with_the_app`.

### How it ends says what to do next

The runner's exit code is part of its interface:

| Code | Meaning | What the app does |
| --- | --- | --- |
| 3 | A person disconnected this computer, or the gateway no longer knows it | Forgets the grant, turns the switch off and leaves it off |
| 4 | The grant does not fit this machine's key | Forgets it and registers again |
| 5 | Another copy took over | Waits five minutes |

After any other ending it tries again, from two seconds up to five minutes
apart. Code 3 is also remembered in a file, so a launch does not undo what
somebody chose on the Tex page. Only turning the switch on by hand does.

Code 3 is the one today's Electron app reads, and it registers again by itself.
The runner is shared, so its numbers are too; only what the app does differs.

### It gives way to the system service

A computer that runs bots has the runner as a system service, with its key in an
account of its own ([the runner](../../../apps/machine-runner/README.md)). The
app then starts no second runner: it looks before every start and while its own
runner is idle, and says the Mac is already set up. It also gives its own
pairing back and deletes that key, which sits in the person's account. The
service is one for the whole computer and works for one person, so on a Mac that
several people share, only that person's app gives way. (Claude, for Dev,
2026-12-25.)

"Set up" is read from the service's file: it exists and names this person. A
file left by an install or uninstall that stopped half way reads the same, and
the app then gives back its pairing and nothing does the work. So a test build
(Context Preview) also asks the system whether the service is loaded, launchd
on a Mac and systemd's `ActiveState` on Linux, and otherwise runs its own
runner. The released app still reads the file alone until the project's owner
turns the check on. (Claude, 2026-12-26.)

Held by `crates/machine-host/tests/host.rs`, the tests in
`crates/machine-host/src/service.rs` and the runner's `tests/e2e.rs`.
