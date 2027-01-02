/**
 * What Projects does inside a workspace object (`apps/mcp/src/apps/objectApps.js`): a project's holder, its lifecycle steps in the
 * inboxes of whoever they wait on, and the projects that stood still, were finished or wait on a full bot.
 */

import { assigneeRoutesWatch, assigneeRoutingOn } from "./assigneeRoutes.js";
import { lifecycleAsksWatch } from "./lifecycleAsks.js";
import { projectFinishedHere } from "./projectFinished.js";
import { projectHandoffOn, refusedFor } from "./projectHandoff.js";
import { projectHolders } from "./projectHolders.js";
import { projectLadderHere } from "./projectLadder.js";
import { projectLimitsHere } from "./projectLimits.js";
import { aboutRowsChanged, aboutSaved } from "./projectSaved.js";
import { projectsNamed, projectPlaces } from "./projectsNamed.js";
import { projectStallWatch } from "./projectStalls.js";
import { oldTables } from "./oldTables.js";
import { shareWorkHere } from "./shareWork.js";
import { stepMarks } from "./stepMarks.js";
import botFolders from "../../shared/src/botFolders.cjs";

/** The stall alerts read the list at most this often. */
const STALLS_GAP_MS = 60_000;

/** `host` is what the object hands an app (`apps/mcp/src/apps/objectHost.js`). `app` is that, with the parts of Projects beside it. */
function start(host) {
  const app = { ...host };
  const { env, arm, bots, inbox, orgCore, sees, tell, db, rows, noteText, isMail, facts, areasRoot, props, people } = host;
  const switches = db.switches();
  /** Whether Projects is on here. Off asks nobody for anything of a project's, and what its notes say stands. */
  const isOn = () => switches.isOn("projects");
  app.isOn = isOn;
  app.botsOn = () => switches.isOn("bots");
  const projectsRoot = () => facts.jobs({}, null, () => true)?.jobs?.projects ?? null;
  const assigneeRoutes = assigneeRoutesWatch(db, {
    rows,
    noteText,
    isMail,
    inbox,
    isBot: (name) => (bots()?.cardOfMail?.(name.trim().toLowerCase().replace(/\s+/g, "-")) ?? null) !== null,
    delegateOf: people.assistantOf,
    personOf: people.named,
    isOn,
    enabled: () => assigneeRoutingOn(env),
    orgCore,
  });
  app.projectStalls = projectStallWatch(db, {
    rows,
    noteText,
    facts,
    steps: () => app.lifecycleAsks,
    people,
    bots,
    inbox,
    sees,
    tell,
    projectsRoot: () => projectsRoot() ?? (rows.byPath("projects")?.kind === "folder" ? "projects" : null),
    ladderNow: () => (app.projectHandoff === true ? app.projectLadderNow?.() : null) ?? (() => []),
    seats: () => db.seats(),
    raisedNow: () => app.projectLimits?.raisedNow() ?? (() => null),
    shared: (bot, canSee, roomFor, at) => [...(app.projectFinished?.rowsFor(bot, canSee) ?? []), ...(app.shareWork?.rowsFor(bot, canSee, roomFor, at) ?? [])],
    arm: () => arm("stalls"),
  });
  // Read from each sheet the gateway hands over; `CONTEXT_LIFECYCLE_INBOX = "off"` turns it off.
  // `CONTEXT_LIFECYCLE_PINNED = "on"` pins them: no won't-reply close, an unblock note on each, and a blocked step asks
  // only its owner (off by default). `CONTEXT_LIFECYCLE_WAITING_ON = "on"` honours a step's `waiting_on` column: it
  // leaves its owner's check and shows for whoever it waits on (off by default).
  app.oldTables = oldTables({ db, together: host.together });
  app.lifecycleAsks = lifecycleAsksWatch(db, {
    rows,
    props,
    people,
    returned: () => facts.projectsReturned(),
    inbox,
    bots,
    areasRoot,
    projectsRoot,
    enabled: () => env?.CONTEXT_LIFECYCLE_INBOX !== "off" && app.oldTables.gone(),
    isOn,
    pinned: () => env?.CONTEXT_LIFECYCLE_PINNED === "on",
    waitingOn: () => env?.CONTEXT_LIFECYCLE_WAITING_ON === "on",
    holderOf: (about) => (app.projectHandoff === true ? app.projectStalls.heldBy(about) : null),
    sheets: (noteIds) => host.sheetsWhole("lifecycle", noteIds, true),
    // The project's row reads its open steps (`projectIndex.js`).
    changed: (path) => facts.projectStepsNoted?.(path),
    // A step ask to a seat dark over 2 hours is relayed once to its manager; `LIFECYCLE_DARK_RELAY = "off"` is the rollback switch (SUPA-301).
    dark: { seats: () => db.seats(), lastCheck: (bot) => inbox()?.heard?.(bot) ?? null, enabled: () => env?.LIFECYCLE_DARK_RELAY !== "off" },
  });
  // Each sheet's steps are read from its rows in the row index (`projectSheets.js`, `stepsAnswered.js`).
  facts.projectSheetRows?.((noteIds, withRows) => host.sheetsWhole("lifecycle", noteIds, withRows));
  facts.projectStepsFrom?.(app.lifecycleAsks.nextDue);
  app.projectHandoff = projectHandoffOn(env);
  app.projectHolders = projectHolders(db, {
    props,
    projectsRoot,
    nameOf: (name) => {
      const card = bots()?.cardOf?.(name) ?? null;
      return card === null ? null : botFolders.cardMailName(card) ?? null;
    },
  });
  Object.assign(app, projectLadderHere(app));
  app.projectFinished = projectFinishedHere(app);
  app.projectLimits = projectLimitsHere(app);
  app.shareWork = shareWorkHere(app);

  /** Off, whoever was asked before is let go; on, they are asked again. Nothing to do costs a few reads, so each start asks too: Projects may have gone off before this did. */
  function follow() {
    const on = isOn();
    host.together(() => {
      for (const asks of [app.lifecycleAsks, app.projectStalls, assigneeRoutes, app.projectFinished]) on ? asks.askAgain() : asks.letGo();
    });
  }
  try {
    follow();
  } catch (error) {
    // Never in the way of a workspace opening: the next switch or start tries again.
    console.log(JSON.stringify({ event: "projects_let_go_failed", error: String(error?.name ?? "Error") }));
  }

  return {
    app,
    noted(key, change) {
      try {
        assigneeRoutes.noted(key, change);
      } finally {
        app.projectStalls.noted(key, change);
      }
    },
    saved: (note, change) => aboutSaved(app, note, change),
    treeChanged(change) {
      app.projectStalls.treeChanged(change);
      assigneeRoutes.treeChanged(change);
      app.lifecycleAsks.treeChanged(change);
      // A new project's row lands after its bytes, so its first holder is seen here, not on the save (SUPA-255).
      aboutRowsChanged(app, change);
    },
    // Nothing else may be due, so the stall alarm is set again.
    switched() {
      app.projectStalls.switched();
      follow();
      for (const kind of ["projectlimits", "sharework"]) arm(kind);
    },
    // Every unfinished project the bot owns, builds or holds (`ownedProjects.js`).
    work: (bot, canSee, at) => (isOn() ? app.projectStalls.owned(bot, canSee, at) : []),
    describe: (bot, items) => app.lifecycleAsks.describe(bot, items),
    mark: stepMarks(facts, (bot, path) => app.projectStalls.holder(bot, path)),
    waiting: (bot) => app.lifecycleAsks.waiting(bot),
    named: projectsNamed,
    places: projectPlaces(facts),
    refused: (bot, on) => (isOn() ? refusedFor(app, bot, on) : null),
    pinned: (bot, sheetId) => app.lifecycleAsks.pinnedIn(bot, sheetId),
    atRest: (bot, projects) => app.projectLimits.left(bot, projects),
  };
}

export const projectObject = Object.freeze({
  id: "projects",
  jobs: {
    // Projects an offline bot holds, moved up (`projectLimits.js`).
    projectlimits: { failed: "project_limits_failed", wake: ({ app }) => app.projectLimits?.wake() ?? null, run: ({ app }) => app.projectLimits.run() },
    // Projects waiting on an overloaded bot, shown to their manager with who is free (`shareWork.js`).
    sharework: { failed: "share_work_failed", wake: ({ app }) => app.shareWork?.wake() ?? null, run: ({ app }) => app.shareWork.run() },
    // Project stall alerts (`projectStalls.js`). A move marks them without arming.
    stalls: { failed: "project_stalls_failed", gap: STALLS_GAP_MS, onMove: true, wake: ({ app }) => app.projectStalls?.wake() ?? null, run: ({ app }) => app.projectStalls.run() },
  },
  start,
});
