const word = { type: "string", minLength: 1, maxLength: 512 };
export const authoritySchema = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["chart", "open", "read", "vote", "retry", "configure", "request", "revise"] },
    id: word,
    offset: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    project: word,
    step: word,
    area: word,
    decision: word,
    position: word,
    seats: { type: "boolean" },
    outcome: { type: "string", enum: ["approve", "decline", "changes"] },
    topic: word,
    revision: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    require: {
      type: "array",
      minItems: 1,
      maxItems: 16,
      items: {
        type: "object",
        properties: { position: word, person: word, any: { type: "array", minItems: 1, maxItems: 16, items: word } },
        additionalProperties: false,
      },
    },
    holds: { type: "array", maxItems: 16, items: word },
    reserved: { type: "boolean" },
    under: { type: "string", enum: ["routine", "personal"] },
    key: word,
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
  description: "Org chart. Mail, decisions, reviews. Use chart with position and offset for mail and the reviews it owes. Configure the chart or open, read, vote on and retry a decision. Reviews: request (position, topic, revision, require), vote (id rv-…, position, revision, outcome, under, key), revise, read.",
  inputSchema: authoritySchema,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
};
