# Agent Mail shows a press within 0.2 seconds, 95 times in 100

(SUPA-292, 2026-12-23; Seyi: "clicking through the app is not as fast as I'd like things to
be"). A read of the mail can take longer than that on the server alone, so no
press may wait for one where the page could have asked before:

- what was read stays in memory for the visit, and is drawn at once while the
  current answer is fetched behind it. "Updating" shows only after a second;
- when the first lists are in, the page reads Team, New message's names and what
  the top asks and chats open on: eight chats in one read, five threads of each, two at a time
  (`packages/mail/screens/app/data/ahead.ts`), and any other row once a pointer rests on it.
  None of this marks anything read, and it uses the token the page already has;
- closing Agent Mail keeps all of it, messages too, **in memory only**
  (`savedMail.ts`, `hold`). It never reaches `sessionStorage`. A sign-out or
  leaving the workspace ends it, and a page closed after that puts nothing back;
- the first load asks before the app has started. At Agent Mail's address the router adds a small script to the shell
  (`infra/router/src/mailAhead.ts`, `apps/mobile/public/mail-ahead.js`) that signs in as the note reader does, gets the
  access token and asks for the inbox and Asks; the app takes the answers in place of asking
  (`packages/mail/screens/page/mailAhead.ts`), for the same session and workspace only, once, and for 20 seconds. The app goes on as the
  same console, so the token is not minted twice. The workspace's id comes from the app's copy on the device where there
  is one, and the shell opens the connections to both hosts. These lists are older than the page, so they are asked for again
  when the live channel comes up, and a first visit marks read only what came before they were asked for;
- after a dropped connection each page asks for its lists at its own moment within two seconds. A deploy drops them
  all at once, and pages reading together made the slowest reads of 2026-12-22;
- **what is sent is on screen at once.** Replies and new threads all go through the device's waiting mail
  (`offline/mailOutbox.ts`), online too: drawn as they are sent, "Sending" until the server has them, "Didn't send" with
  Try again if it refuses. An ask answered or closed from its row leaves at once, and comes back with its box open, the
  words in it, if it would not. A full device keeps the message in memory for as long as the tab is open and
  sends it the same way (`offline/mailStore.ts`): until 2026-12-24 it sent it the old way, with the words left in the
  box until the server answered. A send, a close or any other act is waited for up to 60 seconds, not a read's eight,
  since an act given up on still happens: that day replies were saved in 12 to 31 seconds and the page said "That didn't
  send". What is lost is looked for after 60 seconds (`SETTLE_MS`), never sooner than it is waited for, or a slow one
  would be sent twice. That holds after a server failure too, since the save it gave up on may still land. A message
  only the tab holds says "Keep this tab open until it goes", and a send with no answer that nothing kept says it can't
  tell if it went, never that it didn't;
- what the top eight chats open on is asked for by the early start as soon as the list names them, and by the page as its
  list lands, in one read and not in line behind anything: a press often comes within half a second of the list. Asks'
  threads are asked for as Asks lands. Timing this needs a browser that speaks HTTP/2, as people's do: the headless shell
  spoke HTTP/1.1 to a preview, six requests at a time, and a read waited 0.4 to 0.9 seconds for its turn;
- a read not answered in three seconds is asked once more beside the first, and the first answer wins: one stalled
  request held the page until it timed out at eight. An access token asked for early is given up on after four;
- a read refused with 403 or 404 takes away the words that were held.

The gateway times each read (`mail_notes`): the time of each part, and one fixed word for the part of the page it was
for (`surfaceOf`: `inbox`, `team`, `asks`, `chat`, `thread`, `page`, `closed`, `search`, and `names`, `ahead` and
`act`), never a word of the request. Actions → Mail read timings prints production's for any hour of the last week, in
numbers only.

`infra/router/src/mailAhead.test.ts` and `agentMail/mailAhead.test.ts` cover the early start.

A search draws what the page already holds, matched as the server matches, until the server's answer takes its place
(`packages/mail/screens/app/data/foundHeld.ts`); "Nothing holds" waits for the server. Only the first load waits for the server by its
nature, and it has a budget of its own on a preview, 3 seconds in a browser with nothing kept. Tests:
`agentMail/speed.test.ts` fails when a surface waits on a read it should not,
`agentMail/ahead.test.ts` covers the limits and the forgetting, and
`packages/sandbox/src/mail-speed.mjs` times the real app on a preview.

**A send asks for one position and the bots' folders (2026-12-23).** The first live morning, every new thread and reply
took about 12 seconds (33 of 33 over one second, the slowest 36), and closing one took 1.4. To say who holds the position
written to, the gateway read the whole org chart as the sender sees it: each position's note and each area's, a call at a
time to a busy workspace object, then listed every note in the workspace to find one bot's card. The object now answers
for that one position (`ws.bots.position` `seat`), naming it only to a reader who may open its note, and only the folders
bot cards live in are listed. Anything but a clear answer still reads the whole chart, which says why.
`apps/mcp/test/mailSendCost.test.mjs` fails when a send's calls grow with the organization. Test copies had missed it:
three positions make it look quick. Actions → Mail read timings has a row for each kind of act.

**An act is timed step by step (2026-12-25).** After the change above, the slowest twentieth of replies still took 12
seconds, and the log held one total for each. The `mail_act` line now carries the time of each step (`ACT_PARTS` in
`scripts/mail-read-timings.mjs`), numbers under fixed names, and Mail read timings prints a row for each under the act.

**What does not depend on an answer is asked beside it (2026-12-25).** A busy object answers one call at a time, so every
call a send makes in line waits its turn again. That day a reply took 15.7 seconds at the median over 20 hours, asking 22
questions, 18 of them one after another, and read its note twice. The page's route now asks who the connection is, the
seat and the bots' cards beside the note (`askAhead`, `onceFor`), hands the note it read to the send (`readAhead.js`; the
save still names the version read), stages both of a person's marks at once and does not look up a row it holds.
`test/mailSendCost.test.mjs` counts the turns, and fails when a reply or a close waits more than ten.

