import type { AppManifest } from "../sdk/app.js";

export type ProjectView = "controller" | "list";
export const projectsApp: AppManifest<ProjectView>;
