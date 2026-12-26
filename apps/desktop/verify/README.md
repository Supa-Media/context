# Desktop verify: is the new shell as good as the old one?

Runs a desktop shell from the outside, Electron or Tauri, and asks both the same
questions. The shell is pointed at a page this folder serves, which plays the
console and then plays an attacker. The page only reports; `src/judge.mjs`
decides.

```sh
pnpm --filter @context/desktop build && pnpm --filter @context/desktop verify --electron
pnpm --filter @context/desktop verify --app /Applications/Context.app --out result.json
pnpm --filter @context/desktop verify:test # the judges, against shells broken on purpose
```

Add `--only bridge,restart` for some of the checks, `--runs 0` to skip timing,
`--from-electron` (Linux, release build) to move from the Electron app, and `--shell-arg
--no-sandbox` when running Electron as root. On Linux put `xvfb-run -a` in front.

| Check | What it proves |
| --- | --- |
| `launch` | It starts, opens a window, a menu-bar item and the menus, and exits zero from `--smoke` |
| `bridge` | `window.desktop` passes the console's own check, every verb answers, bad requests are refused in a sentence |
| `recording` | Nothing records on a machine that is not connected |
| `isolation` | Frames and other sites get no bridge, no page can run a framework command, no redirect or link moves the window, no page gets the microphone |
| `press` | On a Mac, a page that asks for the screen from a real press is refused, and the app stays open |
| `address` | A console address that is not https or loopback is refused |
| `restart` | A queued meeting and the page's own storage survive a quit, and the queue and IndexedDB survive a kill |
| `connect` | A machine connects to a stand-in gateway, sends the meeting it had queued, in order and signed, keeps its credential to itself, and does not mistake a hotel's Wi-Fi page for the gateway |
| `offline` | The copied console opens with no network, and a first launch without one says so |
| `offlineMeeting` | With `--sound`: records while the gateway takes no audio. The page hears that audio waits, the ending waits for the words, and both arrive in order. `linux-desk.sh` gives a Linux machine the tone, the screen and the keyring this needs |
| `messages` | With `--messages`, on a signed app on a cloud Mac: as installed and connected to a stand-in gateway, Messages stays off with its setting on, no line to the gateway opens for it, and it opens nothing in the Messages folder, by what `eslogger` saw. With `--reads`, on Context Preview, the same look has to see it there when it runs as installed |
| `upgrade` | On Linux, an installed copy takes over the Electron app's unsent meeting and the page's localStorage. On a Mac both apps must be signed, so the signing workflow's `move-from-old.sh` asks instead |

`--only none --runs 5` times it and checks nothing. To compare two apps, add
`--beside other.app`: they take turns, because a cloud Mac's speed drifts by more
than the two differ. To check a signed build before
anybody installs it, run the "Desktop verify" workflow by hand with the run id of the
"Deploy Desktop" run that made it.

On a Mac runner, `home` also says which folder the app keeps its files in.

It then times launch to the page's first report, and adds up memory. WebKit's
helper processes belong to launchd and not to the app, so on a Mac every helper
that appeared after launch is counted; the process tree alone would flatter
Tauri.

It has no `package.json` of its own on purpose: a new workspace package changes
the lockfile, and a lockfile change redeploys every production component.

## What a shell must offer

`--smoke`, `--smoke-load`, `--fake-signals`, `--user-data-dir=<dir>` and
`CONTEXT_DESKTOP_UI_URL`, as `apps/desktop/src/main/launchFlags.ts` describes
them, and the `[smoke] {…}` line of `smokeReport.ts`.

## What this cannot prove

It runs with fake detection signals on a machine nobody has granted anything.
Real microphone and system audio, Full Disk Access, notarisation on somebody
else's Mac, an update from the installed app, and sleep and wake need a person
and a Mac.
