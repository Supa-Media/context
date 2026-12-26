/** `usage_pools` (`manage` action `usage_pools`): see `tools/usagePools.js`. */
export function usagePoolsToolDefinitions() {
  return [
    {
      name: "usage_pools",
      title: "AI usage pools",
      description: "Company AI plans and which one each bot runs on. Changes are Finance's; never pass a login.",
      inputSchema: {
        type: "object",
        properties: {
          op: { type: "string", enum: ["list", "set", "read", "remove", "rate", "plan", "what_if", "apply", "clear", "kill"], description: "What to do." },
          pool: { description: "For set, an object with id, harness, account, models, bots, price, free, personal and enabled. For read and remove, the pool id." },
          window: { type: "string" },
          left_percent: { type: "number" },
          reset_at: { type: "string" },
          source: { type: "string", enum: ["measured", "inferred"] },
          points_per_hour: { type: "number" },
          metered_usd: { type: "number" },
          ended_early: { type: "boolean" },
          bot: { type: "string" },
          model: { type: "string" },
          rank: { type: "number" },
          unsure: { type: "boolean" },
          not_allowed: { type: "boolean" },
          remove: { type: "boolean" },
          changes: {
            type: "array", maxItems: 50, description: "For what_if.",
            items: { type: "object", properties: { pool: { type: "string" }, window: { type: "string" }, points_per_hour: { type: "number" } }, required: ["pool", "window", "points_per_hour"], additionalProperties: false },
          },
          bots: { type: "array", maxItems: 100, items: { type: "string" } },
          on: { type: "boolean" },
        },
        required: ["op"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
