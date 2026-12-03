/**
 * Who a comment's `@mention` reaches, as the margin's mention list and the write-time refusal say it
 * (projects/doc-collaboration, part 1). Pure: no DOM, so the order, the hints and the refusal are checked in node
 * (`__tests__/commentMentions.test.ts`).
 *
 * - A person whose card names a `delegate:` is reached through it first: "Goes to Grok Bot first".
 * - A person who can't open the note can't be mentioned: the gateway refuses it at write time, naming them
 *   (`ws.comments.check`), so the list shows it before then and Send stays off while such a mention is in the box.
 * - A delegate's reply names who it stands in for: "Billy for Sayo".
 */

import { commentTags } from "@context/shared/src/commentTags.cjs";
import type { Mentionable } from "./tex/contract";

/** A row of the mention list: Tex, a person or a bot, and what the hint beside the name says. */
export interface MentionRow {
  readonly pick: string;
  readonly name: string;
  readonly handle: string | null;
  /** A bot, drawn with the agent's mark rather than a person's face. */
  readonly bot: boolean;
  readonly hint: { readonly kind: "delegate" | "locked"; readonly text: string } | null;
  readonly disabled: boolean;
}

/** Tex, then people, then bots, as today; then whoever can't open the note, who can't be picked. */
export function mentionRows(people: readonly Mentionable[], tex: boolean): MentionRow[] {
  const rows: MentionRow[] = tex ? [{ pick: "Tex", name: "Tex", handle: null, bot: false, hint: null, disabled: false }] : [];
  const open = people.filter((each) => each.cantOpen !== true);
  const ranked = [...open.filter((each) => each.kind !== "bot"), ...open.filter((each) => each.kind === "bot")];
  for (const each of ranked) {
    rows.push({
      pick: each.handle.replace(/^@/, ""),
      name: each.name,
      handle: each.handle,
      bot: each.kind === "bot",
      hint: each.delegate ? { kind: "delegate", text: `Goes to ${each.delegate} first` } : null,
      disabled: false,
    });
  }
  for (const each of people.filter((person) => person.cantOpen === true)) {
    rows.push({ pick: each.handle.replace(/^@/, ""), name: each.name, handle: each.handle, bot: false, hint: { kind: "locked", text: "Can't open this note" }, disabled: true });
  }
  return rows;
}

/** The rows a typed `@query` leaves, matching the handle or the name from its start; Tex too. */
export function filterRows(rows: readonly MentionRow[], query: string): MentionRow[] {
  const q = query.toLowerCase();
  if (q === "") return [...rows];
  return rows.filter((row) => row.pick.toLowerCase().startsWith(q) || row.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(q)));
}

/** The first row an Enter or arrow key may land on from `from`, stepping by `step`, skipping disabled rows. */
export function stepActive(rows: readonly MentionRow[], from: number, step: 1 | -1): number {
  if (rows.length === 0) return -1;
  for (let i = 1; i <= rows.length; i += 1) {
    const at = (((from + step * i) % rows.length) + rows.length) % rows.length;
    if (!rows[at]!.disabled) return at;
  }
  return -1;
}

/** The people mentioned in `text` who can't open the note, as their names, each once, in the order typed. */
export function refusedMentions(text: string, people: readonly Mentionable[]): string[] {
  const locked = new Map(people.filter((each) => each.cantOpen === true).map((each) => [each.handle.replace(/^@/, "").toLowerCase(), each.name]));
  const out: string[] = [];
  for (const tag of commentTags(text)) {
    const name = locked.get(tag.toLowerCase());
    if (name !== undefined && !out.includes(name)) out.push(name);
  }
  return out;
}

/** The line under the box for a refused mention: always the person's name, never "1 recipient". */
export function refusalCopy(names: readonly string[]): { lead: string; hint: string } | null {
  if (names.length === 0) return null;
  const who = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return { lead: `${who} can't open this note.`, hint: `Share the note with ${names.length === 1 ? who : "them"} first, or take the mention out.` };
}

/**
 * A delegate's signed name, `Billy for @sayo`, read as the bot and who it stands in for; any other author is itself.
 * The `for` part is drawn muted after the bold name, never as the uppercase agent tag.
 */
export function delegateLabel(author: string): { name: string; forWhom: string | null } {
  const match = /^(.+?) for @([a-z0-9][\w.-]*)$/i.exec(author.trim());
  if (match === null) return { name: author, forWhom: null };
  const handle = match[2]!;
  return { name: match[1]!, forWhom: handle.charAt(0).toUpperCase() + handle.slice(1) };
}

/** People who can't open the note, from a mention check's answer (`ws.comments.check` `names`). */
export function lockedHandles(answer: unknown): Set<string> {
  const out = new Set<string>();
  const names = answer && typeof answer === "object" ? (answer as { names?: unknown }).names : null;
  if (!Array.isArray(names)) return out;
  for (const each of names) {
    if (!each || typeof each !== "object") continue;
    const { name, kind, ok } = each as Record<string, unknown>;
    if (typeof name === "string" && kind === "person" && ok === false) out.add(name.replace(/^@/, "").toLowerCase());
  }
  return out;
}

/** `people` with each one the check refused marked, so the list and the refusal say it. */
export function withAccess(people: readonly Mentionable[], locked: ReadonlySet<string>): Mentionable[] {
  if (locked.size === 0) return [...people];
  return people.map((each) => (locked.has(each.handle.replace(/^@/, "").toLowerCase()) ? { ...each, cantOpen: true } : each));
}
