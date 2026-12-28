/**
 * @jest-environment jsdom
 */

/**
 * A phone's editor holds the note without its front matter, so the page tells
 * it that the note is a meeting's and how long it ran (`{ type: "meeting" }`).
 * It is said before the web view has loaded, like the text, so it has to be
 * among what is sent again on `ready`.
 *
 * SABOTAGE: `meeting` left out of what `ready` resends fails the first test.
 */

import { afterEach, expect, test } from "@jest/globals";
import { transcriptFold } from "../../features/console/files/transcript/extension";
import { connect, createHostBridge, guestStyles, mountGuest, type Wired } from "./fixtures";

const BODY = "# Pricing sync\n\nWe agreed.\n\n## Transcript\n\n**Mara** Yes.\n";

let wired: Wired | null = null;
afterEach(() => {
  wired?.destroy();
  wired = null;
  document.body.replaceChildren();
});

test("told before the page has loaded, the transcript is folded when it does", () => {
  const root = document.body.appendChild(document.createElement("div"));
  let deliver: (raw: string) => void = () => {};
  const host = createHostBridge((raw) => deliver(raw), { onChange: () => {}, onSave: () => {}, onFocus: () => {}, onLinkRequest: () => {} } as never);
  host.setDoc(BODY);
  host.setMeetingLength("32 min");
  const guest = mountGuest(root, { post: (message) => host.receive(JSON.stringify(message)), listen: (handler) => void (deliver = handler), schedule: () => {} }, document.documentElement);
  expect(guest.view.state.field(transcriptFold).section?.length).toBe("32 min");
  expect(root.querySelector('[data-testid="note-transcript"]')?.textContent).toBe("Transcript32 min");
  guest.destroy();
});

test("the next note is not a meeting's, and says so", () => {
  wired = connect({ doc: BODY, editable: true });
  expect(wired.view.state.field(transcriptFold).section).toBeNull();
  wired.host.setMeetingLength("32 min");
  expect(wired.view.state.field(transcriptFold).section).not.toBeNull();
  wired.host.setMeetingLength(null);
  expect(wired.view.state.field(transcriptFold).section).toBeNull();
  expect(wired.changes).toEqual([]);
});

test("the page's own styles have the row", () => {
  expect(guestStyles()).toContain(".cm-transcript");
});
