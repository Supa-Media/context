/**
 * What Projects answers when one of the gateway's own tools asks about a note (`apps/notes.js`): the note a project's id
 * names, why a project's note is never copied, the columns a lifecycle needs before its rows change, a lifecycle as the
 * index keeps it, and its sections of orient's health.
 */
import { seesAs } from "../apps/callerSees.js";
import { handOverUnread } from "../apps/unreadSheets.js";
import { missingFieldsSection, noInboxSection } from "../../../../packages/projects/health.js";
import { unreadLifecycles } from "../../../../packages/projects/unreadLifecycles.js";
import { projectsMissingFields } from "./lifecycleOnCreate.js";
import { projectRootsOf } from "./projectIds.js";

export { projectPathForId as noteForId } from "./projectIds.js";
export { withLifecycleColumns as sheetForRows } from "./lifecycleOnCreate.js";
export { indexedSheet } from "../../../../packages/projects/indexedSheet.js";
export { copyProblem } from "../../../../packages/projects/rules/projectPlace.js";

/** A bot's steps are in its queue when it reads it. */
export const beforeCheckIn = (store) => handOverUnread(store, unreadLifecycles);

export const healthSections = [
  async (store, scope, rules, overrides) =>
    missingFieldsSection(await projectsMissingFields(store, { roots: await projectRootsOf(store), sees: seesAs({ scope, rules, overrides }).sees })),
  // The object lists only sheets the caller may open.
  async (store) => noInboxSection((await store?.objectBots?.lifecycleUnknown?.()) ?? []),
];
