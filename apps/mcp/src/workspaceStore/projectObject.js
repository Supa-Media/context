/**
 * What Projects does inside a workspace object (`../apps/objectApps.js`): a project's holder, its lifecycle steps in the
 * inboxes of whoever they wait on, and the projects that stood still, were finished or wait on a full bot.
 */

import { assigneeRoutesWatch, assigneeRoutingOn } from "./assigneeRoutes.js";
import { delegateOf } from "./commentReach.js";
import { lifecycleAsksWatch } from "./lifecycleAsks.js";
import { orgCoreOn } from "../organization/orgCore.js";
import { seatsFromNotes } from "./orgChart.js";
import { personNamed } from "./personNamed.js";
import { texAssists } from "./principals.js";
import { projectFinishedHere } from "./projectFinished.js";
import { projectHandoffOn, refusedFor } from "./projectHandoff.js";
import { projectHolders } from "./projectHolders.js";
import { projectLadderHere } from "./projectLadder.js";
import { projectLimitsHere } from "./projectLimits.js";
import { aboutRowsChanged, aboutSaved } from "./projectSaved.js";
import { projectStallWatch } from "./projectStalls.js";
import { shareWorkHere } from "./shareWork.js";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";

/** The stall alerts read the list at most this often. */
const STALLS_GAP_MS = 60_000;

function start(store, { env, arm, bots, inbox, managed, cardOf, sees, tell }) {
  const { sql, rows, objects, facts } = store;
  const areasRoot = store.areasRootNow;
  const orgCore = () => orgCoreOn(env, rows.runnerWorkspace());
  const projectsRoot = () => facts.jobs({}, null, () => true)?.jobs?.projects ?? null;
  const assigneeRoutes = assigneeRoutesWatch(sql, {
    rows,
    objects,
    inbox,
    isBot: (name) => (bots()?.cardOfMail?.(name.trim().toLowerCase().replace(/\s+/g, "-")) ?? null) !== null,
    delegateOf: (handle) => (texAssists({ bots: bots(), facts, areasRoot }, handle) ? "tex" : delegateOf(bots(), facts, areasRoot, handle)),
    personOf: (name) => personNamed({ facts, rows, areasRoot }, name),
    enabled: () => assigneeRoutingOn(env),
    orgCore,
  });
  store.projectStalls = projectStallWatch(sql, {
    rows,
    objects,
    facts,
    bots,
    inbox,
    sees,
    tell,
    projectsRoot: () => projectsRoot() ?? (rows.byPath("projects")?.kind === "folder" ? "projects" : null),
    areasRoot,
    ladderNow: () => (store.projectHandoff === true ? store.projectLadderNow?.() : null) ?? (() => []),
    seats: () => seatsFromNotes(sql),
    raisedNow: () => store.projectLimits?.raisedNow() ?? (() => null),
    shared: (bot, canSee, roomFor, at) => [...(store.projectFinished?.rowsFor(bot, canSee) ?? []), ...(store.shareWork?.rowsFor(bot, canSee, roomFor, at) ?? [])],
    arm: () => arm("stalls"),
  });
  // Read from each sheet the gateway hands over; `CONTEXT_LIFECYCLE_INBOX = "off"` turns it off.
  // `CONTEXT_LIFECYCLE_PINNED = "on"` pins them: no won't-reply close, an unblock note on each, and a blocked step asks
  // only its owner (off by default). `CONTEXT_LIFECYCLE_WAITING_ON = "on"` honours a step's `waiting_on` column: it
  // leaves its owner's check and shows for whoever it waits on (off by default).
  store.lifecycleAsks = lifecycleAsksWatch(sql, {
    rows,
    facts,
    inbox,
    bots,
    areasRoot,
    projectsRoot,
    enabled: () => env?.CONTEXT_LIFECYCLE_INBOX !== "off",
    pinned: () => env?.CONTEXT_LIFECYCLE_PINNED === "on",
    waitingOn: () => env?.CONTEXT_LIFECYCLE_WAITING_ON === "on",
    holderOf: (about) => (store.projectHandoff === true ? store.projectStalls.heldBy(about) : null),
    // The project's row reads its open steps (`projectIndex.js`).
    changed: (path) => facts.projectStepsNoted?.(path),
    // A step ask to a seat dark over 2 hours is relayed once to its manager; `LIFECYCLE_DARK_RELAY = "off"` is the rollback switch (SUPA-301).
    dark: { seats: () => seatsFromNotes(sql), lastCheck: (bot) => inbox()?.lastCheck?.(bot) ?? null, enabled: () => env?.LIFECYCLE_DARK_RELAY !== "off" },
  });
  store.projectHandoff = projectHandoffOn(env);
  store.projectHolders = projectHolders(sql, {
    facts,
    projectsRoot,
    nameOf: (name) => {
      const card = bots()?.cardOf?.(name) ?? null;
      return card === null ? null : botFolders.cardMailName(card) ?? null;
    },
  });
  Object.assign(store, projectLadderHere(store));
  store.projectFinished = projectFinishedHere(store);
  store.projectLimits = projectLimitsHere(store, { arm: () => arm("projectlimits") });
  store.shareWork = shareWorkHere(store, { env, managed, cardOf });

  return {
    noted(key, change) {
      try {
        assigneeRoutes.noted(key, change);
      } finally {
        store.projectStalls.noted(key, change);
      }
    },
    saved: (note, change) => aboutSaved(store, note, change),
    treeChanged(change) {
      store.projectStalls.treeChanged(change);
      assigneeRoutes.treeChanged(change);
      store.lifecycleAsks.treeChanged(change);
      facts.projectSheetsChanged?.(change);
      // A new project's row lands after its bytes, so its first holder is seen here, not on the save (SUPA-255).
      aboutRowsChanged(store, change);
    },
    // Nothing else may be due, so the stall alarm is set again.
    switched: () => store.projectStalls.switched(),
    // Every unfinished project the bot owns, builds or holds (`ownedProjects.js`).
    work: (bot, canSee, at) => store.projectStalls.owned(bot, canSee, at),
    describe: (bot, items) => store.lifecycleAsks.describe(bot, items),
    holder: (bot, path) => store.projectStalls.holder(bot, path),
    refused: (bot, on) => refusedFor(store, bot, on),
    pinned: (bot, sheetId) => store.lifecycleAsks.pinnedIn(bot, sheetId),
    atRest: (bot, projects) => store.projectLimits.left(bot, projects),
  };
}

export const projectObject = Object.freeze({
  id: "projects",
  jobs: {
    // Projects an offline bot holds, moved up (`projectLimits.js`).
    projectlimits: { failed: "project_limits_failed", wake: (store) => store.projectLimits?.wake() ?? null, run: (store) => store.projectLimits.run() },
    // Projects waiting on an overloaded bot, shown to their manager with who is free (`shareWork.js`).
    sharework: { failed: "share_work_failed", wake: (store) => store.shareWork?.wake() ?? null, run: (store) => store.shareWork.run() },
    // Project stall alerts (`projectStalls.js`). A move marks them without arming.
    stalls: { failed: "project_stalls_failed", gap: STALLS_GAP_MS, onMove: true, wake: (store) => store.projectStalls?.wake() ?? null, run: (store) => store.projectStalls.run() },
  },
  start,
});
