/** Someone's asks, for an agent to sort. See `tools/asks.js`. */
export const asksSchema = {
  type: "object",
  properties: {
    op: { type: "string", enum: ["list", "leave"], description: "list: the asks waiting on them. leave: looked at these, the person has to decide." },
    for: { type: "string", minLength: 1, maxLength: 256, description: 'Whose asks: "@handle", a position ("pos-1") or a bot\'s mail name. Yours when left out.' },
    next: { type: "string", minLength: 1, maxLength: 512, description: "The next value the last list answered, for the following page." },
    asks: { type: "array", minItems: 1, maxItems: 50, items: { type: "string", minLength: 1, maxLength: 256 }, description: "With leave: the ask ids from the list." },
    seen: { type: "integer", description: "With leave: the at your list answered. An ask with a newer message answers newer: read it first." },
    why: { type: "string", maxLength: 200, description: "With leave: one line the person sees, saying what they have to decide." },
    from: { type: "string", minLength: 1, maxLength: 256, description: "With leave, on a connection that is several bots: which one looked." },
  },
  required: ["op"],
  additionalProperties: false,
};

export function asksToolDefinitions() {
  return [
    {
      name: "asks",
      title: "Asks",
      description:
        "The asks waiting on someone, as Agent Mail's Asks page lists them: mail, tags in pages and reviews, late ones first, then newest; 50 a page. " +
        "op list answers you, directs and team (what waits on them, on their direct reports and on everyone below), each ask with facts to judge whether it is " +
        "stale: age_days, last_at, last_from, messages, asker_waiting, asker_gone, and work (projects it names, with status and finished). null means not known. looked says who left it for the person and why; null means nobody has looked since its last message. " +
        "Facts are hints: before calling an ask settled, read its thread with fetch <note> { mail: \"<t_ id>\" }. leave marks asks you looked at and could not settle, so the person sees you have been through them. You see only asks in notes you can open.",
      inputSchema: asksSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
