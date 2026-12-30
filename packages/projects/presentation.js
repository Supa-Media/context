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
    offMeans: "The folder shows ordinary files. New projects get no ID, owner or lifecycle, and assistants lose the tools for creating and numbering them. Existing notes, IDs and sheets stay as they are. Stall alerts stop, and steps that fall due while it is off are not alerted later. Approval checks keep working, and bots still see the projects they hold.",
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
