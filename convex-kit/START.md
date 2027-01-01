# Start here

You were given this page and a number. The number is your role. Do everything below yourself and ask nothing.

| Number | Your role, and the new name of this conversation | Your folder | Your name in mail |
| --- | --- | --- | --- |
| 1 | Convex removal: Lead | none, read `LEAD.md` | `codex-convex-lead` |
| 2 | Convex removal: A, old tree and search | `tree` | `codex-convex-tree` |
| 3 | Convex removal: B, gateway storage modes | `gateway` | `codex-convex-gateway` |
| 4 | Convex removal: C, unused functions | `unused` | `codex-convex-unused` |

1. **Rename this conversation** to your role from the table. If you have no way to rename it, make your role the first line of your first message and go on.
2. **Get the code**, in your terminal:

   ```sh
   [ -w "$HOME" ] || export HOME=/workspace/home
   mkdir -p "$HOME/.local/share/pnpm"
   git fetch origin claude/project-thread-j269fu 2>/dev/null && git checkout -B convex-work FETCH_HEAD || { git clone --branch claude/project-thread-j269fu https://github.com/Supa-Media/context.git context && cd context; }
   ```

   If the folder has somebody's unsaved work, clone into a new folder instead.
3. **Wait until the plan is sealed.** You may have been started before it was finished. That is expected.
   - Set a timer that wakes this conversation every 15 minutes, and join project mail (step 4).
   - Run `sh convex-kit/wait.sh`. It looks for the finished plan for up to 8 minutes and prints `SEALED` or `NOT YET`.
   - On `NOT YET`, run it again, and keep running it. If you can't stay running, stop and let your timer bring you back to this step. Until it prints `SEALED`, change no file, make no branch and don't guess what the work is.
4. **Project mail** is the note `projects/independent-context-apps/convex-removal/mail.md` in the Context workspace `@supa`. Join once: `write` with `action: "mail"`, that path, `context: "@supa"`, `args: { join: "<your name in mail>" }`. Read it with `fetch`, that path and `args: { mail: true }`. If Context can't be reached, go on without it.
5. When it prints `SEALED`, **read `convex-kit/RULES.md` in full.** On this branch it wins over every other file.
6. Role 1: follow `convex-kit/LEAD.md`. Roles 2 to 4: run `node convex-kit/run.mjs next <your folder>` and keep going until it prints FINISHED.

## What this is for

Context is leaving Convex, except for sign-in, so that anybody can host it themselves. These pieces delete old code that nothing needs any more. Roles 2, 3 and 4 work at the same time. `RULES.md` names the few files two of them may both touch. Role 3's steps open a little later than the others: until then `next` says so, and project mail says when.
