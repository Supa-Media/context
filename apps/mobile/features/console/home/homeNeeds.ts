import { answered, unanswered, type Need } from "@context/sdk/page";
import type { HomePin, HomeRecent } from "./homeModel";
import type { InboxActivity } from "./inboxModel";
import type { HomePlaces } from "./useHomePlaces";
import type { HomeSource } from "./useHomeSource";

const NO_ENTRIES: readonly InboxActivity[] = [];

/** Whether Recent says this person wrote anything here. */
const wroteIn = (recents: readonly HomeRecent[]): boolean => recents.some((recent) => recent.editedAt !== undefined || recent.kind === "edited");

/**
 * What the phone's Home is drawn from, and when each of them counts as in. Each says what to draw when nobody could
 * answer, so a phone with no connection and nothing kept still lists what it has.
 */
export function homeNeeds(
  { pins, recents, settled, checking }: Pick<HomePlaces, "pins" | "recents" | "settled" | "checking">,
  /** Absent where there is no feed, as for a workspace on a Mac. */
  activity: { readonly loaded: boolean; readonly entries: readonly InboxActivity[] } | undefined,
  source: HomeSource,
): { places: Need<{ pins: readonly HomePin[]; recents: readonly HomeRecent[] }>; entries: Need<readonly InboxActivity[]>; source: Need<HomeSource> } {
  const places = { pins, recents };
  const entries = activity?.entries ?? NO_ENTRIES;
  const fed = activity?.loaded ?? true;
  return {
    places: settled ? answered(places, checking) : unanswered(places),
    // With no edit of theirs in Recent, only the feed says whether they wrote anything. Until it does, Home would list everyone's newest.
    entries: fed ? answered(entries) : wroteIn(recents) ? answered(entries, true) : unanswered(entries),
    source: source.settled === false ? unanswered(source) : answered(source),
  };
}
