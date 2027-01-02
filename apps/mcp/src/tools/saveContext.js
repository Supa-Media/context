/** `save_context` — an agent session archived where the front page says. */

import {
  CHAT_HISTORY_CONTENT_BYTE_CAP,
  formatChatArchive,
  PLATFORM_SLUG,
  uniqueSessionPath,
} from "./sessionArchive.js";
import { clearExactVisibilityIfAbsent } from "../moves/objects.js";
import { defaultSessionFolder, visibilityOf } from "../privacy/engine.js";
import { inboxPath } from "../communications/inboxFolders.js";
import { normalizeVisibility } from "../notes/format.js";
import { persistExactVisibility } from "../privacy/state.js";
import { readSaveProcedure } from "../orient/frontPage.js";
import { recordChange } from "../activity/record.js";
import { toolError, toolText, writePermissionError } from "./results.js";

export async function toolSaveContext(store, scope, rules, overrides, args) {
  const platform = typeof args.platform === "string" ? args.platform.trim().toLowerCase() : "";
  if (!PLATFORM_SLUG.test(platform)) {
    return toolError(
      "platform must be a short lower-case name for the client, e.g. chatgpt, claude, codex, cursor; pass one like those"
    );
  }
  // `history` is what the tool was called when it only took transcripts;
  // `content` is what it takes now, which is whatever mattered. Both are
  // accepted, because a client holding a cached tool list is still sending the
  // old name and losing somebody's session over a rename would be indefensible.
  const body = typeof args.content === "string" ? args.content : args.history;
  args = { ...args, history: body };
  if (typeof body !== "string" || !body.trim()) {
    return toolError("content must be a non-empty string: pass the session's text");
  }
  const byteLength = new TextEncoder().encode(body).byteLength;
  if (byteLength > CHAT_HISTORY_CONTENT_BYTE_CAP) {
    return toolError(`content exceeds ${CHAT_HISTORY_CONTENT_BYTE_CAP} bytes; save a summary instead, with completeness summary`);
  }
  const completeness = args.completeness || "available-context";
  if (!["full-visible-transcript", "available-context", "summary"].includes(completeness)) {
    return toolError("completeness must be full-visible-transcript, available-context, or summary; pass one of those");
  }
  // Archive-only compatibility for clients that cached the former enum.
  const visibility = args.visibility === "public" ? "team" : normalizeVisibility(args.visibility || scope);
  if (!["private", "team"].includes(visibility)) {
    return toolError("visibility must be private or team; pass one of those");
  }
  if (scope === "private" && visibility === "team" && args.confirm_team_publish !== true) {
    return toolError(
      "confirmation required: archiving this conversation at team visibility makes it readable by every team-access connection. Retry with confirm_team_publish=true only after explicit user approval."
    );
  }

  const at = new Date().toISOString();
  // The user's own procedure decides where this lands. Read per call rather
  // than cached: they may have edited `index.md` in Obsidian a minute ago, and
  // a stale destination writes somewhere they have stopped using.
  // The fallback names the Inbox by its default name; it goes to the folder doing that job.
  // Both asked at once: each is a round trip, and a save is on the agent's way out.
  const [procedure, fallback] = await Promise.all([
    readSaveProcedure(store, scope, rules, overrides),
    inboxPath(store, defaultSessionFolder(rules)),
  ]);
  const folder = procedure?.destination || fallback;
  const path = await uniqueSessionPath(store, platform, at, folder);
  const content = formatChatArchive({
    platform,
    history: args.history,
    completeness,
    visibility,
    title: typeof args.title === "string" ? args.title : "",
    sessionId: typeof args.session_id === "string" ? args.session_id : "",
    at,
  });

  // A team connection cannot write a private note, so it cannot file a private
  // archive either. It used to queue one for an owner to approve; proposals
  // were removed on 2026-11-03 (`docs/decisions/gateway-protocol.md`).
  if (scope === "team" && visibility === "private") {
    return toolError(
      "permission denied: a team connection cannot save a private chat archive. " +
        "Save it with visibility team, or save it from a personal connection."
    );
  }

  // A team connection may not archive into a private-default subtree.
  //
  // `write_note` refuses exactly this (`scope === "team" && !existing &&
  // inheritedVisibility !== "team"`), and the two tools were disagreeing about
  // the same write surface: `archive_chat` never consulted the folder default,
  // so a team connection could create notes under a `4-archive/chat-history/`
  // tree the owner had deliberately made private, and stamp a team override
  // onto them. It discloses nothing — the content is the caller's own — but it
  // silently overrides an owner's folder rule and contradicts what `scope_info`
  // advertises as the write surface.
  if (scope === "team" && visibilityOf(path, rules) !== "team") {
    return writePermissionError("archive destination");
  }

  // Private is a narrowing and must be present before the bytes. Team is a
  // widening relative to an inherited private folder, so publish it only
  // after this request has atomically created the note.
  if (visibility !== "team") {
    await persistExactVisibility(store, path, visibility, rules);
  }
  let put;
  try {
    // The archive's tier, so the workspace object may adopt it first (`store/objectLookup.js` adopt), as `write_note`'s.
    put = await store.put(path, content, { onlyIf: { absent: true }, tier: visibility });
  } catch (error) {
    await clearExactVisibilityIfAbsent(store, path).catch(() => {});
    throw error;
  }
  if (!put) {
    await clearExactVisibilityIfAbsent(store, path).catch(() => {});
    return toolError("conflict: archive path was created concurrently; retry");
  }
  // A folder that is the team's already gives the note its tier, and only an owner may clear a row's own setting: asked
  // for anyway, an editor was told the archive's visibility could not be recorded when it was right all along.
  if (visibility === "team" && visibilityOf(path, rules) !== "team") {
    try {
      await persistExactVisibility(store, path, "team", rules);
    } catch {
      return toolError(
        "archive was saved, but its team visibility could not be recorded; ask the owner to repair the destination rule",
      );
    }
  }
  await recordChange(store, "save_context", scope, [path], {
    platform,
    visibility,
    completeness,
    content_bytes: byteLength,
    etag: put.etag,
    team_visible: visibility === "team",
  });
  return toolText(
    `saved: ${path}\nvisibility: ${visibility}\ncompleteness: ${completeness}\netag: ${put.etag}` +
      // Say which of the two happened. A tool that silently guesses a folder
      // and a tool that followed an instruction look identical in their output,
      // and only one of them is something the user might want to correct.
      (procedure?.destination
        ? `\ndestination: from this context's own save procedure in index.md`
        : `\ndestination: assumed — set one by adding a "## Save context" section to index.md ` +
          `with a line reading "destination: <folder>"`) +
      (procedure?.text ? `\n\nTheir procedure also says:\n${procedure.text}` : "")
  );
}
