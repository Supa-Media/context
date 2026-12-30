import { definePreference } from "../sdk/preferences.js";

const groups = ["priority", "status", "owner", "area"];
const words = value => Array.isArray(value) ? value.filter(word => typeof word === "string") : [];
function readLook(value) {
  return {
    by: groups.includes(value?.by) ? value.by : "priority",
    filter: {
      owner: words(value?.filter?.owner),
      status: words(value?.filter?.status),
      area: words(value?.filter?.area),
    },
  };
}

export const DEFAULT_PROJECTS_LOOK = readLook(null);

export function projectPreferences(storage) {
  return {
    look: definePreference({
      key: "context.projectsLook", version: 1, storage, fallback: DEFAULT_PROJECTS_LOOK, decode: readLook,
    }),
    focus: definePreference({
      key: "context.projectsFocus", version: 1, storage, fallback: [], decode: words,
    }),
  };
}
