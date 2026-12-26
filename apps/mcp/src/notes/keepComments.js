/**
 * A whole-note save keeps the note's comments (SUPA-420, `docs/decisions/comments.md`, "A whole save keeps every
 * comment"). Text only: given the note as stored and the text a save would replace it with, what the save must store so
 * no thread, reply or resolved mark is lost. The format is `packages/shared/src/comments.cjs`.
 *
 * - A thread that comes back with everything it had, more lines or none, is left as the save wrote it.
 * - One that is missing, or came back changed, is put back as stored, and the changed copy goes. A line in it that was
 *   never stored (a reply typed by hand) stays after the stored ones.
 * - Its markers go back round its words only where nothing is guessed: the words appear once in the stored text and
 *   once in the new one. They are read from the marked text, never from the thread's header, which is cut at 200
 *   characters and loses its line breaks.
 */

import comments from "../../../../packages/shared/src/comments.cjs";

const { applyChanges, closeMarker, fencedBlocks, findAnchors, openMarker, parseComments, MARKER_RE } = comments;

/** Whether a text may hold a comments block at all, so a save of a note with none costs one look. */
const MAY_HOLD = /^ {0,3}(?:`{3,}|~{3,})[ \t]*comments/m;
const MACHINE_INFO = new Set(["comments", "mail"]);
const WORD = /[\p{L}\p{N}_]/u;

/** A thread's lines as units, blank ones left out: its header, each event with its continuation lines, any other line. */
function unitsOf(text, from, to, events) {
  const units = [];
  const loose = (start, end) => {
    for (const line of text.slice(start, end).split("\n")) if (line.trim() !== "") units.push({ raw: line.replace(/\r$/, ""), event: null });
  };
  let at = from;
  for (const event of events) {
    loose(at, event.start);
    units.push({ raw: text.slice(event.start, event.end).replace(/\r/g, "").replace(/\n+$/, ""), event });
    at = event.end;
  }
  loose(at, to);
  return units;
}

/** Every comments block of `text`, closed or not, with its threads. Only the last closed one is `shown` by the parser. */
function blocksOf(text) {
  const blocks = fencedBlocks(text).filter((block) => block.info === "comments");
  const last = blocks.findLast((block) => block.closed) ?? null;
  return blocks.map((block) => {
    const own = block.closed ? text.slice(block.start, block.end) : `${text.slice(block.start)}\n${/[`~]{3,}/.exec(text.slice(block.start))[0]}\n`;
    const parsed = parseComments(own);
    const bodyEnd = parsed.block?.bodyEnd ?? 0;
    const threads = parsed.threads.map((thread, index) => {
      const to = parsed.threads[index + 1]?.headerStart ?? bodyEnd;
      return { id: thread.id, raw: own.slice(thread.headerStart, to).replace(/\s+$/, ""), units: unitsOf(own, thread.headerStart, to, thread.events) };
    });
    const lead = parsed.block ? own.slice(parsed.block.bodyStart, parsed.threads[0]?.headerStart ?? bodyEnd).trim() : "";
    return { start: block.start, end: block.end, shown: block === last, lead, threads };
  });
}

/** `blocks`' threads by id: `{ id, copies, units, raw, shown }`. A hand-edited note may hold one id twice. */
function threadsById(blocks) {
  const byId = new Map();
  for (const block of blocks) {
    for (const { id, raw, units } of block.threads) {
      const held = byId.get(id);
      if (!held) byId.set(id, { id, copies: 1, raw, units: [...units], shown: block.shown });
      else Object.assign(held, { copies: held.copies + 1, raw: `${held.raw}\n\n${raw}`, units: [...held.units, ...units], shown: held.shown || block.shown });
    }
  }
  return byId;
}

/** Whether `next` still says everything `stored` said, in its order, where the parser sees it. */
function intact(stored, next) {
  if (!next || next.copies !== stored.copies || (stored.shown && !next.shown)) return false;
  let at = 0;
  for (const unit of next.units) if (at < stored.units.length && unit.raw === stored.units[at].raw) at += 1;
  return at === stored.units.length;
}

/** The events of `next` that are new, not a stored line or a changed copy of one. */
function addedEvents(stored, next) {
  const said = new Set(stored.units.map((unit) => unit.raw));
  const back = new Set(next.units.map((unit) => unit.raw));
  const missing = stored.units.filter((unit) => unit.event && !back.has(unit.raw)).map((unit) => unit.event);
  const copyOf = (event) => (gone) => gone.at === event.at || (gone.kind === event.kind && gone.author === event.author && gone.text !== "" && gone.text === event.text);
  return next.units.filter((unit) => unit.event && !said.has(unit.raw) && !missing.some(copyOf(unit.event)));
}

/** A thread the save gave another id: it holds a comment of `stored`, by the same author at the same moment. */
function renamedCopy(stored, next) {
  const comment = (unit) => unit.event?.kind === "comment";
  return next.units.some((unit) => comment(unit) && stored.units.some((own) => comment(own) && own.event.at === unit.event.at && own.event.author === unit.event.author));
}

/** `text` without its comment markers, and where each remaining character sits in it. */
function visible(text) {
  let plain = "";
  const starts = [];
  let at = 0;
  for (const mark of [...text.matchAll(MARKER_RE), { index: text.length, 0: "" }]) {
    if (mark.index > at) {
      starts.push({ plain: plain.length, file: at });
      plain += text.slice(at, mark.index);
    }
    at = mark.index + mark[0].length;
  }
  const fileAt = (offset) => {
    const run = starts.findLast((each) => each.plain <= offset);
    return run.file + offset - run.plain;
  };
  return { plain, fileAt };
}

