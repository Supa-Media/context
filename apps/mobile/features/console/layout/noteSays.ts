import type { SyncFacts } from "../../offline/copy";
import { compactSync, type StatusSegment } from "../files/status";
import type { ConsoleMember } from "../members/members";

/**
 * The one line of words the bar over a note may carry (Quiet, 2026-12-22), or `null` when there is nothing to know.
 *
 * Where the note's text stands with the server outranks what this person may do with it: "Offline" is something that
 * changed, and "View only" is not. The state is `compactSync`'s, so the bar, the status strip and the sheet behind the
 * phone's word cannot disagree about when to say it.
 */
export interface NoteSay {
  text: string;
  /** `quiet` is a fact and draws no mark. */
  tone: "quiet" | "warn" | "crit";
  /** The rest of the sentence, where there is width for it. */
  detail?: string;
  /** Every fact behind the words, for a screen reader. */
  label?: string;
}

export function noteSays({
  sync,
  save,
  canEdit,
  readOnly,
  owner,
  wide,
}: {
  sync: SyncFacts | undefined;
  /** The open note's `saveChip`, or `null`. */
  save: StatusSegment | null;
  canEdit: boolean;
  readOnly: boolean;
  /** Who can let this person edit, when we know their name. */
  owner: string | null;
  /** A pointer layout, with room for a whole sentence. */
  wide: boolean;
}): NoteSay | null {
  const state = compactSync(sync === undefined ? undefined : { ...sync, older: 0 }, save);
  if (state !== null) {
    const offline = sync?.reachability === "offline";
    return {
      text: state.text,
      tone: state.tone,
      label: state.label,
      ...(wide && offline && state.tone === "warn" ? { detail: sync.durable ? SAVED_HERE : KEEP_OPEN } : {}),
    };
  }
  if (canEdit && !readOnly) return null;
  if (!wide) return { text: "View only", tone: "quiet" };
  return { text: !canEdit && owner !== null ? `You can read this. ${owner} can let you edit.` : "You can read this.", tone: "quiet" };
}

const SAVED_HERE = "Saved on this device; syncs when you're back.";
const KEEP_OPEN = "Kept until you close this; syncs when you're back.";

/** The name of whoever can let this person edit: the workspace's owner, when its member list says who that is. */
export function ownerNameOf(members: readonly ConsoleMember[] | undefined): string | null {
  // A console still loading, or a page with no workspace behind it, has no member list to read.
  const owner = members?.find((member) => member.isOwner === true) ?? members?.find((member) => member.role === "owner");
  if (owner === undefined || owner.isMe) return null;
  const name = owner.name?.trim() ?? "";
  return name !== "" ? name : owner.handle !== undefined ? `@${owner.handle}` : null;
}
