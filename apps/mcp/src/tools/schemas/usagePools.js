/** `usage_pools` (`manage` action `usage_pools`): see `tools/usagePools.js`. */
export function usagePoolsToolDefinitions() {
  return [
    {
      name: "usage_pools",
      title: "AI usage pools",
      description:
        "The company's AI plans (pools), how each bot's models are rated, and which plan each bot runs on. Behind the finance.usage-pools flag. " +
        "op list; set { pool: { id, harness, account, models, allowed_bots, price_usd, free, personal, enabled } }; read { pool, window, left_percent, reset_at, source, metered_usd } records a percentage left; " +
        "remove { pool, ended_early }; rate { bot, model, rank 1-3, unsure, not_allowed, remove }; plan suggests a setup; what_if { changes: [{ pool, window, points_per_hour }] }; " +
        "apply { bots } assigns the suggestion, only where the bot's card ranks that harness and the account is connected and not resting; clear { bots }; kill { on } stops every assignment. " +
        "Changes are Finance's: a workspace owner, or the bot holding the finance area. Never give it a login or token; account is the environment's slot name, or own.",
      inputSchema: {
        type: "object",
        properties: {
          op: { type: "string", enum: ["list", "set", "read", "remove", "rate", "plan", "what_if", "apply", "clear", "kill"], description: "What to do." },
          pool: { description: "For set, the pool object. For read and remove, the pool's id." },
          window: { type: "string", description: "For read: the window's short name, such as 5h or week." },
          left_percent: { type: "number", description: "For read: percentage left, 0 to 100." },
          reset_at: { type: "string", description: "For read: when the window resets (ISO date and time)." },
          source: { type: "string", enum: ["measured", "inferred"], description: "For read: how the figure is known." },
          points_per_hour: { type: "number", description: "For read: an estimated burn rate, when two readings can't give one." },
          metered_usd: { type: "number", description: "For read: list-price dollars bots metered since the last reading." },
          ended_early: { type: "boolean", description: "For remove: keep the plan, marked ended early." },
          bot: { type: "string", description: "For rate: the bot's name." },
          model: { type: "string", description: "For rate: the model." },
          rank: { type: "number", description: "For rate: 1 ideal, 2 acceptable, 3 getting by." },
          unsure: { type: "boolean", description: "For rate: the rating is a guess." },
          not_allowed: { type: "boolean", description: "For rate: never use this model for this bot." },
          remove: { type: "boolean", description: "For rate: drop the rating." },
          changes: { type: "array", maxItems: 50, items: { type: "object" }, description: "For what_if." },
          bots: { type: "array", maxItems: 100, items: { type: "string" }, description: "For apply and clear: only these bots." },
          on: { type: "boolean", description: "For kill." },
        },
        required: ["op"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
