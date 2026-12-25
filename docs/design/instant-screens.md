# Screens that feel instant

**Draw what you already have, answer the press before the server does, and ask the server once.** Everything below is one of those three.

Asked for by Seyi, December 25, 2026: "a guide for how to load data fast and how to make UI feel instant both on mobile and desktop". It covers speed; how a wait looks is in the UI guide, [section 7](./ui-guide/7-patterns-and-states.md), and what a press owes a person is in [section 11](./ui-guide/11-behaviour.md).

## Times to aim for

```csv
What a person does,Shown within,Where the number comes from
Press anything,0.1 s,"UI guide, section 11"
Send a message,"0.1 s on screen, marked as sending until the server has it","Proposed, December 25, 2026"
Open something in Agent Mail,0.2 s,"Agent Mail's own limit, held by agentMail/speed.test.ts"
Open a page they opened before,0.3 s,"Proposed, December 25, 2026"
See a loading mark,"Not before 1 s, and never over content","UI guide, section 7"
```

How far off we are, from people using the live app in the 24 hours to 2:32 AM ET, December 25, 2026 (Actions, App load times). It includes a night when the server was overloaded.

```csv
What,Typical,Slowest 5%,Times counted
Reply in Agent Mail,15.7 s,32.3 s,69
First load of a note or folder,5.3 s,24.3 s,17
Open another note or folder,0.5 s,7.1 s,69
Read the notes in a folder,3.1 s,9.3 s,6682
Read one note,1.9 s,7.9 s,3585
```

A call's time runs until the server answers, which isn't always when the screen changes. Taps, flicker and pages inside the iPhone and Android apps aren't in these numbers.

## The rules

### 1. Draw what you hold, then ask again behind it

Keep what a page read outside the page, so it is there when the person comes back. Empty the screen only when what is on it belongs to someone or somewhere else.

```tsx
// Wrong: every visit starts blank, and the page flickers as it fills.
useEffect(() => {
  setNote(null);
  read(path).then(setNote);
}, [path]);

// Right: the last copy at once, the new one in its place.
const note = useSyncExternalStore(notes.subscribe, () => notes.held(path));
useEffect(() => void notes.refresh(path), [path]);
```

**Hold it by person, workspace and path, never by "the last one".** A held copy must not outlive a sign-out, a switch of account or workspace, or losing access. Saving anything new on the device is a privacy decision, not a speed fix: ask first. A saved copy is read-only until the current version arrives, and says it is a copy when it can't refresh (offline, or the read failed).

In our code: `folderPage/pageCache.ts` keeps a folder's page; `apps/mobile/features/offline/savedMail.ts` keeps an open mail page in memory, and the Inbox, Team and Asks lists in the tab's `sessionStorage` too.

The same goes for something not known yet, such as a feature flag or code still loading. Keep the page that was there, not an empty one:

```tsx
// Wrong: Mail goes blank until the flag answers.
if (agentMail === undefined) return <View />;
```

And going from one page to another and back should find the first as it was left. If a layout takes a page down and builds it again, everything on it starts over.

`pnpm check` calls these `blank` (emptied by an effect) and `empty` (nothing drawn while waiting). It can't see a page being rebuilt.

### 2. Act on the press; let the server catch up

Change the screen first, then save. If the save fails, the words stay, the screen says so beside them, and there is a Try again. Never say sent or saved until it is.

```tsx
// Wrong: nothing happens until the server answers.
const send = async () => {
  await api.send(words);
  setWords("");
};

// Right: it is in the thread on the press, marked as sending.
const send = () => {
  outbox.add({ id, words });
  setWords("");
};
```

What can't be taken back (delete for good, publish, pay) still asks first and waits for the real answer.

In our code: `offline/mailOutbox.ts` holds messages that are waiting. The check can't see this one, so a reviewer has to.

### 3. Ask once

One call for the whole list beats one call each. Where there is no such call, add one; until then ask for a few at a time. Sending them all at once only moves the wait: into the phone's connection, which they share (measured December 21), and into a busy server (December 24). Folder pages do that today, and in 24 hours the app gave up on 1,651 of those reads.

```ts
// Wrong: ten notes at 0.3 s each is 3 seconds.
for (const path of paths) notes.push(await read(path));

// Right: one trip.
const notes = await readMany(paths);

// Until there is one: a few at a time. The check lets this shape through.
for (const part of chunks) notes.push(...(await Promise.all(part.map(read))));
```

If two parts of a page want the same thing, they share one request: keep the promise under its key, and hand it to whoever asks next. Going from a note to mail sent six folder reads, three of them identical.

