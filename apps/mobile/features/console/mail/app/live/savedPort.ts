/** The saved copy Agent Mail first draws from (`features/offline/savedMail.ts`), checked before it is drawn. */

import type { CacheScope } from "../../../../offline/keys";
import { savedMailCopy } from "../../../../offline/savedMail";
import type { MailState } from "../data/held";
import type { ChatRow, SavedMail, SavedPort } from "../data/types";
import { newWith, type Wire } from "./wire";

/** Rows kept of each list: what a first page holds. */
const KEPT = 50;

/** A copy written by an older version of the app may lack something a row now needs; it is then no copy at all. */
function whole(mail: SavedMail | null): mail is SavedMail {
  if (mail === null || typeof mail !== "object" || typeof mail.people !== "object" || mail.people === null) return false;
  const { chats, asks, places, pins } = mail;
  if (places !== undefined && !(typeof places === "object" && places !== null && Object.values(places).every((each) => typeof each?.chat === "string" && Array.isArray(each.with)))) return false;
  if (typeof chats !== "object" || chats === null) return false;
  if (![chats.inbox, chats.team, pins].every((rows) => rows === undefined || (Array.isArray(rows) && rows.every((each) => Array.isArray(each?.with))))) return false;
  return asks === undefined || ([asks.you, asks.directs, asks.team, asks.later ?? []].every(Array.isArray) && typeof asks.counts?.you === "number" && [...asks.directs, ...asks.team].every(row => row?.escalatedToMe === true));
}

export function savedFor(workspaceId: string, scope: CacheScope, me: string, wire: Wire): SavedPort {
  const copy = savedMailCopy<SavedMail, MailState>(workspaceId, scope, me);
  const known = (chats: SavedMail["chats"], pins: readonly ChatRow[] = []) => wire.recall([...(chats.inbox ?? []), ...(chats.team ?? []), ...pins].filter((row) => newWith(row.chat) === null));
  return {
    held: () => {
      const page = copy.held();
      if (page !== null) known({ inbox: page.chats.inbox.rows ?? [], team: page.chats.team.rows ?? [] }, page.pins);
      return page;
    },
    hold: (page) => copy.hold(page),
    read: () => {
      const mail = copy.read();
      if (!whole(mail)) return null;
      known(mail.chats, mail.pins);
      return mail;
    },
    keep: ({ chats, pins, asks, people, places }) =>
      copy.keep({
        chats: { inbox: chats.inbox?.slice(0, KEPT), team: chats.team?.slice(0, KEPT) },
        ...(pins === undefined ? {} : { pins }),
        ...(asks === undefined ? {} : { asks: { counts: asks.counts, you: asks.you.slice(0, KEPT), directs: asks.directs.slice(0, KEPT), team: asks.team.slice(0, KEPT), later: (asks.later ?? []).slice(0, KEPT) } }),
        people,
        ...(places === undefined ? {} : { places }),
      }),
  };
}
