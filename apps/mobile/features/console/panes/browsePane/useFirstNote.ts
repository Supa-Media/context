import { useEffect } from "react";
import { useMessages } from "../../../messages/MessagesProvider";
import { accountAnswer } from "../../../messages/rules";
import { usePhoneShell } from "../../phoneShell/PhoneShellContext";
import { useTrashRoute } from "../../trash/TrashRouteContext";
import { useVaultRoute } from "../../vault/route";
import type { FileBrowser } from "../../files/browser";
import type { ConsoleData, selectedContext } from "../../types";

/** The one starter note (`starterNotes.cjs`, whose module stays out of the first load); `firstNote.test.ts` holds them equal. */
export const FIRST_NOTE = "Start here.md";

/** Older than this, a "Start here" is somebody's note rather than a new person's first page. */
export const FIRST_NOTE_DAYS = 7;

/**
 * A new person's workspace opens on "Start here" (Dev2, 2026-12-30: *"the app doesn't start off with it opened?"*).
 *
 * Once for each workspace, kept on the account (`first-note`), so a reload or another device does not open it again.
 * It waits for the note to be in the sidebar, since setup takes a few seconds, and steps aside for whatever the
 * person or the address opened first. On a phone it waits while a drawer or Profile is over the page.
 */
export function useFirstNote({
  data,
  files,
  current,
  pageOpen,
}: {
  data: ConsoleData;
  files: FileBrowser;
  current: ReturnType<typeof selectedContext>;
  /** A page is over the notes (Mail, the map, a meeting), or the address names a note. */
  pageOpen: boolean;
}): void {
  const { reads, mark } = useMessages();
  const workspaceId = files.contextId;
  const note = files.listings[""]?.entries.find((entry) => entry.kind === "file" && entry.path === FIRST_NOTE);
  const due =
    workspaceId !== null &&
    workspaceId === data.selectedContextId &&
    data.demo !== true &&
    data.visitor === undefined &&
    current?.kind === "personal" &&
    current.role === "owner" &&
    note?.createdAt !== undefined &&
    Date.now() - note.createdAt < FIRST_NOTE_DAYS * 24 * 60 * 60 * 1000 &&
    // `undefined` while the account has not answered, "unavailable" where there is none to ask.
    accountAnswer(reads, "first-note", workspaceId, null, Date.now()) === false;
  const covered = usePhoneShell()?.covered === true;
  const trash = useTrashRoute()?.open === true;
  const vault = useVaultRoute()?.open === true;
  const busy = pageOpen || trash || vault || files.selectedPath !== null || files.opening !== null;

  useEffect(() => {
    if (!due || workspaceId === null) return;
    const key = workspaceId;
    if (answered.has(key)) return;
    if (!busy && covered) return;
    // Something else is open: that is the person's first page, and closing it must not bring this one up.
    if (!busy && !files.select(FIRST_NOTE)) return;
    answered.add(key);
    mark({ message: "first-note", workspaceId: key });
  }, [due, busy, covered, workspaceId, files, mark]);
}

/** Answered in this visit, while the account's own answer is on its way back or could not be saved. */
const answered = new Set<string>();
