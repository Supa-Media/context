import { chart as organizationChart } from "../../../../../packages/sdk/chart.js";
const word = { type: "string", minLength: 1, maxLength: 512 };
export const authoritySchema = {
  type: "object",
  properties: {
    action: { type: "string", enum: [organizationChart.action, "open", "read", "vote", "retry", "configure", "request", "revise", "withdraw", "simulate", "owed", "claim"] },
    id: word,
    next: { type: "string", maxLength: 400 },
    offset: organizationChart.fields.offset,
    project: word,
    step: word,
    area: word,
    decision: word,
    position: organizationChart.fields.position,
    seats: organizationChart.fields.seats,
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
    note: word,
    thread: { type: "string", minLength: 1, maxLength: 128 },
    under: { type: "string", enum: ["routine", "personal"] },
    key: word,
    chart: { type: "object" },
    expectedVersion: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    reason: { type: "string", maxLength: 4096 },
    seed: { type: "integer", minimum: 0, maximum: 4294967295 },
    hours: { type: "integer", minimum: 1, maximum: 336 },
    perDay: { type: "number", minimum: 0, maximum: 200 },
    fork: {
      type: "object",
      properties: {
        policies: { type: "object", additionalProperties: { type: "string", maxLength: 8192 } },
        seats: {
          type: "array",
          maxItems: 32,
          items: {
            type: "object",
            properties: { position: word, actor: { type: ["string", "null"], maxLength: 512 }, kind: { type: "string", enum: ["human", "bot"] } },
            required: ["position"],
            additionalProperties: false,
          },
        },
        options: {
          type: "object",
          properties: {
            builderSlots: { type: "integer", minimum: 1, maximum: 64 },
            dropRate: { type: "number", minimum: 0, maximum: 1 },
            parkRate: { type: "number", minimum: 0, maximum: 1 },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
  },
  required: ["action"],
  additionalProperties: false,
};

export const projectAuthorityDefinition = {
  name: organizationChart.agent.tool,
  title: "Project authority",
  description: "Org chart. Mail, decisions, reviews. Use chart with position and offset for mail and the reviews it owes. Configure the chart or open, read, vote on and retry a decision. Reviews: request (position, topic, revision, require), vote (id rv-…, position, revision, outcome, under, key), revise, withdraw, read. simulate runs the org through its own policies and chart (seed, hours, perDay; fork with policies, seats or options to compare the same day twice); read-only. owed lists what you and the positions under yours owe (role mail, tags, reviews), working or waiting, with next for the rest when there is more; claim (id) marks one of yours as being worked on.",
  inputSchema: authoritySchema,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
};
