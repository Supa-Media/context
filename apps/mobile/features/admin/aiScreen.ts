/**
 * What every screen of the AI tab is handed by `./AiSection`: the catalog of
 * `@context-lc ai/` and the ways out (another
 * place, a reload after a save, the note opened in the notes app).
 */

import type { Id } from "@context/convex/_generated/dataModel";
import type { AiCatalog } from "./aiCatalog";
import type { AiPlace } from "./aiPlace";

export interface AiScreenProps {
  workspaceId: Id<"workspaces">;
  catalog: AiCatalog;
  go: (place: AiPlace) => void;
  /** Read the folder again: after a save, a promotion or a new note. */
  reload: () => void;
  openInNotes: (path: string) => void;
  /** Who is signed in, for `promoted_by:` and `made_by:`. */
  me: string;
}