```ts
// Right: the second caller gets the first one's answer.
const going = reading.get(key);
if (going) return going;
```

Reuse the sign-in pass a read carries too. A cold load asks for five or six, and a person may have 100 an hour.

When two reads don't need each other, start both.

```js
// Wrong: apps/mcp/src/plugins/inventory.js waits for each file in turn.
const manifest = await readText(store, `${folder}/manifest.json`);
const bundle = await readText(store, `${folder}/main.js`);

// Right:
const [manifest, bundle] = await Promise.all([
  readText(store, `${folder}/manifest.json`),
  readText(store, `${folder}/main.js`),
]);
```

This matters most in the gateway. A mail reply made 22 calls to the workspace, about 19 of them one after another, and read the same note twice.

`pnpm check` calls these `serial` (a loop) and `waterfall` (two reads in a row). It can't see the same request sent twice.

### 4. Ask before the press

By the time someone presses, the answer can already be here. Read ahead what the first screen leads to, a few at a time, and anything else once a pointer rests on it. Reading ahead marks nothing as read, and stops while the page is hidden.

In our code: `agentMail/data/ahead.ts`.

### 5. Redraw only what changed

A press that redraws a whole list feels heavy however fast the data is, most of all on a phone.

- A row in a list is a `memo`, given functions that stay the same (`agentMail/data/useSteady.ts`).
- Draw the rows a screen can show, then the rest (`agentMail/data/useRows.ts`). Past about 50, use a `FlatList`.
- Keep what is being typed in the box that shows it, not at the top of the page.
- Give a context a value from `useMemo`. The check calls a new object there `provider`.
- Build a date formatter once, at the top of the file. Building one per row was a quarter of the time a press took in Agent Mail. The check calls it `formatter`.

```tsx
// Wrong: everything that reads this draws again, every time.
<RowContext.Provider value={{ extras, edit }}>

// Right:
const value = useMemo(() => ({ extras, edit }), [extras, edit]);
<RowContext.Provider value={value}>
```

### 6. Load the first screen, not the whole app

The web app's first download is 2,048,973 bytes compressed (December 25, 2026, main), against a goal of 700,000. All of it has to arrive and run before the first press works. Anything the first screen doesn't show loads later, with `lazyView` (`features/app/lazyView.tsx`) or `import()`.

`pnpm check` counts the code that loads at launch. It fails when that passes its limit, or when a library starts loading there that didn't before.

### 7. Keep the page still

Leave space for what is on its way, and let parts that load together arrive together. A page that jumps feels slower than one that waits.

## Phone and desktop

The rules are the same. What differs is what hurts most.

```csv
Where,What hurts most,So
Phone,"A slower processor and a slower connection","Redraw less (5), load less (6), fewer trips (3). There is no pointer to rest, so read ahead when a list appears (4)"
Desktop,"Many panels open at once, each asking for its own data","One read shared by the panels (1, 3), and nothing asked for by a tab nobody is looking at"
```

## What `pnpm check` does

`scripts/check-app-speed.mjs` reads the code and fails on a new `serial`, `waterfall`, `blank`, `empty`, `provider` or `formatter`, or on too much code at launch. What was there on December 25, 2026 is listed in `scripts/app-speed-limits.json`. A limit doesn't drop by itself: until you run this after fixing one, a new one can take its place. It never raises a limit.

```sh
node scripts/check-app-speed.mjs --update
```

Some loops must go in order. Say why at the end of the loop's own line, or in a comment right above it, which may take more than one line. A reason covers that loop only:

```ts
// speed: in order, a later message must not arrive before an earlier one
for (const message of waiting) await send(message);
```

The launch limit is a number in that file, set 5% above what was measured. Raising it is an edit a reviewer sees, with the reason in the pull request.

**It can't tell you a screen is fast.** It reads code and times nothing. It doesn't see a send that waits for the server, a list that draws every row, the same request sent twice, a page rebuilt on every switch, or two slow reads with other lines between them. It skips a counted `for`, a `while`, and everything in `packages/` and `apps/convex`, so a reviewer has to look there.

## Before you say it is faster

Time the same thing before and after, on a phone size and a desktop size, and give the typical time and the slowest 5%.

- **Real use:** Actions, App load times. How it works: [app timings](../decisions/observability/app-timings.md).
- **The first download:** `scripts/web-first-load-budget.mjs`, on main.
- **A press, in a test:** copy `apps/mobile/__tests__/agentMail/speed.test.ts`. Its clock is made up, so it fails when a press waits for a read, and never because the machine is busy.
- **Say what you didn't time.** An emulated phone isn't a phone.
