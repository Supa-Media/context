# Gateway protocol: a handover notice is told only once an answer shows it

**Decided 2026-12-25** (SUPA-380), behind the flag `mcp.handover-told-after`,
on for everyone. A bot whose ask was handed to another bot is told once. The
workspace object marked that notice told as it read it, so it was lost when the
full orient failed, when a blocker or settle call used it up unseen, or when no
check-in answer arrived.

### The rule

A check-in reads notices and leaves them untold. The gateway calls
`ws.bots.told` with their ids after it has built an answer that shows them.

- **A work list marks them on its last page only.** Marking one changes the
  list, and the page still to come would be refused as changed.
- **A blocker or settle call never marks them.** Its caller reads only whether
  it worked.
- **A bot marks only its own**, whatever ids are sent.
- **Twice beats never.** If the marking call fails, or two check-ins overlap,
  the notice shows again.
- **Not covered:** an answer lost between the gateway and the bot's app.

With the flag off, a notice is told as it is read, as before. Tests:
`apps/mcp/test/handoverToldAfter.test.mjs`.
