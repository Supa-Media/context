// Pure data so tools can inspect the gateway catalog before installing dependencies.
export const chart = {
  id: "organization.chart",
  description: "Read the organization chart and the caller's visible positions and reviews.",
  path: "/files/project-authority",
  action: "chart",
  agent: { family: "manage", name: "project_authority", tool: "project_authority" },
  fields: {
    position: { type: "string", minLength: 1, maxLength: 512 },
    offset: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    seats: { type: "boolean" },
  },
};
