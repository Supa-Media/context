import { projectIdsToolDefinitions } from "../tools/schemas/projectIds.js";
import { projectsApp } from "../../../../packages/projects/manifest.js";

function createSchema() {
  return {
    type: "object",
    description:
      "write action open_project: open a tracked project in one call. args { slug, title, priority (P0-P4), builder, owner?, area?, status? (default 'in progress'), goal? }. " +
      "Writes projects/<slug>/about.md through the normal save, so it gets its SUPA-NNN id and lifecycle.csv; a project already there is answered, never overwritten.",
    properties: {
      slug: { type: "string", description: "The project's folder name, lowercase words joined by hyphens, e.g. project-tracking-gate." },
      title: { type: "string", description: "The project's name as people read it." },
      priority: { type: "string", enum: ["P0", "P1", "P2", "P3", "P4"], description: "P0 is most urgent." },
      builder: { type: "string", description: "Who builds it." },
      owner: { type: "string", description: "Optional: who owns it. Left out, the writer." },
      area: { type: "string", description: "Optional: the area it belongs to." },
      status: { type: "string", description: "Optional: default 'in progress'." },
      goal: { type: "string", description: "Optional: what done looks like, written under the title." },
    },
    required: ["slug", "title", "priority", "builder"],
    additionalProperties: false,
  };
}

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
