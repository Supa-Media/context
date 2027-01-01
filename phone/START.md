# Start here

You were given this page and a number. The number is your role. Do everything below yourself and ask nothing.

| Number | Your role, and the new name of this conversation | Your folder | Your name in mail |
| --- | --- | --- | --- |
| 1 | Phone app: Lead | none, read [LEAD.md](./LEAD.md) | `codex-phone-lead` |
| 2 | Phone app: Phone storage | `storage` | `codex-phone-storage` |
| 3 | Phone app: SDK and server reads | `sdk` | `codex-phone-sdk` |
| 4 | Phone app: Screens | `screens` | `codex-phone-screens` |
| 5 | Phone app: Offline changes | `changes` | `codex-phone-changes` |

1. **Rename this conversation** to your role from the table. If you have no way to rename it, make your role the first line of your first message and go on.
2. **Get the code**, in your terminal:

   ```sh
   [ -w "$HOME" ] || export HOME=/workspace/home
   mkdir -p "$HOME/.local/share/pnpm"
   git fetch origin claude/project-thread-icei9h 2>/dev/null && git checkout -B phone-work FETCH_HEAD || { git clone --branch claude/project-thread-icei9h https://github.com/Supa-Media/context.git context && cd context; }
   ```

   Commit or set aside nothing that was there before: if the folder has somebody's unsaved work, clone into a new folder instead.
3. **Read [RULES.md](./RULES.md) in full.** On this branch it wins over every other file.
4. **Set a timer** that wakes this conversation every 15 minutes, as RULES.md says.
5. Role 1: follow [LEAD.md](./LEAD.md). Roles 2 to 5: run `node phone/run.mjs next <your folder>` and keep going until it prints FINISHED.

## What this is for

The phone app is too slow to use. A tap can take four seconds to show anything, because the app's one thread is busy, and pages wait for the server although the phone already has the notes. This work makes the phone answer from its own copy first, then makes offline changes safe. All five roles start at the same time, and no one waits for another role.
