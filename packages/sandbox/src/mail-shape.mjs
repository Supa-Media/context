/**
 * Made-up mail in the shape of a real, busy workspace's (SUPA-292), for looking at Agent Mail in the whole signed-in
 * app rather than on tidy fixtures: about 1,200 mail notes and 33,000 messages, notes a dozen names wrote in, bots
 * writing to bots, hundreds of closed threads in one chat, old mail with no subject, long names, apps and one-off
 * helpers that signed lines, and writers who left. Pure: notes in, nothing written (`mail-shape-seed.mjs` saves them).
 *
 * Only the shape and the counts were taken from a real workspace. Every name, subject and word is invented here: this
 * repository is public, and no real mail ever goes into it. The same `seed` and `now` give the same notes.
 */
import { crc32, deflateSync } from "node:zlib";
import comments from "../../shared/src/comments.cjs";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Threads quiet this long are closed (`mailThreads.cjs` `AUTO_CLOSE_MS`). */
const QUIET = DAY;
/** Before this many days ago, mail had no subjects. */
const SUBJECTS_SINCE = 12;
const SPAN = 28;

/** Bots with a card, the position each holds, and who that position reports to. `pos-1` is the reader. */
export const BOTS = [
  ["marlowe", "Marlowe", "pos-2", "Chief gardener", "pos-1"],
  ["quill", "Quill", "pos-3", "Operations lead", "pos-1"],
  ["ledger", "Ledger", "pos-4", "Bookkeeping lead", "pos-1"],
  ["pip", "Pip", "pos-5", "Reader's assistant", "pos-1"],
  ["juniper", "Juniper", "pos-6", "Head of plans", "pos-1"],
  ["moss-checker", "Moss Checker", "pos-7", "Greenhouse lead", "pos-2"],
  ["wheelbarrow", "Wheelbarrow", "pos-8", "Grounds engineer", "pos-2"],
  ["seed-counter", "Seed Counter", "pos-9", "Seed quality engineer", "pos-2"],
  ["trellis", "Trellis", "pos-10", "Structures builder", "pos-2"],
  ["harriet-bloom", "Harriet Bloom", "pos-11", "Catalogue lead", "pos-14"],
  ["fern", "Fern", "pos-12", "Illustrator", "pos-11"],
  ["compost", "Compost", "pos-13", "Project finisher", "pos-2"],
  ["otto", "Otto · Main assistant", "pos-15", "Market assistant", "pos-14"],
  ["sundial", "Sundial", null, null, null],
  ["thistle", "Thistle", null, null, null],
  ["old-barrow", "Old Barrow", null, null, null],
].map(([id, name, pos, title, parent]) => ({ id, name, pos, title, parent }));
const EMPTY_SEATS = [
  { pos: "pos-16", title: "Weather records", parent: "pos-3" },
  { pos: "pos-17", title: "Volunteer coordination", parent: "pos-3" },
];
/** The reader's newest report: a card and a seat, and no mail with anybody yet. */
export const NEWCOMER = { id: "nettle", name: "Nettle", pos: "pos-18", title: "Night watch", parent: "pos-1" };
/** The report with `WAITING_IN_ONE` threads from the bot to the reader, of which one was sent as an ask (only that one waits on them). */
export const MANY_WAITING = "pos-5";
export const WAITING_IN_ONE = 8;
/** The report with old asks of the reader: one from before subjects, which ended by itself, and two that still wait. */
export const WAITS_BY_AGE = "pos-4";
/** Names that signed lines and are nobody: other apps, and helpers a bot started for one job. */
export const APPS = ["claude", "chatgpt", "driftwood", "red-shed-runner", "nursery-via-wheelba-7c1e", "codex-plot-227", "greenhouse-pass-691", "sorting-via-moss-ch-42b7"];
/** Writers who have left each note they were in. */
export const LEAVERS = ["bramble", "tin-kettle"];
/** The one group note every kind of name wrote in, with `CLOSED_IN_CROWD` closed threads and nothing open. */
export const CROWD_PATH = "inbox/mail/groups/spring-planting-round-everyone-in-one-place.md";
export const CLOSED_IN_CROWD = 208;

