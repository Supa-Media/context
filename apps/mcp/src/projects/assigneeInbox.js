/**
 * A project may only be given to somebody with a mailbox (SUPA-473; Seyi, 2026-12-26: "we have to make sure they can only
 * choose assignees with a mailbox"). A bot that couldn't finish a project passed it to a Claude project's thread, which
 * no mail reaches, so nobody saw it. A save of a project's front note through a tool is refused when its `assignee:` is
 * new or changed and that name reaches no inbox: no bot with a card, and no person with an assistant.
 *
 * A project that already named somebody with none still saves (`projectLimits.js` moves it up after a quiet day), and so
 * does a finished one, or one that names nobody. The names are judged where a lifecycle step's owner is
 * (`lifecycleOwners.js`, the workspace object's `unreached`), and where that can't answer nothing is refused. A person
 * typing in the app is not stopped mid-word.
 */
import { noteProperties } from "../lists/properties.js";
import { assigneeOf, isFinished } from "../workspaceStore/ownedProjects.js";
import { lifecycleOwnerProblem } from "./lifecycleOwners.js";
import { DEFAULT_PROJECT_ROOTS, PROJECT_ID_KEY, isProjectId, projectPlace } from "./projectPaths.js";

/** The name `next` newly gives the project at `path` to, or null when its holder is the one it had, or nobody. */
export function newAssignee(path, previous, next) {
  if (typeof next !== "string" || !/^assignee\s*:/im.test(next)) return null;
  const props = noteProperties(next);
  const isProject = isProjectId(props?.[PROJECT_ID_KEY]) || projectPlace(path, DEFAULT_PROJECT_ROOTS) !== null;
  if (!isProject || isFinished(props?.status)) return null;
  const name = assigneeOf(props);
  return name === null || (typeof previous === "string" && assigneeOf(noteProperties(previous)) === name) ? null : name;
}

/** Whether `name` reaches no inbox here. False where that can't be told. */
export async function hasNoInbox(store, name) {
  if (typeof store?.objectBots?.lifecycleUnreached !== "function") return false;
  const lost = await store.objectBots.lifecycleUnreached([name]);
  return Array.isArray(lost) && lost.length > 0;
}

/** Why saving `next` over `previous` would leave work with somebody no mail reaches, or null: a project's holder, or a lifecycle step's owner. */
export async function noInboxProblem(store, path, previous, next, { sheet = false } = {}) {
  if (sheet) {
    const unreached = store.objectBots?.lifecycleUnreached;
    return typeof unreached === "function" ? await lifecycleOwnerProblem(path, previous, next, (names) => store.objectBots.lifecycleUnreached(names)) : null;
  }
  const name = newAssignee(path, previous, next);
  if (name === null || !(await hasNoInbox(store, name))) return null;
  return `nothing was written: assignee ${name} has no mailbox here, so nobody would see this project. Set assignee to a bot with a card and mail here, or a person whose assistant has one, and ask to what they do next, then save again. A Claude project, a thread or an outside session has none: if one is working on it, name the bot that will carry it on. orient { about: "roster" } lists the bots.`;
}
