/**
 * The person's texts, asked of their own Mac while it is online
 * (docs/decisions/communications/messages-live.md). The Mac reads its own
 * Messages (`apps/desktop-tauri/crates/messages`) and answers with the few texts
 * asked for; nothing of them is kept here.
 *
 * A Mac's records have the backup's shapes, so `tools/texts.js` writes an
 * answer from either the same way. What cannot be answered says why in words
 * for the person, except when no Mac has ever connected: then there is nothing
 * to say about one, and their backup, if they have one, answers as it always has.
 */

import { askMac } from "./macLink.js";

/** The Mac looks for at most 8 seconds, after it woke and answered the knock. */
const TEXTS_WAIT_MS = 20_000;

const WHY = {
  offline: "Their Mac isn't connected right now. It has to be awake, online and running the Context app for its Messages to be read.",
  off: "Reading Messages is switched off in the Context app on their Mac.",
  not_supported: "The Context app on their Mac can't read Messages yet. It needs an update.",
  no_permission: "The Context app on their Mac needs Full Disk Access to read Messages. They can turn it on in System Settings, under Privacy & Security.",
  no_messages: "Messages hasn't been used on their Mac.",
};
const NO_ANSWER = "Their Mac didn't answer just now. Trying again may work.";

const list = (value) => (Array.isArray(value) ? value.filter((each) => each !== null && typeof each === "object") : []);

/**
 * @param {object} store  a store cleared for texts
 * @param {"texts.search" | "texts.list" | "texts.read"} op
 * @param {object} args  without the ones not given
 * @returns {Promise<{answer: object} | {why: string | null}>} `why: null` when no Mac has ever connected
 */
export async function askForTexts(store, op, args) {
  const given = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== null && value !== undefined));
  const asked = await askMac(store, { op, args: given, timeoutMs: TEXTS_WAIT_MS });
  if (!asked.ok) return { why: asked.code === "offline" && !asked.lastSeenAt ? null : WHY[asked.code] ?? NO_ANSWER };
  const value = asked.value ?? {};
  return {
    answer: {
      messages: list(value.messages),
      records: list(value.records),
      chats: list(value.chats),
      chat: value.chat ?? null,
      names: new Map(Object.entries(value.names ?? {}).filter(([, name]) => typeof name === "string")),
      searchedBackTo: typeof value.searchedBackTo === "string" ? value.searchedBackTo : null,
    },
  };
}