const SUBJECTS = [
  "Move the tomato beds pinned to plot a774 (frost log, Moss Checker PASS)", "Seed order 742 by 12 PM", "Yes or no: greenhouse key copies and plan 869", "Bulk move check: a spare test bed",
  "Short labels: one-line edit and a dry run", "Rain gauge can't see the north plot since plan 868", "Watering rota: 403 'unreachable' blocks week 1", "Stop auto-pruning the pear trees", "Weekly numbers", "Path lights flicker after dusk",
  "Catalogue cover, second round", "Compost bins 3 and 4 swapped", "Who holds the shed keys?", "Volunteer day: signs and tea", "Retake the plot photos", "Two hoses, one tap", "Label printer drops the last line", "Handover: open work", "Does the fence quote stand, or roll back?",
];
const SENTENCES = [
  "I checked the beds this morning and the labels match the plan.", "The north gate was still open, so I closed it and wrote it down.", "Please confirm before noon so the order can go out.", "Two of the nine trays are short, and the rest are fine.",
  "This one is not mine to decide, so I am handing it over with the notes.", "The photos are in [[projects/spring-planting/about|spring-planting]].", "Nothing has been moved yet.", "The quote is good until Friday.", "I ran the count twice and got 412 both times.",
  "If the frost comes early we lose the first row, not the second.", "I recommend the shorter path, since it needs no new edging.", "Checked at 10:40, still wet.", "See `plots/north.csv`, line 18.", "No reply needed.", "The last step failed with `tap not found`, so I stopped there.",
  "What should happen to the seedlings that are left over?", "Everything else on the list is done.",
];
const PROJECTS = ["spring-planting", "greenhouse-roof", "catalogue-refresh", "rain-gauge", "label-printer", "path-lights", "automatic-tray-numbering", "seed-library", "volunteer-day", "compost-bins", "fence-quote", "north-plot", "pear-trees", "tool-shed", "watering-rota"];
const AREAS = ["Grounds", "Greenhouse", "Catalogue", "Bookkeeping", "Operations", "Market"];

