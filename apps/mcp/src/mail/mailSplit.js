/**
 * An old bot-folder conversation split by thread (Dev2, 2026-12-16: "the other threads where another one joined need to
 * move as well"). Any bot could write in another bot's folder mail, so one old note can hold threads between its two
 * bots, threads between two other bots, and threads three or more bots wrote in. Each thread goes where it would be
 * written today: two bots to their pair note (`botPairs.js`), three or more to a group named after the thread's topic
 * (`botGroups.js`), since nobody is there to name it.
 *
 * Pure: nothing here reads or writes a note.
 */

import { botPairPath, entriesOf } from "./botPairs.js";
import { GROUP_MIN, groupId, groupPath, groupSlug } from "./botGroups.js";

const NAME_FROM_TEXT = 60;

/** A group's name from its thread's opener: its topic, else the start of its words. */
export function threadNameOf(opener, key) {
  if (typeof opener?.topic === "string" && opener.topic.trim() !== "") return opener.topic.trim();
  const words = typeof opener?.text === "string" ? opener.text.replace(/\s+/g, " ").trim() : "";
  if (words !== "") return words.length > NAME_FROM_TEXT ? `${words.slice(0, NAME_FROM_TEXT).replace(/\s+\S*$/, "")}` : words;
  return `Thread ${key}`;
}

/**
 * The halves' mail by where each thread goes: `[{path, kind: "pair" | "group", members, name?, id?, raws, threads,
 * rest}]`, the note's own pair last. `natural` is the halves' two bots, sorted; `isBot(name)` says a name is a bot with a
 * card. A thread's bots are its writers and whom its lines name. Joins and lines in no thread go to the note's own
 * pair, which also takes (`rest`) what the object keeps about the halves that is no one thread's.
 */
export function splitThreads(halves, natural, isBot) {
  const threads = new Map();
  const loose = [];
  for (const half of halves) {
    for (const { event, raw } of entriesOf(half.text)) {
      if (event.kind !== "mail") {
        loose.push(raw);
        continue;
      }
      const key = event.replyTo ?? event.at;
      const held = threads.get(key) ?? { key, raws: [], ids: new Set(), bots: new Set(), opener: null };
      held.raws.push(raw);
      if (typeof event.thread === "string") held.ids.add(event.thread);
      if (isBot(event.from)) held.bots.add(event.from);
      if (typeof event.to === "string" && isBot(event.to)) held.bots.add(event.to);
      if (event.replyTo === null && held.opener === null) held.opener = event;
      threads.set(key, held);
    }
  }
  const own = botPairPath(natural[0], natural[1]);
  const targets = new Map();
  const slugs = new Map();
  const into = (path, make, thread) => {
    const target = targets.get(path) ?? make();
    targets.set(path, target);
    if (thread) {
      target.raws.push(...thread.raws);
      for (const id of thread.ids) target.threads.push(id);
    }
  };
  for (const thread of threads.values()) {
    const bots = [...thread.bots].sort();
    if (bots.length >= GROUP_MIN) {
      const name = threadNameOf(thread.opener, thread.key);
      const base = groupSlug(name) ?? `thread-${groupId(thread.key).slice(2)}`;
      // The same name for other bots is another group: numbered, never merged.
      let slug = base;
      for (let n = 2; slugs.has(slug) && slugs.get(slug) !== bots.join(","); n += 1) slug = `${base}-${n}`;
      slugs.set(slug, bots.join(","));
      into(groupPath(slug), () => ({ path: groupPath(slug), kind: "group", members: bots, name, id: groupId(thread.key), raws: [], threads: [], rest: false }), thread);
      continue;
    }
    const pair = bots.length === 2 ? botPairPath(bots[0], bots[1]) : own;
    const members = bots.length === 2 ? bots : [...natural];
    into(pair, () => ({ path: pair, kind: "pair", members, raws: [], threads: [], rest: pair === own }), thread);
  }
  if (loose.length) into(own, () => ({ path: own, kind: "pair", members: [...natural], raws: [], threads: [], rest: true }), { raws: loose, ids: new Set() });
  const out = [...targets.values()];
  // The note's own pair goes last: it takes, with `rest`, whatever the threads before it left behind.
  return [...out.filter((each) => !each.rest), ...out.filter((each) => each.rest)];
}

/** Moving a group's note to the next free name, when the one it would take holds other bots: `-2`, `-3` and on. */
export function nextGroupPath(path) {
  const match = /^(.*?)(?:-(\d+))?\.md$/.exec(path);
  return `${match[1]}-${match[2] ? Number(match[2]) + 1 : 2}.md`;
}
