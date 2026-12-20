/**
 * The chat list's newest line with each bot (SUPA-267 chat-ui-spec section 1), read off the reader's own note with it.
 *
 * Only notes the reader's notes list already holds are read, at most `MAX_READS`, and only when that set of paths
 * changes: the Bots page once read every bot's mail as it opened and was slow for it (Dev, 2026-12-01), so a list
 * that is all bots with no chat yet reads nothing.
 */

import { useEffect, useState } from "react";
import { parseMail, SILENT_KINDS } from "@context/shared/src/mail.cjs";
import type { ListNote } from "../console/files/listBlock/model";
import { botMailNote, type Bot } from "../console/files/folderPage/areas/bots";
import type { ChatListItem } from "./botChatModel";

export const MAX_READS = 30;

/** The newest message line in a note, said as the list draws it; null when it has none. */
export function newestLine(text: string, me: string): ChatListItem["last"] {
  const lines = parseMail(text).events.filter((event) => event.kind === "mail" && !(SILENT_KINDS as readonly string[]).includes(event.mailKind ?? "note"));
  const last = lines[lines.length - 1];
  if (last === undefined) return null;
  const at = Date.parse(last.at);
  return { text: last.text ?? "", at: Number.isFinite(at) ? at : 0, mine: last.from.toLowerCase() === me.toLowerCase() };
}

export function useChatLasts(
  bots: readonly Bot[],
  me: string | undefined,
  notes: readonly ListNote[],
  read: ((path: string) => Promise<{ text: string; encrypted: boolean } | null>) | undefined,
): ReadonlyMap<string, ChatListItem["last"]> {
  const [lasts, setLasts] = useState<ReadonlyMap<string, ChatListItem["last"]>>(new Map());
  const held = new Set(notes.map((note) => note.path));
  const wanted = me === undefined ? [] : bots.flatMap((bot) => {
    const path = botMailNote(bot, me);
    return held.has(path) ? [[bot.slug, path] as const] : [];
  }).slice(0, MAX_READS);
  const key = wanted.map(([slug, path]) => `${slug}=${path}`).join("\n");
  useEffect(() => {
    if (read === undefined || me === undefined || wanted.length === 0) return;
    let live = true;
    void Promise.all(wanted.map(async ([slug, path]) => [slug, await read(path).catch(() => null)] as const)).then((found) => {
      if (!live) return;
      const next = new Map<string, ChatListItem["last"]>();
      for (const [slug, body] of found) if (body !== null && !body.encrypted) next.set(slug, newestLine(body.text, me));
      setLasts(next);
    });
    return () => {
      live = false;
    };
    // `key` stands for `wanted`, whose array is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, read, me]);
  return lasts;
}
