# Gateway protocol: what a bot's check-in costs

## Reading each thing once was removed (2026-12-26)

From 2026-12-24 (SUPA-322) `mcp.orient-check-once` ran a check-in so that a note's row and the org chart were read
once. The flag was never on for everyone and its trial did not run; orient met its target without it, so the flag and
its code were removed rather than launched (SUPA-483, `projects/flags-due-dec-31`). Pull requests #1623 and #1702 hold
the removed design. The sections below were never behind that flag and still hold.

### Where the time goes

Every check-in now says how long it waited for the object and how long it
worked there: `inside:check_waited` and `inside:check_worked` in the MCP step
trace. The trip on the wire is in both. The two come from two
machines' clocks, so a skew moves time between them without changing the sum.
A negative time is not recorded: when the clocks differ by more than the trip
on the wire, only the other number is kept, and it is too large. Judge only
check-ins that have both.

### The project list (2026-12-25)

A check-in that finds a mail thread about a project asks whether that project is
finished (`asks/finishedWork.js`), which read the whole project list: three
statements a project, then each project's lifecycle sheet, which it never used.
The list now finds its projects in one statement (`projectIndex.js` `HELD`), and
`sheets: false` leaves the sheets out. The answer is the same;
tests hold it to the rows read one at a time.

### A bot's last 24 hours (2026-12-25)

Every check-in ends with that bot's own last 24 hours of obligations
(`obligationLog.js` `summary`). To say it, the object read every bot's events of
the day, about 5,100 rows a check-in in production, and looked up the note
behind each of the bot's own events, one at a time. It now reads that bot's rows
by its index and looks each note up once. The counts are the same; a test holds it to the answer worked out from every bot's rows. A read
that names who holds each position still takes every row, because a review
waiting on a position counts for its holder.
