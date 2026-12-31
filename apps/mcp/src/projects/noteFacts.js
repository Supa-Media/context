/**
 * What Projects answers when one of the gateway's own tools asks about a note (`apps/notes.js`): the note a project's id
 * names, why a project's note is never copied, the columns a lifecycle needs before its rows change, a lifecycle as the
 * index keeps it, and its sections of orient's health.
 */
import { seesAs } from "../apps/callerSees.js";
import { noInboxWords } from "../../../../packages/projects/object/lifecycleAsks.js";
import { readDeclared } from "../../../../packages/sdk/sheets.js";
import { lifecycleSheet } from "../../../../packages/projects/lifecycleSheet.js";
import { drawnRows, drawnSheet } from "../../../../packages/projects/object/projectSheets.js";
import { projectsMissingFields, withLifecycleColumns } from "./lifecycleOnCreate.js";
import { sweepLifecycles } from "./lifecycleSweep.js";
import { projectPathForId, projectRootsOf } from "./projectIds.js";
import { projectIdIn } from "./projectPaths.js";

export { projectPathForId as noteForId, withLifecycleColumns as sheetForRows };

/** A lifecycle as either copy of it tells the List (`object/projectSheets.js`): its own, or the row index's, of a sheet it leaves no row out of. */
export function indexedSheet(text) {
  const { rows, bad, missing, whole } = readDeclared(lifecycleSheet, text);
  return [drawnSheet(text), ...(whole && bad.length + missing.length === 0 ? [drawnRows(rows)] : [])];
}

/** A bot's steps are in its queue when it reads it. */
export const beforeCheckIn = (store) => sweepLifecycles(store);

/** The copy would hold the id too, and a project has one note. */
export const copyProblem = (text) => (projectIdIn(text) === null ? null : "it is a project's own note, and its copy would hold the same id");

/** Projects the caller may see that leave out owner, priority or builder (SUPA-191, `lifecycleOnCreate.js`). */
async function projectFieldsSection(store, scope, rules, overrides) {
  const found = await projectsMissingFields(store, { roots: await projectRootsOf(store), sees: seesAs({ scope, rules, overrides }).sees });
  if (found.length === 0) return null;
  const SHOWN = 40;
  const lines = found.slice(0, SHOWN).map(({ path, missing }) => `- ${path}: no ${missing.join(", ")}`);
  if (found.length > SHOWN) lines.push(`- (+${found.length - SHOWN} more projects)`);
  return (
    "## Projects missing owner, priority or builder\n" +
    "Every project names an owner, a priority (P0 to P4) and a builder in its front matter. These leave one out:\n" +
    lines.join("\n")
  );
}

/** Open lifecycle steps that wait on a name with no inbox (`packages/projects/object/lifecycleAsks.js`), in sheets the caller may open. */
async function lifecycleInboxSection(store) {
  const found = (await store?.objectBots?.lifecycleUnknown?.()) ?? [];
  if (found.length === 0) return null;
  const SHOWN = 40;
  const lines = found.slice(0, SHOWN).map(({ path, stepName, name }) => `- ${path}, step ${JSON.stringify(stepName)}: ${noInboxWords(name)}`);
  if (found.length > SHOWN) lines.push(`- (+${found.length - SHOWN} more)`);
  return (
    "## Lifecycle steps nobody receives\n" +
    "An open step reaches its owner and approvers through their inboxes: a bot by its card, a person through their executive assistant. These names reach none, so fix the name in the sheet or give the person a card whose delegate: line names their executive assistant:\n" +
    lines.join("\n")
  );
}

export const healthSections = [projectFieldsSection, lifecycleInboxSection];
