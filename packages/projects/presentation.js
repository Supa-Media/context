import { projectActions } from "../shared/src/texContract/appActions.cjs";

// The console only needs the presentation portion of the app manifest on
// startup. Its note queries and server hooks stay on their existing paths.
export const projectsPresentation = {
  id: "projects",
  name: "Projects",
  version: "0.4.0",
  actions: projectActions,
  ui: {
    startsOff: true,
    description: "Lists, boards and lifecycles",
    offMeans: "Projects show as ordinary files. New ones get no ID or lifecycle, assistants can't create them, and stall alerts stop. Your notes, IDs and approvals stay.",
    tools: {
      description: "Assistants can create projects",
      offMeans: "Assistants lose the create and number tools. Projects, ordinary note editing and existing files stay available.",
    },
    surfaces: [
      { id: "folder", role: "projects", view: "list" },
      { id: "controller", view: "controller" },
    ],
  },
};
