/**
 * The flag that moves a share link's note lookup and the share dialog's access list off Convex's tree copy and onto
 * the workspace object (`packages/shared/src/texShared/flags.cjs`). Its own file so a query can read it without
 * pulling in the object client.
 */
export const SHARE_CARDS_IN_OBJECTS_FLAG = "files.share-cards-in-objects";
