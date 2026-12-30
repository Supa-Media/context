import { projectIdsToolDefinitions } from "../tools/schemas/projectIds.js";
import { projectsApp } from "../../../../packages/projects/manifest.js";
import { createSchema } from "../../../../packages/projects/create.js";

// The original transport names, private-tier restrictions and save path
// remain intact. The server imports handlers separately from the schema graph.
export const projectTools = {
  manifest: projectsApp,
  description: "Let connected assistants create projects and number existing ones.",
  offMeans: "Assistants lose the create and number tools. Projects, ordinary note editing and existing files stay available.",
  bindings: {
    create: {
      carrier: "write_note",
      schema: createSchema,
    },
    number: {
      schema: () => projectIdsToolDefinitions()[0],
    },
  },
};
