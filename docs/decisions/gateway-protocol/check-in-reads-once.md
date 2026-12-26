# Gateway protocol: a bot's check-in looks each thing up once

**Decided 2026-12-24** (SUPA-322), behind the flag `mcp.orient-check-once`,
on for staff first. The inbox step of a check-in (`ws.bots.check`) was the largest
part of orient: p50 361 ms in production, where light calls to the same object
took 36 to 50 ms. The rest is the call's own work, and one check read 29,000
rows. It looked up the same note once per ask in it, and read the whole org
chart once per part of the answer.

### The rule

With the flag on, `serveBotCheck.js` runs the check-in inside `readingOnce`
(`apps/mcp/src/workspaceStore/readOnce.js`). In there, a note's row and the org
chart are read once, and the projects' front matter is asked for together.

- **Nothing is kept.** What was read is dropped when that code returns or
  throws. The next check-in reads everything again, so a moved note, a changed
  position or a narrowed rule counts at once.
- **The code inside never waits.** Nothing else runs on the object meanwhile, so
  no other call can change what was read. A check-in that waits for new mail does
  its waiting first.
- **The code inside does not write what it reads once.** A test fails if a
  check-in writes a note's row, a note's text or the chart.
- **What a reader may see is judged as before**, on every item.

### Where the time goes

Every check-in now says how long it waited for the object and how long it
worked there: `inside:check_waited` and `inside:check_worked` in the MCP step
trace, flag on or off. The trip on the wire is in both. The two come from two
machines' clocks, so a skew moves time between them without changing the sum.
A negative time is not recorded: when the clocks differ by more than the trip
on the wire, only the other number is kept, and it is too large. Judge only
check-ins that have both.

### The project list, flag or no flag (2026-12-25)

A check-in that finds a mail thread about a project asks whether that project is
finished (`asks/finishedWork.js`), which read the whole project list: three
statements a project, then each project's lifecycle sheet, which it never used.
The list now finds its projects in one statement (`projectIndex.js` `HELD`), and
`sheets: false` leaves the sheets out. The answer is the same, so it has no flag;
tests hold it to the rows read one at a time.

### A bot's last 24 hours, flag or no flag (2026-12-25)

Every check-in ends with that bot's own last 24 hours of obligations
(`obligationLog.js` `summary`). To say it, the object read every bot's events of
the day, about 5,100 rows a check-in in production, and looked up the note
behind each of the bot's own events, one at a time. It now reads that bot's rows
by its index and looks each note up once. The counts are the same, so it has no
flag; a test holds it to the answer worked out from every bot's rows. A read
that names who holds each position still takes every row, because a review
waiting on a position counts for its holder.
