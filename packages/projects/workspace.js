import { workspaceIndex } from "../sdk/workspaceIndex.js";
import { projectsApp } from "./manifest.js";

export const projectDirectoryIndex = workspaceIndex(projectsApp, "workspace");
