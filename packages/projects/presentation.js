import { projectActions } from "../shared/src/texContract/appActions.cjs";

// The console only needs the presentation portion of the app manifest on
// startup. Its note queries and server hooks stay on their existing paths.
export const projectsPresentation = {
  id: "projects",
  name: "Projects",
  version: "0.2.0",
  actions: projectActions,
  ui: {
    description: "Show the Projects list, board and lifecycle views in this workspace.",
    offMeans: "The folder shows ordinary files. Assistant tools for creating and numbering projects turn off. Notes, IDs, sheets and existing automations stay in place.",
    tools: {
      description: "Let connected assistants create projects and number existing ones.",
      offMeans: "Assistants lose the create and number tools. Projects, ordinary note editing and existing files stay available.",
    },
    surfaces: [
      { id: "folder", role: "projects", view: "list" },
      { id: "controller", view: "controller" },
    ],
  },
};
