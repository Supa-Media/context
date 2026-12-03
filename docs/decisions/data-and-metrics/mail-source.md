# The agent mail source

*Planned in `projects/mail-threading/about.md` (draft 3, signed off 2026-12-02), as the launch pull request's
"four metric notes in `data/metrics/`, read from sheets under `data/mail/` that the workspace object's mail events
fill".*

- **A built-in source of a workspace's own agent mail.** A source folder whose `about.md` says `source: mail`
  (`apps/mcp/src/data/sync/runMail.js`). Any owner of the workspace arms it with Sync now; it reads only that
  workspace's object, every hour.
- **Owners only, checked every run,** as the usage source is: both sheets must be `private` by the member and the
  guest rendering and under no sealed folder, or the run stops before any mail is read.
- **No words reach a sheet.** `threads.csv` has one row per thread: an opaque id (a hash of its note and opener),
  when it opened, ask or note, whether it has a topic, replies, messages, its state, when an ask was first answered
  (`answeredAt` in `texShared/mailThreads.cjs`) and, while it waits, the minutes waited. `senders.csv` has one row
  per bot per day from the refusal ledger (`workspaceStore/mailRefusals.js`): filed, refused, would refuse, fixed
  on the first retry, refused again. No topic, line, path or person's name is written; a sender is a bot's card name,
  which the roster already shows to every member.
- **What the first run can and can't fill.** Threads are read from every note in a mail folder as it is now, so
  their history comes back as far as the notes keep it; a quiet thread reads closed by the object's own clock. The
  ledger keeps 35 days, but a run writes only today's row per sender, so sender rows start the day the source is
  armed and the day's last hour is counted on the next day's first run only if it changed.
- **The four metrics** in `data/metrics/`: reply rate (`sum(replies) / sum(messages)`), ask answer time (median of
  `answered - opened` for asks), open ask wait (median of `waited` for waiting threads) and first-retry fix
  (`sum(fixed) / (sum(fixed) + sum(again))`).
