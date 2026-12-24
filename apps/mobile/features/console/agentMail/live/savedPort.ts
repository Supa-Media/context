/** The saved copy Agent Mail first draws from (`features/offline/savedMail.ts`), checked before it is drawn. */

import type { CacheScope } from "../../../offline/keys";
import { savedMailCopy } from "../../../offline/savedMail";
import type { MailState } from "../data/held";
import type { SavedMail, SavedPort } from "../data/types";
import type { Wire } from "./wire";

/** Rows kept of each list: what a first page holds. */
const KEPT = 50;

/** A copy written by an older version of the app may lack something a row now needs; it is then no copy at all. */
function whole(mail: SavedMail | null): mail is SavedMail {
  if (mail === null || typeof mail !== "object" || typeof mail.people !== "object" || mail.people === null) return false;
  const { chats, asks, places } = mail;
  if (places !== undefined && !(typeof places === "object" && places !== null && Object.values(places).every((each) => typeof each?.chat === "string" && Array.isArray(each.with)))) return false;
  if (typeof chats !== "object" || chats === null) return false;
  if (![chats.inbox, chats.team].every((rows) => rows === undefined || (Array.isArray(rows) && rows.every((each) => Array.isArray(each?.with))))) return false;
  return asks === undefined || ([asks.you, asks.directs, asks.team].every(Array.isArray) && typeof asks.counts?.you === "number");
}

export function savedFor(workspaceId: string, scope: CacheScope, me: string, wire: Wire): SavedPort {
  const copy = savedMailCopy<SavedMail, MailState>(workspaceId, scope, me);
  const known = (chats: SavedMail["chats"]) => wire.recall([...(chats.inbox ?? []), ...(chats.team ?? [])]);
  return {
    held: () => {
      const page = copy.held();
      if (page !== null) known({ inbox: page.chats.inbox.rows ?? [], team: page.chats.team.rows ?? [] });
      return page;
    },
    hold: (page) => copy.hold(page),
    read: () => {
      const mail = copy.read();
      if (!whole(mail)) return null;
      known(mail.chats);
      return mail;
    },
    keep: ({ chats, asks, people, places }) =>
      copy.keep({
        chats: { inbox: chats.inbox?.slice(0, KEPT), team: chats.team?.slice(0, KEPT) },
        ...(asks === undefined ? {} : { asks: { counts: asks.counts, you: asks.you.slice(0, KEPT), directs: asks.directs.slice(0, KEPT), team: asks.team.slice(0, KEPT) } }),
        people,
        ...(places === undefined ? {} : { places }),
      }),
  };
}
