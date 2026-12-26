/**
 * A save into a bot's own private folder by its own run (`docs/decisions/privacy-and-sharing/bots-own-folder.md`): its
 * mail, its memory, its transcripts. It is let through where a team connection is refused, and what it writes stays
 * private: only the bot's person can share a note kept there.
 */
import { effectiveVisibility, inOwnFolder, readerNamesOf } from "../../privacy/engine.js";
import { toolError } from "../results.js";
import { SHARE_REQUESTS } from "./writeSpeculation.js";

/**
 * `{ownPrivate, refusal}`: whether `path` is such a note for this caller, and the refusal of the tier or link it asks
 * for: one that would publish such a note, or a private note anywhere else from a team connection.
 */
export function ownFolderSave(scope, rules, overrides, path, { requested, share }) {
  const ownPrivate = scope === "team" && inOwnFolder(path, readerNamesOf(rules)) && effectiveVisibility(path, rules, overrides) === "private";
  if (ownPrivate && (requested === "team" || SHARE_REQUESTS.has(share))) {
    return { ownPrivate, refusal: toolError("permission denied: this note is private in this bot's own folder, and only its person can share it. Save it without visibility or share.") };
  }
  if (scope === "team" && !ownPrivate && requested && requested !== "team") {
    return { ownPrivate, refusal: toolError("permission denied: a team connection cannot create or change private content; use a personal connection") };
  }
  return { ownPrivate, refusal: null };
}
