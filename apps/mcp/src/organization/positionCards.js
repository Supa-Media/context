import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { listVisibleNoteKeys } from "../notes/visibleKeys.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { folderEntries } from "../tree/level.js";

const { BOTS_FOLDER, botCardShape } = botFolders;

/**
 * Where each bot position's card is, for the seat settings panel (Supa HQ, Dev2 2026-12-16): `{ [actor]: path }`.
 * A bot position's `actor:` is its card's folder name (`bots/<owner>/<actor>/about.md`, or `bots/<actor>/about.md`).
 * Only cards the caller may see are named, and an actor with two visible cards (two owners' bots of one name) is
 * left out rather than guessed: the panel then says to change how it runs on the Bots page. Paths only; the panel
 * reads the card itself, with its etag, and writes it back like any note.
 */
export async function positionCards({ store, session, positions }) {
  const actors = new Set(positions.filter((p) => p.kind === "bot" && p.actor).map((p) => p.actor));
  if (!actors.size || !hasScope(session, SCOPE_READ)) return {};
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return {};
  // Only the `about.md` notes: a bot's folder holds its mail and routines too, thousands of files beside a few dozen cards.
  const objects = await folderEntries(store, BOTS_FOLDER, { only: "abouts" });
  const keys = await listVisibleNoteKeys(
    { list: async () => ({ objects, truncated: false }) },
    session.scope ?? "team",
    privacy.rules,
    privacy.overrides,
    BOTS_FOLDER,
    (path) => botCardShape(path, BOTS_FOLDER) !== null,
  );
  const found = new Map();
  for (const { key } of keys) {
    const shape = botCardShape(key, BOTS_FOLDER);
    if (!shape || !actors.has(shape.slug)) continue;
    found.set(shape.slug, found.has(shape.slug) ? null : key);
  }
  return Object.fromEntries([...found].filter(([, path]) => path !== null));
}
