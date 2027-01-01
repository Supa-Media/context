// The registrations of a gateway built with no optional app (`scripts/without-app.mjs`): each file in `bindings/` then
// exports its name from here. Only what each reader needs to be empty.
import { folderMail } from "./folderMail.js";
import { objectAsks } from "./objectAsks.js";
import { objectFacts } from "./objectFacts.js";

export const actionBindings = {};
export const appAsks = objectAsks([]);
export const appFacts = objectFacts([]);
export const appMail = folderMail([]);
export const bundledApps = Object.freeze([]);
export const chartBindings = {};
export const copyBindings = {};
export const decisionBindings = {};
export const editBindings = {};
export const noteBindings = {};
export const objectBindings = Object.freeze([]);
export const partBindings = {};
export const queryBindings = {};
export const routineSources = Object.freeze([]);
export const saveBindings = {};
export const sheetFolders = {};
