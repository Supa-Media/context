/**
 * Whether the Rust desktop app may keep a picture of this window.
 *
 * It keeps one so the next launch can show the last screen while the console
 * starts (`apps/desktop-tauri/app/src/picture.rs`). A picture is a copy of
 * whatever is on the screen, so the page says yes only for what is on this
 * computer already, in the open: a saved note, with nothing over it. A folder's
 * page is not one: it can hold a note open at its side, an area's mail and text
 * boxes of its own, none of which this can see.
 *
 * The answer is no until every part of it is known to be yes. A new kind of
 * page is therefore not pictured until somebody adds it here.
 */
export interface OnScreen {
  /** What the address names, once its listing has answered. */
  selected: { kind: string; path: string } | null;
  /** The path being read; the screen is still changing. */
  opening: string | null;
  editor: { path: string | null; encrypted: boolean; status: string };
  /** A chat, an email or a calendar page. */
  comms: boolean;
  /** The right panel is open: Tex, the vault, meetings, a bot. */
  aside: boolean;
}

/** Agent mail is kept as notes in a `mail` folder, which the pages for email and chats do not know about. */
const isMail = (path: string) => /(^|\/)mail\//i.test(path);

export function mayPicture({ selected, opening, editor, comms, aside }: OnScreen): boolean {
  if (selected === null || opening !== null || comms || aside || editor.encrypted) return false;
  if (isMail(selected.path)) return false;
  return selected.kind === "file" && editor.path === selected.path && ["clean", "saved"].includes(editor.status);
}
