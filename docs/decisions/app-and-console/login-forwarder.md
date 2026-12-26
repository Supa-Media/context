# A run uses a login its computer never holds

Decided by the owner, 2026-12-25 (SUPA-316): the environment keeps its owner's logins, and they are used on the
computer that owner connects. This is the computer's half. Context's half, which decides who may use which login, adds
it and checks again on every request, is a change of its own.

- **The run gets a made-up login.** `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` or `CODEX_API_KEY` holds the words
  `context-adds-this`. The computer's own keys for that tool are taken out of what the run starts with, so it never
  spends them instead (`src/logins.rs`).
- **Its requests go through a forwarder of its own**, on `127.0.0.1` only, at a random port, with a password made for
  the run. Requests for the websites the assignment names are opened there, signed with the machine's key and sent to
  Context, which adds the login. Every other website passes through unopened (`src/forwarder.rs`),
  except under a server's network rule (server-boxes.md).
- **The certificate authority that opens them is made for the run.** Its key stays in the forwarder's memory, it is
  limited to the run's websites, and it ends a day after the run does. The run trusts it through a file that also holds
  the computer's own certificates, because `SSL_CERT_FILE` and its like replace the usual ones.
- **The forwarder is not in the run's hands.** The part that starts runs asks for one by the run's id and gets back a
  port, a password and a certificate. The websites, the address of Context and the end time come from the assignment.
- **It closes when the run does**, however that happens: finished, failed, cancelled, out of time. Open answers are cut.
- **Nothing that passes is logged**, not an address nor an error's words.
- **The machine's grant goes to its own Context only.** An assignment naming another address opens nothing.
- **It never reaches this computer's own ports** for the run, because it may run as another account.
- **A refused request is not sent again.** The answer carries `x-should-retry: false`, which Claude Code follows: after
  `unreachable`, the website may already have had the first one.
- **Codex on a ChatGPT sign-in gets a home of its own for the run** (`CODEX_HOME`), with a made-up sign-in that never asks
  to be renewed, and without the apps and plugins of the person's account. The computer's own `~/.codex` is neither read nor
  changed, and the home goes with the run.
- **Only Codex's sessions outlast such a run** (`src/logins/sessions.rs`), so a later part goes on where the last one stopped.
  Each piece of work has a folder of its own in the runner's folder, found again by the session it resumes, so one bot or
  helper is never given another's. The made-up sign-in and settings go with the run. A folder nobody resumed for 30 days is
  deleted when the next is made, and all of them go when the computer is unpaired. They are in the person's account and the
  pairing isn't, so the worker deletes them when Context says goodbye for good, and `guard` has them deleted, in the person's
  account, when the keeper finds the pairing gone and when the service is removed with `forget`.
- **The person's own Claude Code and Codex settings are left out of such a run.** An `env` in `~/.claude/settings.json`
  wins over what a run starts with, and Codex's `config.toml` can name another address, so either could send the run
  round the forwarder. The folder's `.claude` settings are still read, as in every run, but can't change Claude's
  address or skip the proxy. A folder that names a proxy of its own could, so such a run is not started, and its error
  says why.
- **Where the run brings GitHub, the computer's own is left out.** The person's git settings and tokens are not read,
  since they could send a push over ssh on their key or answer with their password. That goes for settings given in the
  environment too. The two usual ways to write GitHub's address for ssh are sent to https instead, and git may use
  nothing but https and folders on the computer: ssh addresses come in more spellings than a list can hold. So such a
  run can't reach any other server over ssh with git either. On a person's own computer this stops accidents, not a bot
  that sets its own variables or starts ssh itself: there it runs as that person. With their settings left
  out git would know no name to commit under, so the runner gives one, `Context bot` at an address that goes nowhere,
  and takes their `GIT_AUTHOR_*` and `GIT_COMMITTER_*` out (2026-12-26). Context still tells the bot which name to use,
  and `git -c` or `--author` puts it in place of the runner's. `gh` checks certificates with a Mac's own list alone, we believe (not
  tried), so there the bot is told to call the API with curl.
- **git never keeps the forwarder's password.** After a proxy takes a password, git hands it to its credential helpers,
  which store it in a file or the Mac's Keychain. The run's environment clears the helpers for the forwarder's address
  alone, so the ones for GitHub and the rest still work. This needs git 2.31 or newer.
- **On a server no private address is reached** (`Spec.server`), so a box can't open another box or the provider's own
  machines. On a personal computer the owner's own network stays reachable, as it is without a forwarder.
- **Only the owner's own run may have logins**, and the runner refuses any other itself.

What it does not do: on a personal computer a run is not in a box, so the password limits which programs can use the
forwarder but is not a wall against the owner's other programs.

## The keeper opens it

Only the keeper has the machine's key (computers.md, "The computer's key is not in the person's account"), so without the
system service the runner does not say `loginForwarder` and refuses an assignment with logins.

- **The worker names a run and nothing else.** The keeper reads each assignment as it comes in on its own socket and keeps
  what a forwarder needs (`src/keeper/runs.rs`). A run it did not see assigned with logins gets a refusal.
- **One forwarder a run, once.** The keeper itself closes it when the result passes, when Context stops the run and at
  the time limit, and when the worker lets go or is gone. After that the same run opens none.
- **Whether the computer is a server is root's to say**: `service install --system --server` writes it in the service
  file, where neither a run nor the worker can change it. Installing again without the word keeps it; only
  `service uninstall --system` takes it away.

Reversing any of this fails a test in `src/forwarder/tests.rs`, `src/logins/tests.rs` or `src/keeper/runs/tests.rs`; each names the threat it
stands for. `src/forwarder/tests/real.rs` tries the real Claude Code, Codex, curl, git and `gh` against a stand-in
Context.
