const word = { type: "string", minLength: 1, maxLength: 512 };
export const authoritySchema = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["chart", "open", "read", "vote", "retry", "configure"] },
    id: word,
    offset: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    project: word,
    step: word,
    area: word,
    decision: word,
    position: word,
    outcome: { type: "string", enum: ["approve", "decline"] },
    chart: { type: "object" },
    expectedVersion: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    reason: { type: "string", maxLength: 4096 },
  },
  required: ["action"],
  additionalProperties: false,
};

export const projectAuthorityDefinition = {
  name: "project_authority",
  title: "Project authority",
  description: "Read the org chart or a project decision. Pass position with chart for its inbox, and offset for the next page. Open, vote on or retry a decision, or configure the org chart, with the applicable authority.",
  inputSchema: authoritySchema,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
};
