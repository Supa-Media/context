import type { OwnedArea } from "@context/shared/src/areaBots.cjs";
import type { OwnerSearch } from "../owners";
import type { Card } from "./cards";

/** What a page that draws a holder hands whoever edits them: the people and agents to pick from, their cards, and the way to a bot. */
export interface PanelSeatTools {
  people: OwnerSearch;
  agents: readonly string[];
  isAgent: (owner: string) => boolean;
  cardFor: (holder: string, kind: Card["kind"]) => Card;
  label: (owner: string) => string;
  /** Adds a name to the workspace's agents; absent for somebody who may not. */
  addAgent?: (name: string) => Promise<string | null>;
  /** The workspace's handle, `@supa`, named in a bot's prompt. */
  workspace?: string;
  /** The workspace's id, where a bot's webhook is saved; absent where none can be. */
  workspaceId?: string;
  /** Every area `holder` owns, named in its setup prompt (a bot can own several). */
  ownedAreas?: (holder: string) => readonly OwnedArea[];
  /** Where a holder's card is, named in a bot's prompt so it puts its logo there. */
  cardPath?: (holder: string) => string;
  /** Opens a bot's own page, `bots/<bot>/`, where its setup and health are. */
  openBot?: (holder: string) => void;
  /** Stores a picture (a bot's logo); absent where the reader may not write. */
  storePicture?: (picture: { bytes: ArrayBuffer; contentType: string }) => Promise<{ leaf: string } | { error: string }>;
}
