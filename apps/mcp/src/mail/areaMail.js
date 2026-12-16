/**
 * Areas take no mail (Dev2, 2026-12-16: "people shouldnt be mailing to an area anymore, just to project mail, direct
 * mail or a group"; `docs/decisions/note-mail.md`, "Areas take no mail").
 *
 * Mail used to be one note per sender in an area's folder, `<area>/mail/<sender>.md`. Now a line goes to a position or a
 * bot (`inbox/mail/direct`), a project (`project:<id>`) or a group (`inbox/mail/groups`), and an area's old mail note is
 * moved: its open threads go where they would be written today, its whole text is kept in the archive, and the note
 * itself becomes a pointer (`tools/mailAreas.js`). A send that names an area's mail is redirected or refused
 * (`tools/notes/mailArea.js`).
 *
 * "Area" is a shape, never a name: any `<folder>/mail/<name>.md` that is not a bot's own folder, a person's, a
 * project's, the agent mail inbox, Tex's own notes or the archive. Pure: nothing here reads or writes a note.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../packages/shared/src/texShared/mailThreads.cjs";
import { botPairPath, entriesOf } from "./botPairs.js";
import { GROUP_MIN, groupId, groupPath, groupSlug } from "./botGroups.js";
import { isArchivedPath } from "./archive.js";
import { threadNameOf } from "./mailSplit.js";

const { parseMail } = mail;
const { threadsOf } = mailThreads;

const AREA_MAIL = /^(.+)\/mail\/([^/]+)\.md$/;
/** Folders whose `mail/` is not an area's: a bot's own, a person's, a project's, the agent mail inbox, Tex's own notes. */
const NOT_AN_AREA = /(^|\/)(bots|people|projects|1-projects)(\/|$)|^(inbox|tex)(\/|$)/;

/** The area folder whose mail `path` is (`areas/devops/mail/hermes.md` → `areas/devops`), or null. */
export function areaOfAreaMail(path) {
  if (typeof path !== "string" || isArchivedPath(path)) return null;
  const match = AREA_MAIL.exec(path);
  if (match === null || match[1].includes("/mail/") || /(^|\/)mail$/.test(match[1]) || NOT_AN_AREA.test(match[1])) return null;
  return match[1];
}

/** Whether `path` is an area's old mail note. */
export const isAreaMailNote = (path) => areaOfAreaMail(path) !== null;

/** The note's own name: the sender it was kept for (`areas/devops/mail/hermes.md` → `hermes`). */
export const areaMailName = (path) => AREA_MAIL.exec(path)?.[2] ?? null;

/** Every thread id a note's mail holds, open or closed, and every line's time (an old reply may name a time). */
export function threadIdsIn(text, now = Date.now()) {
  const { events } = parseMail(typeof text === "string" ? text : "");
  const ids = new Set(threadsOf(events, now).map((thread) => thread.id));
  for (const event of events) if (event.kind === "mail" && typeof event.at === "string") ids.add(event.at);
  return ids;
}

