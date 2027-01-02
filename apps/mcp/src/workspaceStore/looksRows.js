/**
 * A workspace's looks: the icons people gave its folders and notes, and the names of its own emoji. This object is
 * their only owner (SUPA-93; `docs/decisions/app-and-console/looks-in-objects.md`). They were rows in the control plane
 * from 2026-10-14; those are carried here once, and read by nobody after.
 *
 * One row holds both maps, because every reader wants one map whole. An emoji's picture stays in the files bucket; only
 * its name and the leaf it is under are here. `version` moves with every change to the icons, and `filed` is the version
 * last written to `.context/folder-icons.json` (`looksFile.js`), which is a copy nothing reads back.
 *
 * Nothing here judges a reader: an icon's path may name a private folder. The control plane asks through the door and
 * filters by the workspace's rules (`apps/convex/functions/folderIcons.ts`), as it does for the unjudged rows.
 */

import { iconsAfterDelete, iconsAfterMove, parseFolderIcons, serializeFolderIcons } from "../../../../packages/shared/src/folderIcons.cjs";
import { HOMES } from "./api.js";
import { WorkspaceRowRefused } from "./rows.js";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_looks (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, filed INTEGER NOT NULL, icons TEXT NOT NULL, emoji TEXT NOT NULL)`,
];

/** Names one workspace may hold: far past any workspace's. */
export const MAX_EMOJI = 4_000;
/** Moves one call carries. */
export const MAX_ICON_MOVES = 5_000;
const EMOJI_LEAF = /^emoji-([a-z0-9][a-z0-9_-]{0,63})\.(?:png|jpg|gif|webp)$/;

/** The icons in `icons` the file's own parse would keep. */
const cleanIcons = (icons) => parseFolderIcons(serializeFolderIcons(icons));

/** `name: leaf` for the emoji whose leaf is that name's own picture, and nothing else in the image store. */
function cleanEmoji(emoji) {
  const kept = {};
  for (const [name, leaf] of Object.entries(emoji ?? {}).slice(0, MAX_EMOJI)) {
    if (typeof leaf === "string" && EMOJI_LEAF.exec(leaf)?.[1] === name) kept[name] = leaf;
  }
  return kept;
}

const isMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isPath = (value) => typeof value === "string" && value !== "" && value.length <= 1024;

/** The looks half of a workspace object. `sql` is the object's SQLite. */
export function workspaceLooks(sql) {
  for (const statement of SCHEMA) sql.exec(statement);

  function held() {
    const [row] = sql.exec("SELECT version, filed, icons, emoji FROM ws_looks WHERE id = 1").toArray();
    if (row === undefined) return null;
    return { version: Number(row.version), filed: Number(row.filed), icons: JSON.parse(String(row.icons)), emoji: JSON.parse(String(row.emoji)) };
  }

  function keep({ version, filed, icons, emoji }) {
    sql.exec(
      `INSERT INTO ws_looks (id, version, filed, icons, emoji) VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET version = excluded.version, filed = excluded.filed, icons = excluded.icons, emoji = excluded.emoji`,
      version, filed, JSON.stringify(icons), JSON.stringify(emoji),
    );
  }

  /** Each change answers the map it leaves, or null where it leaves it as it was. */
  const ICONS = {
    icon: ({ path, icon }, icons) => {
      if (!isPath(path) || (icon !== null && typeof icon !== "string")) throw new WorkspaceRowRefused("an icon names its path");
      if (icon === null) {
        if (!Object.hasOwn(icons, path)) return null;
        const { [path]: _gone, ...rest } = icons;
        return rest;
      }
      return icons[path] === icon ? null : { ...icons, [path]: icon };
    },
    moved: ({ moves }, icons) => {
      if (!Array.isArray(moves) || moves.length > MAX_ICON_MOVES || moves.some((move) => !isPath(move?.from) || !isPath(move?.to))) throw new WorkspaceRowRefused("icons follow a list of moves");
      // Each move is applied to what the one before left; null only where none carried an icon.
      let next = null;
      for (const { from, to } of moves) next = iconsAfterMove(next ?? icons, from, to) ?? next;
      return next;
    },
    dropped: ({ path }, icons) => {
      if (!isPath(path)) throw new WorkspaceRowRefused("a dropped icon names its path");
      return iconsAfterDelete(icons, path);
    },
  };

  function changeEmoji({ name, leaf }, emoji) {
    if (typeof name !== "string" || (leaf !== null && typeof leaf !== "string")) throw new WorkspaceRowRefused("an emoji has a name");
    if (leaf === null) {
      if (!Object.hasOwn(emoji, name)) return null;
      const { [name]: _gone, ...rest } = emoji;
      return rest;
    }
    if (EMOJI_LEAF.exec(leaf)?.[1] !== name) throw new WorkspaceRowRefused("an emoji's picture is its own");
    if (!Object.hasOwn(emoji, name) && Object.keys(emoji).length >= MAX_EMOJI) throw new WorkspaceRowRefused("too many emoji");
    return emoji[name] === leaf ? null : { ...emoji, [name]: leaf };
  }

  return {
    /** Everything held, or `{carried: false}` before the control plane's rows were brought here. */
    get() {
      const now = held();
      return now === null ? { carried: false } : { carried: true, ...now };
    },

    /** The control plane's rows, once: a second carry changes nothing, so an icon removed here never comes back. */
    carry({ icons, emoji }) {
      if (!isMap(icons) || !isMap(emoji)) throw new WorkspaceRowRefused("looks come as two maps");
      if (held() !== null) return { carried: true, kept: false };
      const clean = cleanIcons(icons);
      // Owed to the file only where there is something to write.
      keep({ version: Object.keys(clean).length > 0 ? 1 : 0, filed: 0, icons: clean, emoji: cleanEmoji(emoji) });
      return { carried: true, kept: true };
    },

    /** One change: `icon`, `moved`, `dropped` or `emoji`. */
    change(fields) {
      const now = held();
      if (now === null) return { carried: false };
      if (fields.kind === "emoji") {
        const emoji = changeEmoji(fields, now.emoji);
        if (emoji !== null) keep({ ...now, emoji });
        return { carried: true, changed: emoji !== null, owed: now.filed < now.version };
      }
      if (!Object.hasOwn(ICONS, fields.kind)) throw new WorkspaceRowRefused("not a change to looks");
      const next = ICONS[fields.kind](fields, now.icons);
      if (next === null) return { carried: true, changed: false, owed: now.filed < now.version };
      const icons = cleanIcons(next);
      // The engine drops what it can't keep: an icon past the most a file holds, or one that isn't one. Said, never silent.
      if (fields.kind === "icon" && Object.keys(icons).length < Object.keys(next).length) throw new WorkspaceRowRefused("that icon can't be kept");
      keep({ ...now, version: now.version + 1, icons });
      return { carried: true, changed: true, owed: true };
    },

    /**
     * The file was written from `version`. `owed` while that is not the newest: a change landed meanwhile, or a slower
     * write put an older file over a newer one.
     */
    filed({ version }) {
      const now = held();
      if (now === null) return { carried: false };
      if (!Number.isSafeInteger(version) || version < 0 || version > now.version) throw new WorkspaceRowRefused("the file was written from a version held here");
      if (version > now.filed) keep({ ...now, filed: version });
      return { carried: true, owed: version < now.version };
    },
  };
}

const ASKS = { "ws.looks.get": "get", "ws.looks.carry": "carry", "ws.looks.change": "change", "ws.looks.filed": "filed" };

/** `ws.looks.*`, or null for another op. Before the notes live here, the object says it holds none. */
export function serveLooks(store, op, fields) {
  if (!Object.hasOwn(ASKS, op)) return null;
  if (!store.looks || store.rows.home() !== HOMES.OBJECT) return { carried: false };
  return store.looks[ASKS[op]](fields);
}
