import { projectIdsToolDefinitions } from "./actions/schema.js";
import { projectsApp } from "../../../../packages/projects/manifest.js";
import { seatCheckSchema } from "../../../../packages/projects/seatCheck.js";
import { createSchema } from "../../../../packages/projects/create.js";
import { unreachedSchema } from "../../../../packages/projects/unreached.js";

// The original transport names, private-tier restrictions and save path
// remain intact. The server imports handlers separately from the schema graph.
export const projectTools = {
  manifest: projectsApp,
  bindings: {
    create: {
      schema: createSchema,
    },
    check: {
      schema: seatCheckSchema,
    },
    number: {
      schema: () => projectIdsToolDefinitions()[0],
    },
    unreached: {
      schema: unreachedSchema,
    },
  },
};
