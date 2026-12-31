// What the gateway's own tools ask the apps about a note, so no tool names an app. An app answers only the questions it
// has a function for, and with no app here each tool carries on as it does for an ordinary note. These are words and
// lookups, never access: an app looks things up as the caller, and the tool still opens what it finds under its own checks.
import { noteBindings } from "./bindings/notes.js";

export function noteQuestions(bindings) {
  const answering = (question) => Object.values(bindings).filter((app) => app[question] !== undefined);
  return {
    /** The note an id names (`SUPA-12`), or null when no app here knows it. */
    async noteForId(store, id) {
      for (const app of answering("noteForId")) {
        const path = await app.noteForId(store, id);
        if (path !== null) return path;
      }
      return null;
    },
    /** Why a note may not be copied beside itself, or null. */
    copyProblem(text) {
      for (const app of answering("copyProblem")) {
        const problem = app.copyProblem(text);
        if (problem !== null) return problem;
      }
      return null;
    },
    /** A parsed sheet, with the columns its app needs before its rows change. */
    sheetForRows: (path, sheet) => answering("sheetForRows").reduce((next, app) => app.sheetForRows(path, next), sheet),
    /** A sheet's text as its app may keep it in an index, one for each way it does, or null when no app here keeps any. */
    indexedSheet(text) {
      const [app] = answering("indexedSheet");
      return app === undefined ? null : app.indexedSheet(text);
    },
    /** What each app hands the workspace's object before a bot reads its queue. An app never fails or holds up the check-in. */
    async beforeCheckIn(store) {
      for (const app of answering("beforeCheckIn")) await app.beforeCheckIn(store);
    },
    /** Each app's sections of the health answer. One that can't be read is left out. */
    async healthSections(store, scope, rules, overrides) {
      const sections = [];
      for (const app of answering("healthSections")) {
        for (const read of app.healthSections) sections.push(await read(store, scope, rules, overrides).catch(() => null));
      }
      return sections.filter(Boolean);
    },
  };
}

export const { noteForId, copyProblem, sheetForRows, indexedSheet, beforeCheckIn, healthSections } = noteQuestions(noteBindings);