**The rail's dot reads the new list (2026-12-23).** The Mail button on the right rail went on asking for the older page's
whole list every two minutes in every open console, hidden tabs too: about two seconds an answer and a quarter second of
the workspace object's time, which every other read waited behind. For a person with the new page it now asks for the
Inbox's first page and counts its `unread_count`, so the dot and the page cannot disagree
(`packages/mail/screens/page/unreadMail.ts`, `useNewMail.ts`). It asks only while the page is closed and the tab is in front, and what it knew
is forgotten whenever the page opens or closes. An unread thread in a chat past the first page does not light it. Until
the person's flag is known neither list is asked for and the mail slot stays empty: the older page used to mount for a
moment on every direct open and send its slow read. `agentMail/newMail.test.ts` and `agentMail/slot.test.ts` hold these.

**One person is judged once, never once a row (2026-12-23).** The sweep that wakes a person's assistant for a new ask
reads that person's whole ask list, and asked for every row whether they may open its note by working out their
membership, their grants and the workspace's rules again. In production one sweep held the workspace object for 32
seconds: every read waited behind it, and 52 of 193 mail reads in ten minutes failed. A list judged for someone who is not
the caller now makes one `handleReader` (`workspaceStore/commentReach.js`) and asks that for each note; `handleSees` is for
a single note. `test/personAskWake.test.mjs` fails when a sweep's work on the rules grows with the asks.

**A read goes to the workspace object beside the store's open (2026-12-23).** Both are calls to one object that answers
one thing at a time, so a read stood in its line twice: 181 ms at the median and 909 at the 95th percentile for the open
alone. `mail/rowsAhead.js` asks as soon as the session is known, for a member only, and the answer is used only where the
opened store would have asked the same question for the same reader; every check of it by the store's own rules stays.
Mail read timings counted from after the open until that day, and now counts the whole wait, so its numbers from before
read about 0.2 seconds short. `test/mailRowsReach.test.mjs` holds the reuse and what never goes out ahead.

**A page nobody can see reads nothing (2026-12-23).** Every open Agent Mail page asked for its lists again for each
message that arrived, a tab behind another included, and each read takes the workspace object's time from the people who
are looking. A hidden page now keeps its socket and the count on Asks, notes that something came, and reads what is on
screen once when it is in front again (`MailStore.away`, called by `useMailStore.ts`). What it held is drawn meanwhile.
`agentMail/away.test.ts` holds it.

**A press draws only what it changes (2026-12-23).** With every read already held, Asks, an ask and the Inbox list still
took about 0.3 seconds on a preview: each press drew every row of both lists again, and each row built a new date
formatter for its time, a quarter of that work. A row is now a `memo` that is given steady functions
(`data/useSteady.ts`), one `acts` until something in it changes, and one map of people until somebody in it does; row
times are put together without `Intl`. A list draws its first 20 rows with the press and the rest straight after
(`data/useRows.ts`), and rows past those narrow just after a thread opens beside them. What a memoized row reads from
outside its props has to reach it: bot cards through `useBotCards`, account names through `peopleKnown`.
`agentMail/draws.test.ts` counts the rows each press draws.
