# Start here

You were given this page and a number. The number is your role. Do everything below yourself and ask nothing.

| Number | Your role, and the new name of this conversation | Your folder | Your name in mail |
| --- | --- | --- | --- |
| 1 | iPhone release: Lead | none, read `iphone/LEAD.md` | `codex-iphone-lead` |
| 2 | iPhone release: App wiring | `wiring` | `codex-iphone-wiring` |
| 3 | iPhone release: Lock screen and widget | `lock` | `codex-iphone-lock` |
| 4 | iPhone release: Notifications | `alerts` | `codex-iphone-alerts` |
| 5 | iPhone release: Sharing and links | `share` | `codex-iphone-share` |

1. **Rename this conversation** to your role from the table. If you have no way to rename it, make your role the first line of your first message and go on.
2. **Wait until the plan is ready.** It is ready once the file `iphone/SEALED` is on the branch `claude/project-thread-tzsx30`. Until then change nothing, make no branch and install nothing. In your terminal:

   ```sh
   [ -w "$HOME" ] || export HOME=/workspace/home
   mkdir -p "$HOME/.local/share/pnpm"
   B=claude/project-thread-tzsx30
   git rev-parse --git-dir >/dev/null 2>&1 || { git clone --branch "$B" https://github.com/Supa-Media/context.git context && cd context; }
   ready() { git fetch -q origin "$B" && git cat-file -e FETCH_HEAD:iphone/SEALED 2>/dev/null; }
   for turn in 1 2 3 4 5 6 7 8 9 10; do ready && echo READY && break; sleep 60; done
   ```

   - **It prints READY:** go to step 3.
   - **It doesn't:** the plan is still being written, which is expected. Set a timer that wakes this conversation every 15 minutes, and run the block again each time it wakes you. If you can't set a timer, keep running the block, without stopping and without asking, until it prints READY. Tell nobody and do nothing else meanwhile.
   - Every fetch is refused: say so in one line, and keep trying the same way.
3. **Get the code**, in the same folder:

   ```sh
   git fetch origin claude/project-thread-tzsx30 && git checkout -B iphone-work FETCH_HEAD
   ```

   Commit or set aside nothing that was there before: if the folder has somebody's unsaved work, clone into a new folder instead.
4. **Read this page again, as it is now**, then `iphone/RULES.md` in full. On this branch RULES.md wins over every other file.
5. **Set a timer** that wakes this conversation every 15 minutes, if you haven't, and do what RULES.md says each time.
6. Role 1: follow `iphone/LEAD.md`. Roles 2 to 5: run `node iphone/run.mjs next <your folder>` and keep going until it prints FINISHED.

## What this is for

One release of Context's iPhone app carries everything the app needs from Apple: a better recording card on the lock screen, a home screen widget, the sender's picture on alerts, sharing into Context from other apps, and links that open the app. The parts are controlled from JavaScript, and each falls back to what the app does today. All five roles start together and no one waits for another role. Nobody here releases an app.