/** The notes a moved area mail note points to, `[[inbox/mail/…]]`, in the order it names them. */
export function movedTo(text) {
  const out = [];
  for (const match of String(text ?? "").matchAll(/\[\[(inbox\/mail\/[^\]|#]+\.md)\]\]/g)) if (!out.includes(match[1])) out.push(match[1]);
  return out;
}

/**
 * Where an area note's mail goes. `botOf(name)` is the bot a name in the note stands for (a bot's mail name, or a seat's
 * name for the bot that holds it), or null for a person, a helper or anybody else; `holder` is the bot that holds the
 * area, if any, which is the other side of every conversation in its mail.
 *
 * Open threads (every state but closed) each go where they would be written today: two bots to their pair note
 * (`inbox/mail/direct/bot-a--bot-b.md`), three or more to a group named after the thread's topic. A thread with fewer
 * than two bots in it (a person's, or a bot's note nobody answered, in an area no bot holds) stays in the area note, and
 * is named. Closed threads move nowhere: the whole text goes to the archive.
 *
 * Answers `{targets: [{path, kind, members, name?, id?, raws, threads}], kept: [{thread, topic}], keptRaws, open,
 * closed}`; `keptRaws` are the kept threads' lines and the note's joins and leaves, in note order.
 */
export function planAreaMove(text, { botOf, holder = null, now = Date.now() }) {
  const source = typeof text === "string" ? text : "";
  const { events } = parseMail(source);
  const threads = threadsOf(events, now);
  const open = new Map(threads.filter((thread) => thread.state !== "closed").map((thread) => [thread.id, thread]));
  const bots = new Map();
  const raws = new Map();
  const loose = [];
  for (const { event, raw } of entriesOf(source)) {
    if (event.kind !== "mail") {
      if (event.kind === "joined" || event.kind === "left") loose.push({ thread: null, raw });
      continue;
    }
    if (!open.has(event.thread)) continue;
    const held = bots.get(event.thread) ?? new Set();
    for (const name of [event.from, event.to]) {
      const bot = typeof name === "string" && name !== "everyone" ? botOf(name) : null;
      if (bot) held.add(bot);
    }
    bots.set(event.thread, held);
    raws.set(event.thread, [...(raws.get(event.thread) ?? []), raw]);
    loose.push({ thread: event.thread, raw });
  }
  const targets = new Map();
  const slugs = new Map();
  const kept = [];
  for (const [id, thread] of open) {
    const held = bots.get(id) ?? new Set();
    if (held.size < 2 && holder) held.add(holder);
    const members = [...held].sort();
    const lines = raws.get(id) ?? [];
    if (members.length < 2 || lines.length === 0) {
      kept.push({ thread: id, topic: thread.topic ?? null });
      continue;
    }
    let target;
    if (members.length >= GROUP_MIN) {
      const name = threadNameOf({ topic: thread.topic, text: thread.excerpt }, id);
      const base = groupSlug(name) ?? `thread-${groupId(id).slice(2)}`;
      let slug = base;
      for (let n = 2; slugs.has(slug) && slugs.get(slug) !== members.join(","); n += 1) slug = `${base}-${n}`;
      slugs.set(slug, members.join(","));
      target = targets.get(groupPath(slug)) ?? { path: groupPath(slug), kind: "group", members, name, id: groupId(id), raws: [], threads: [] };
    } else {
      const path = botPairPath(members[0], members[1]);
      target = targets.get(path) ?? { path, kind: "pair", members, raws: [], threads: [] };
    }
    target.raws.push(...lines);
    target.threads.push(id);
    targets.set(target.path, target);
  }
  const keptIds = new Set(kept.map((each) => each.thread));
  const keptRaws = keptIds.size === 0 ? [] : loose.filter((each) => each.thread === null || keptIds.has(each.thread)).map((each) => each.raw);
  const closed = threads.length - open.size;
  return { targets: [...targets.values()], kept, keptRaws, open: open.size, closed };
}

/** What an area's mail note says once its mail moved: where its open threads went, where its history is, how to write. */
export function areaPointerText({ title, area, targets, archivePath, on, keptRaws = [] }) {
  const went = targets.length ? ` Its open threads went to ${targets.map((path) => `[[${path}]]`).join(", ")}.` : "";
  const history = archivePath ? ` Its earlier mail is kept in [[${archivePath}]].` : "";
  const left = keptRaws.length ? " The threads below have no second bot to go to; answer them here, then they close." : "";
  return (
    `# ${title}\n\nAreas take no mail since ${on}: this note of ${area} is closed to new lines.${went}${history}${left}\n\n` +
    `${AREA_MAIL_HINT}\n\n\`\`\`mail\n${keptRaws.map((raw) => `${raw}\n`).join("")}\`\`\`\n`
  );
}

/** How to write instead of to an area, said by every refusal and pointer. */
export const AREA_MAIL_HINT =
  'Write to a position with write { action: "mail", path: "inbox/mail/direct", args: { to: "role:<position>", text, topic } }, ' +
  'to a bot the same way with to: "<bot\'s mail name>", to a project with args { to: "project:<id>", text, topic }, ' +
  'or to three or more bots in a group: path "inbox/mail/groups", args { group: "<what it is for>", members: ["<bot>", "<bot>"], text, topic }.';