/** A small repeatable generator (mulberry32). */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A bot's own picture: a 64 px PNG of a mirrored 8 by 8 pattern in two colours, the same each time for the same `id`. */
export function facePng(id) {
  const next = random([...id].reduce((sum, letter) => (Math.imul(sum, 31) + letter.charCodeAt(0)) >>> 0, 7));
  const colour = (from) => [0, 1, 2].map(() => from + Math.floor(next() * 90));
  const [ink, paper] = [colour(0), colour(160)];
  const half = Array.from({ length: 8 }, () => Array.from({ length: 4 }, () => next() < 0.5));
  const rows = Buffer.concat(Array.from({ length: 64 }, (_, y) => Buffer.from([0, ...Array.from({ length: 64 }, (_, x) => (half[y >> 3][Math.min(x >> 3, 7 - (x >> 3))] ? ink : paper)).flat()])));
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const framed = Buffer.alloc(body.length + 8);
    framed.writeUInt32BE(data.length, 0);
    body.copy(framed, 4);
    framed.writeUInt32BE(crc32(body), body.length + 4);
    return framed;
  };
  const header = Buffer.from([0, 0, 0, 64, 0, 0, 0, 64, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const slugOf = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

/**
 * The cards, the positions and their folders: what says who is a bot, who holds a seat and who reports to the reader.
 * `faces` is each bot's stored picture, by its id; a bot with none draws the default face.
 */
export function peopleNotes({ owner, handle, account, now, faces = {} }) {
  const dates = `created: ${day(now - 30 * DAY)}\nmodified: ${day(now)}`;
  const notes = [
    { path: "organization/positions/garden-lead/about.md", text: `---\nid: garden-lead\npos: pos-1\ntitle: Garden lead\nkind: human\nactor: ${account}\nholder: "${handle}"\n${dates}\n---\n# Garden lead\n` },
    { path: "organization/positions/market-lead/about.md", text: `---\nid: market-lead\npos: pos-14\ntitle: Market and catalogue\nkind: human\nactor: "@beta-preview"\nholder: "@beta-preview"\nreports_to: garden-lead\n${dates}\n---\n# Market and catalogue\n` },
  ];
  const seats = [...BOTS.filter((bot) => bot.pos !== null), NEWCOMER, ...EMPTY_SEATS];
  for (const { id, name, pos, title, parent } of seats) {
    notes.push({
      path: `organization/positions/${slugOf(title)}/about.md`,
      text: `---\nid: ${slugOf(title)}\npos: ${pos}\ntitle: ${title}\nkind: bot\n${id ? `actor: ${id}\nholder: "${name}"\n` : ""}reports_to: ${parent}\n${dates}\n---\n# ${title}\n`,
    });
  }
  for (const { id, name } of [...BOTS, NEWCOMER]) {
    notes.push({ path: `bots/${owner}/${id}/about.md`, text: `---\nholder: ${name}\nkind: agent\nbot: claude\nreach: mail\nmail_name: ${id}\nbelongs_to: "${handle}"\n${faces[id] ? `avatar: ${faces[id]}\n` : ""}${dates}\n---\n# ${name}\n\n${name} keeps its corner of the garden in order.\n` });
  }
  // Who the reader's own asks go through: a project assigned to them is an ask by way of this bot.
  notes.push({ path: `areas/people/${owner}.md`, text: `---\nkind: person\nhandle: "${handle}"\ndelegate: pip\n${dates}\n---\n# ${handle}\n` });
  return notes;
}

/**
 * Pages that ask for something, with no mail behind them: two projects assigned to the reader, and a comment on each of
 * two pages that asks one of their reports by a day. Saved after `peopleNotes`, which say who the names are.
 */
export function pageNotes({ handle, now }) {
  const dates = `created: ${day(now - 9 * DAY)}\nmodified: ${day(now)}`;
  const by = day(now + 3 * DAY);
  const page = (path, title, front, line, comment) => {
    const text = `---\n${front}${dates}\n---\n# ${title}\n\n${line}\n\n## What is left\n\n- Count what is on the shelf.\n- Say what is missing.\n`;
    if (comment === undefined) return { path, text };
    const { changes } = comments.addThread(text, { quote: line, author: comment.from, body: comment.body, at: new Date(now - 6 * MINUTE).toISOString() });
    return { path, text: comments.applyChanges(text, changes) };
  };
  return [
    page("projects/bee-boxes/about.md", "Bee boxes by the south wall", `assignee: "${handle}"\n`, "Four boxes, painted before the frost ends."),
    page("projects/bulb-order/about.md", "Bulb order for next autumn", `assignee: "${handle}"\n`, "Two crates of tulips and one of irises."),
    page("resources/glass-prices.md", "Glass prices", "", "The second quote is the lower one.", { from: "@beta-preview", body: `@marlowe please pick one by ${by} 12:00` }),
    page("resources/frost-dates.md", "Frost dates", "", "Last frost was on the ninth.", { from: "@fern", body: `@quill check this against the log by ${by} 15:00` }),
  ];
}

/**
 * Every mail note: `[{ path, text, threads, messages }]`.
 *
 * @param {{ owner: string, handle: string, now: number, seed?: number, notes?: number, messages?: number }} options
 *   `owner` is the reader's folder name under `bots/`, `handle` their `@name`.
 */
export function mailNotes({ owner, handle, now, seed = 1, notes: wanted = 1200, messages: size = 33_000 }) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const some = (list, n) => [...list].sort(() => next() - 0.5).slice(0, n);
  const words = (from = 1, to = 5) => some(SENTENCES, from + Math.floor(next() * (to - from + 1))).join(" ");
  const seated = BOTS.filter((bot) => bot.pos !== null);
  const nameOf = new Map(BOTS.map((bot) => [bot.id, bot.name]));
  const app = (who) => (who.startsWith("@") ? "" : ` (${nameOf.get(who)?.split(" · ")[0] ?? pick(["Claude", "ChatGPT", "Codex"])}${next() < 0.8 ? ` · ${handle}` : ""})`);
  const used = (who) => (!who.startsWith("@") && next() < 0.6 ? ` [used ${Math.floor(next() * 40)}%]` : "");
  const line = (at, from, to, text, { kind, re } = {}) => ({
    at,
    raw: `- ${new Date(at).toISOString()} ${from}${app(from)} to ${to}${kind ? ` [${kind}]` : ""}${used(from)}${re === undefined ? "" : ` [re ${new Date(re).toISOString()}]`}: ${text}`,
  });
  const out = [];
  let written = 0;

  /**
   * One thread's lines. `sides` are `[name on the line, address]`; `state` is how it stands now: `closed` (said so, or
   * gone quiet), `waiting` (its last line is owed by the other side) or `answered`.
   */
  function thread(sides, opened, state, { subject, replies, opener, ask } = {}) {
    const [from, ...rest] = opener === undefined ? some(sides, sides.length) : [opener, ...some(sides.filter((side) => side !== opener), sides.length)];
    // Some threads are talked through to everyone and just go quiet; the rest name whom they wait on until closed.
    const quietly = state === "closed" && next() < 0.45;
    // A bot is written to by its position or by its own name; an answer counts only from the name that was asked.
    const asked = rest[0][0].startsWith("@") || next() < 0.6 ? rest[0][1] : rest[0][0];
    const to = quietly ? "everyone" : asked;
    const about = subject === undefined ? (now - opened > SUBJECTS_SINCE * DAY ? "" : `[topic: ${pick(SUBJECTS).slice(0, 70)}] `) : subject === null ? "" : `[topic: ${subject}] `;
    const lines = [line(opened, from[0], to, `${about}${words(1, 6)}`, { kind: (ask ?? next() < 0.6) && to !== "everyone" ? "ask" : undefined })];
    let at = opened;
    const step = state === "closed" ? HOUR : 9 * MINUTE;
    const count = state === "waiting" ? 0 : (replies ?? Math.floor(next() * 3));
    const replying = Math.max(count, state === "answered" || quietly ? 1 : 0);
    for (let n = 0; n < replying; n += 1) {
      at += MINUTE + Math.floor(next() * step);
      const [writer, reader] = n % 2 === 0 ? [rest[n % rest.length], from] : [from, rest[0]];
      lines.push(line(at, writer[0], quietly ? "everyone" : reader[1], words(1, 4), { re: opened }));
    }
    // One in forty of the bots' own old asks was never closed, as in any real workspace.
    const forgotten = next() < 0.025 && !sides.some(([name]) => name === handle);
    if (state === "closed" && !forgotten && (!quietly || next() < 0.1)) lines.push(line(at + 3 * MINUTE, pick(sides)[0], "everyone", words(1, 1), { kind: "close", re: opened }));
    return lines;
  }

  function add(path, title, threads, { joined = [], left = [], intro = "", after = "" } = {}) {
    const mail = threads.flat().filter((each) => each.at <= now);
    const first = Math.min(...mail.map((each) => each.at), now);
    const marks = [...joined.map((who) => ({ at: first - 1000, raw: `- ${new Date(first - 1000).toISOString()} ${who}${app(who)} joined` })), ...left.map((who) => ({ at: now - 2 * DAY, raw: `- ${new Date(now - 2 * DAY).toISOString()} ${who} (Codex) left` }))];
    const all = [...marks, ...mail].sort((a, b) => a.at - b.at);
    const last = all.at(-1)?.at ?? now;
    out.push({ path, threads: threads.length, messages: mail.length, text: `---\ncreated: ${day(first)}\nmodified: ${day(last)}\n---\n# ${title}\n\n${intro}\`\`\`mail\n${all.map((each) => `${each.raw}\n`).join("")}\`\`\`\n${after}` });
    written += mail.length;
  }

  // Each line has a time of its own: threads are told apart by it.
  let salt = 0;
  const ago = (ms) => now - ms + (salt = (salt + 137) % 50_000);
  const past = () => ago(QUIET + 3 * HOUR + Math.floor(next() ** 1.4 * (SPAN - 2) * DAY));
  const today = () => ago(20 * MINUTE + Math.floor(next() * 18 * HOUR));
  /** Within the last hour: the workspace opens an ask for a line only when it lands about when it says it was sent. */
  const justNow = () => ago(5 * MINUTE + Math.floor(next() * 30 * MINUTE));
  const closed = (sides, n, options) => Array.from({ length: n }, () => thread(sides, past(), "closed", options));
  const me = [handle, "role:pos-1"];
  const bot = (each) => [each.id, each.pos === null ? each.id : `role:${each.pos}`];

  // The reader and each position that writes to them, their own reports and others.
  for (const each of seated) {
    const sides = [me, bot(each)];
    const mine = each.parent === "pos-1";
    const open = mine ? [thread(sides, today(), "waiting", { opener: sides[1], ask: false }), thread(sides, today(), "answered", { replies: 5 }), thread(sides, justNow(), "waiting", { opener: me, ask: true })] : next() < 0.3 ? [thread(sides, today(), "answered")] : [];
    if (each.pos === MANY_WAITING) {
      // The first of `open` waits already; its answered one goes, as an answer may ask back. The ask is the last of the eight.
      open.splice(1, 1);
      for (let n = 2; n < WAITING_IN_ONE; n += 1) open.push(thread(sides, today(), "waiting", { opener: sides[1], subject: `Night log, page ${n}`, ask: false }));
      open.push(thread(sides, justNow(), "waiting", { opener: sides[1], subject: "Sign the night log", ask: true }));
    }
    if (each.pos === WAITS_BY_AGE) {
      // An ask with no subject from before subjects ends by itself after a quiet day (`mailThreads.cjs` `archiveOld`).
      // Any other wait stays until it is answered or closed, with a subject or without.
      for (const [at, subject] of [[Date.UTC(2026, 11, 2, 15), null], [ago(25 * HOUR), null], [ago(6 * DAY), "Mend the hinge on the north gate"]]) open.push(thread(sides, at, "waiting", { opener: sides[1], subject, ask: true }));
    }
    add(`inbox/mail/direct/pos-1--${each.pos}.md`, `Mail between Garden lead and ${each.title}`, [...closed(sides, mine ? 14 : 3), ...open]);
  }

  // The crowd: everyone, every app, the reader once long ago, and nothing open.
  const crowd = [...some(BOTS, 9).map(bot), ...APPS.slice(0, 5).map((name) => [name, name]), ...LEAVERS.map((name) => [name, name]), me];
  add(CROWD_PATH, "Spring planting round: everyone in one place", closed(crowd, CLOSED_IN_CROWD), { joined: crowd.map(([name]) => name).filter((name) => !name.startsWith("@")), left: LEAVERS });

  // Two bots, by position and by the older bot names; the first is the largest chat.
  const pairs = BOTS.flatMap((a, i) => BOTS.slice(i + 1).map((b) => [a, b]));
  const between = [...pairs.filter(([a, b]) => a.pos && b.pos).map((pair) => [...pair, true]), ...pairs.map((pair) => [...pair, false])];
  between.forEach(([a, b, seats], index) => {
    const heavy = index === 0 ? 900 : index < 30 ? 60 + Math.floor(next() * 60) : Math.floor(next() ** 2 * 45) + 1;
    const sides = [bot(a), bot(b)];
    const extra = index % 6 === 1 ? [[pick(APPS), "everyone"]] : [];
    const open = seats && next() < 0.45 ? [index % 2 === 0 ? thread(sides, justNow(), "waiting", { ask: true }) : thread(sides, today(), pick(["waiting", "answered"]))] : [];
    // The reader wrote a line in a few of them.
    const mine = index % 9 === 2 ? closed([me, sides[0]], 1) : [];
    const [x, y] = seats ? [a.pos, b.pos].sort((p, q) => Number(p.slice(4)) - Number(q.slice(4))) : [`bot-${a.id}`, `bot-${b.id}`].sort();
    add(`inbox/mail/direct/${x}--${y}.md`, `Mail between ${a.name} and ${b.name}`, [...closed([...sides, ...extra], heavy), ...open, ...mine]);
  });

  // Groups of three to twelve, named for what they were about; the reader is in some, and owes an answer in two.
  for (let n = 0; n < 150; n += 1) {
    const subject = `${pick(SUBJECTS)}${next() < 0.4 ? ` and what is left after ${pick(PROJECTS).replaceAll("-", " ")}` : ""}`;
    const sides = [...some(BOTS, 3 + Math.floor(next() ** 2 * 9)).map(bot), ...(next() < 0.4 ? some(APPS, 1 + Math.floor(next() * 3)).map((name) => [name, name]) : [])];
    const reader = n % 4 === 0;
    const open = n < 2 ? [thread([sides[0], me], today(), "waiting", { opener: sides[0], subject: ["Pick the greenhouse colour", "May the old shed come down?"][n] })] : next() < 0.12 ? [thread(sides, today(), "answered")] : [];
    add(`inbox/mail/groups/${n}-${slugOf(subject)}.md`, subject, [...closed(sides, 2 + Math.floor(next() * 14)), ...(reader ? closed([me, sides[0]], 1) : []), ...open], { left: next() < 0.2 ? [LEAVERS[0]] : [] });
  }

  // What each writer left in each bot's own folder, the way mail worked first: short, and mostly without a subject.
  for (const each of BOTS) {
    for (const writer of [...BOTS.filter((other) => other !== each).map(bot), me, ...some(APPS, 4).map((name) => [name, name])]) {
      const file = writer === me ? owner : writer[0];
      add(`bots/${owner}/${each.id}/mail/${file}.md`, `Mail with ${each.name}`, closed([writer, bot(each)], 1 + Math.floor(next() ** 3 * 9), { subject: next() < 0.7 ? null : undefined }), { joined: [each.id] });
    }
  }

  // Areas and projects: mail at the end of an ordinary note, by whoever passed.
  const filler = Math.max(0, wanted - out.length);
  for (let n = 0; n < filler; n += 1) {
    const inArea = n % 4 === 0;
    const sides = [...some(BOTS, 2 + Math.floor(next() ** 2 * 11)).map(bot), ...(next() < 0.5 ? some(APPS, 1 + Math.floor(next() * 4)).map((name) => [name, name]) : [])];
    const project = pick(PROJECTS);
    const title = inArea ? `${pick(AREAS)} notes ${n}` : `${project.replaceAll("-", " ")} ${pick(["brief", "status", "plan", "open questions", "build notes"])} ${n}`;
    const path = inArea ? `areas/${pick(AREAS).toLowerCase()}/mail/${slugOf(title)}.md` : `projects/${project}/${slugOf(title)}.md`;
    // What is left of the message count is shared between the notes that are left.
    const share = Math.max(1, Math.round(((size - written) / (filler - n) / 2.2) * (0.4 + next() * 1.2)));
    add(path, title[0].toUpperCase() + title.slice(1), [...closed(sides, share), ...(n % 7 === 0 ? closed([me, sides[0]], 1) : []), ...(next() < 0.06 ? [thread(sides, today(), pick(["waiting", "answered"]))] : [])], {
      // Three people's comments ask the reader something.
      after: n < 3 ? `\n\`\`\`comments\nk${n}ab "Status"\n- ${new Date(justNow()).toISOString()} @beta: ${handle} ${["which colour should the roof be?", "is this still wanted before spring?", "who should hold the spare key?"][n]}\n\`\`\`\n` : "",
      intro: `${words(2, 6)}\n\n## Status\n\n- ${day(now - 3 * DAY)}: ${words(1, 2)}\n\n`,
      left: next() < 0.15 ? [LEAVERS[1]] : [],
    });
  }
  return out;
}