/** What finds words in a note's own text: not in its front matter, its comments or its mail, which hold no comment's words. */
function finder(text) {
  const { plain, fileAt } = visible(text);
  const blocks = fencedBlocks(text);
  const front = /^---\r?\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text)?.[0].length ?? 0;
  const own = (from, to) => from >= front && !blocks.some((block) => MACHINE_INFO.has(block.info) && from < block.end && to > block.start);
  // Words in code count as an appearance, but a marker there would be read as code, never as a marker.
  const inCode = (from, to) =>
    blocks.some((block) => from < block.end && to > block.start) || (text.slice(text.lastIndexOf("\n", from - 1) + 1, from).match(/`/g) ?? []).length % 2 === 1;
  /** The one place `words` appear, `{ from, to, before, after }`, or null for none, or more than one. */
  return (words) => {
    let found = null;
    for (let at = plain.indexOf(words); at !== -1; at = plain.indexOf(words, at + 1)) {
      const from = fileAt(at);
      const to = fileAt(at + words.length - 1) + 1;
      if (!own(from, to)) continue;
      if (found) return null;
      found = { from, to, code: inCode(from, to), before: WORD.test(plain[at - 1] ?? ""), after: WORD.test(plain[at + words.length] ?? "") };
    }
    return found;
  };
}

/** Where a thread's words are now, or null rather than a guess. */
function placeOf(words, inStored, inNext) {
  if (words.trim() === "") return null;
  const was = inStored(words);
  const now = was && inNext(words);
  if (!now || now.code) return null;
  // "date" that was a word of its own is not the "date" inside "update".
  return (now.before && !was.before) || (now.after && !was.after) ? null : now;
}

/** `text` with `body` as its one comments block: where its last one was, else at its end. */
function withBlock(text, blocks, body) {
  const runs = [...body.matchAll(/^ {0,3}(`{3,})/gm)].map((run) => run[1].length + 1);
  const fence = "`".repeat(Math.max(3, ...runs));
  const block = `${fence}comments\n${body}\n${fence}\n`;
  if (blocks.length > 0) {
    return applyChanges(text, blocks.map(({ start, end }, index) => ({ from: start, to: end, insert: index === blocks.length - 1 ? block : "" })));
  }
  // A code fence nobody closed runs to the end of the note, and would swallow a block put after it.
  const open = fencedBlocks(text).find((each) => !each.closed);
  const at = open ? open.start : text.length;
  const before = text.slice(0, at);
  const gap = before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  return `${before}${gap}${block}${open ? "\n" : ""}${text.slice(at)}`;
}

/**
 * `next` with every comment `stored` held, or null when the save left them alone. `threads` is how many had to be kept,
 * `unplaced` how many of those had words in the text and no longer have a place there.
 *
 * @returns {{ text: string, threads: number, unplaced: number } | null}
 */
export function keepComments(stored, next) {
  if (!MAY_HOLD.test(stored)) return null;
  const had = threadsById(blocksOf(stored));
  if (had.size === 0) return null;
  const blocks = blocksOf(next);
  const has = threadsById(blocks);
  const wasAt = findAnchors(stored);
  const isAt = findAnchors(next);

  const lost = [...had.values()].filter((thread) => !intact(thread, has.get(thread.id)));
  const loose = [...had.keys()].filter((id) => wasAt.has(id) && !isAt.has(id));
  const kept = new Set([...lost.map((thread) => thread.id), ...loose]);
  if (kept.size === 0) return null;

  const copies = new Map();
  for (const thread of has.values()) {
    if (had.has(thread.id)) continue;
    const original = lost.find((each) => !has.has(each.id) && renamedCopy(each, thread));
    if (original) copies.set(thread.id, { thread, original });
  }

  // The markers first: their places are read in the text as the save wrote it.
  const inStored = finder(stored);
  const inNext = finder(next);
  const places = loose.map((id) => ({ id, place: placeOf(visible(stored.slice(wasAt.get(id).from, wasAt.get(id).to)).plain, inStored, inNext) }));
  const placed = places.filter(({ place }) => place !== null);
  const fences = fencedBlocks(next);
  const stray = new Set([...loose, ...copies.keys()].flatMap((id) => [openMarker(id), closeMarker(id)]));
  const strays = [...next.matchAll(MARKER_RE)].filter((mark) => stray.has(mark[0]) && !fences.some((block) => mark.index >= block.start && mark.index < block.end));
  // Insertions before removals: where both fall on one offset, `applyChanges` then keeps the inserted marker.
  let text = applyChanges(next, [
    ...placed.map(({ id, place }) => ({ from: place.from, to: place.from, insert: openMarker(id) })),
    ...placed.map(({ id, place }) => ({ from: place.to, to: place.to, insert: closeMarker(id) })),
    ...strays.map((mark) => ({ from: mark.index, to: mark.index + mark[0].length, insert: "" })),
  ]);

  if (lost.length > 0) {
    const restored = (thread) => {
      const versions = [has.get(thread.id), ...[...copies.values()].filter((copy) => copy.original === thread).map((copy) => copy.thread)].filter(Boolean);
      return [thread.raw, ...versions.flatMap((version) => addedEvents(thread, version).map((unit) => unit.raw))].join("\n");
    };
    const leads = new Set([...blocksOf(stored), ...blocks].map((block) => block.lead).filter((lead) => lead !== ""));
    const body = [
      ...leads,
      ...[...had.values()].map((thread) => (lost.includes(thread) ? restored(thread) : has.get(thread.id).raw)),
      ...[...has.values()].filter((thread) => !had.has(thread.id) && !copies.has(thread.id)).map((thread) => thread.raw),
    ].join("\n\n");
    text = withBlock(text, blocksOf(text), body);
  }
  return { text, threads: kept.size, unplaced: places.length - placed.length };
}
