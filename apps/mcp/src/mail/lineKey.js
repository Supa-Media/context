/**
 * Which mail line this is, for Tex in mail (`http/mailRunDoor.js`): a digest of the line as the note's parser reads it,
 *
 * its time, sender, app, recipient and words. The control plane keeps it for the lines a Tex mailbox's own person sent,
 * never the words.
 */

/** @param {{ at: string, from: string, app?: string | null, to: string, text: string }} event a `mail.cjs` `parseMail` line */
export async function lineKey(event) {
  const value = JSON.stringify([event.at, event.from, event.app ?? null, event.to, event.text]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
