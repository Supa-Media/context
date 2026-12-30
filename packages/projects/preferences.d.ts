import type { Preference, PreferenceStorage } from "../sdk/preferences.js";

export interface ProjectsLook {
  readonly by: "priority" | "status" | "owner" | "area";
  readonly filter: Readonly<Record<"owner" | "status" | "area", readonly string[]>>;
}

export const DEFAULT_PROJECTS_LOOK: ProjectsLook;
export function projectPreferences(storage: PreferenceStorage): {
  look: Preference<ProjectsLook>;
  focus: Preference<readonly string[]>;
};
