/** Opening a page, a link or a chat from Agent Mail: an `rv-` review id is never a note, so it never reaches the editor. */

import { Linking } from "react-native";
import { wantThreadIn } from "../../files/comments/wantedThread";
import type { AskedPage, OpenThread, Place } from "../data/address";
import type { ChatRow, MailParty, MailView, SearchHit } from "../data/types";
import { pageName } from "../data/words";
import type { MailPorts } from "../ports";
import { REVIEW_PATH } from "../../mailPage/reviewPane";
import type { PageLink } from "./MailWords";

/** A page a link or a message opens, where `put` says; a chat as itself; an rv- review never. */
export function pageOpener(address: MailPorts["address"], put: (page: PageLink) => void) {
  return (page: PageLink) => {
    if (REVIEW_PATH.test(page.path)) return;
    if (page.address !== undefined && address !== undefined) return address.go(page.address, "push");
    if (page.comment !== undefined) wantThreadIn(page.path, page.comment);
    put(page);
  };
}

/** A web address in Tex: one of our notes opens beside the asks, any other in the browser. */
export function linkOpener(ports: Pick<MailPorts, "address" | "links">, go: (place: Place) => void, setAsked: (asked: AskedPage) => void) {
  return (href: string) => {
    const page = ports.links?.read(href) ?? null;
    if (page === null) return void Linking.openURL(href);
    pageOpener(ports.address, (next) => {
      // Tex has the middle whole, so its page opens beside the asks; Back returns to Tex.
      go({ kind: "asks" });
      setAsked({ ask: `page:${next.path}`, page: next });
    })(page);
  };
}

/** The reviewed note a review answer names opens in the note pane; a review id never opens there. */
export function openReviewNote(path: string, thread: string | null, see: (next: null) => void, setAsked: (asked: AskedPage | null) => void) {
  if (REVIEW_PATH.test(path)) return;
  see(null);
  if (thread !== null) wantThreadIn(path, thread);
  setAsked({ ask: `page:${path}`, page: { path, href: "", title: pageName(path) } });
}

/** The page jumps a find hit, a person and a chat each take. */
export function mailTargets({
  closeMode,
  setView,
  viewOf,
  openChat,
  showThread,
  lone,
  chatWith,
}: {
  closeMode: () => void;
  setView: (view: MailView) => void;
  viewOf: (chat: string) => MailView;
  openChat: (key: string, with_: MailParty[]) => void;
  showThread: (next: OpenThread) => void;
  lone: { current: string | null };
  chatWith: (id: string) => string;
}) {
  const toHit = (hit: SearchHit, with_: MailParty[]) => {
    closeMode();
    setView(viewOf(hit.chat));
    openChat(hit.chat, with_);
    showThread({ thread: hit.thread, chat: hit.chat, parties: with_ });
  };
  const toPerson = (party: MailParty) => {
    closeMode();
    setView("inbox");
    openChat(chatWith(party.id), [party]);
    // Picked to write to, so it stays on its threads and the box for a new one.
    lone.current = null;
  };
  const toChat = (row: ChatRow) => {
    closeMode();
    openChat(row.chat, row.with);
  };
  return { toHit, toPerson, toChat };
}
