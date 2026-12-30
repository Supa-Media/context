/** Someone's asks, for an agent to sort. See `tools/asks.js`. */
export const asksSchema = {
  type: "object",
  properties: {
    op: { type: "string", enum: ["list", "leave", "close", "reopen", "later", "rules", "teach"], description: "list: the asks waiting on them. leave: looked at these, the person has to decide. close: these are settled. reopen: closed, but still needed. later: put off for them until a time. rules: their standing rules for asks. teach: save or change a rule." },
    for: { type: "string", minLength: 1, maxLength: 256, description: 'Whose asks: "@handle", a position ("pos-1") or a bot\'s mail name. Yours when left out.' },
    next: { type: "string", minLength: 1, maxLength: 512, description: "The next value the last list answered, for the following page." },
    asks: { type: "array", minItems: 1, maxItems: 50, items: { type: "string", minLength: 1, maxLength: 256 }, description: "With leave, close, reopen and later: the ask ids from the list. A close answers each ref, which reopens it." },
    until: { type: "string", maxLength: 40, description: 'With later: when they come back, an ISO time with its offset, or "now".' },
    seen: { type: "integer", description: "With leave: the at your list answered. An ask with a newer message answers newer: read it first." },
    why: { type: "string", maxLength: 200, description: "With leave: one line the person sees, saying what they have to decide." },
    reason: { type: "string", minLength: 1, maxLength: 200, description: "With close: one line saying what settled them, which whoever asked reads. With reopen: why it is still needed; may be left out." },
    from: { type: "string", minLength: 1, maxLength: 256, description: "With leave, close and reopen, on a connection that is several bots: which one it is. With teach: who asks, names with commas, or anyone." },
    rule: { type: "string", minLength: 1, maxLength: 1024, description: "With teach: a rule to change, by name or id. Only what you pass changes; empty clears." },
    name: { type: "string", maxLength: 120, description: "With teach: the rule in a few words." },
    about: { type: "string", maxLength: 1000, description: "With teach: words in the ask's subject, any one of them." },
    source: { type: "string", enum: ["mail", "comment", "any"], description: "With teach: where the ask was made." },
    quiet_days: { type: "integer", minimum: 0, maximum: 365, description: "With teach: only after this many quiet days." },
    overdue: { type: "boolean", description: "With teach: only once past due." },
    unless: { type: "string", maxLength: 1000, description: "With teach: words in the ask that stop the rule." },
    then: { type: "string", enum: ["close", "ask me"], description: "With teach: close it, or always leave it to the person." },
    say: { type: "string", maxLength: 200, description: "With teach: what whoever asked is told." },
    said: { type: "string", maxLength: 2000, description: "With teach: the person's own words, kept in the note." },
    withdrawals: { type: "string", minLength: 1, maxLength: 40, description: "With teach only, name your own current EA or @connection for this personal agent connection and set on true to allow closing your approval mail without voting. Set on false to revoke." },
    on: { type: "boolean", description: "With teach: false turns the rule off." },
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
        "stale: age_days, asked (what the ask says, on their own), last_at, last_from, messages, asker_waiting, asker_gone, and work (projects it names, with status and finished). null means not known. looked says who left it for the person and why; null means nobody has looked since its last message. " +
        "Facts are hints: before calling an ask settled, read its thread with fetch <note> { mail: \"<t_ id>\" }. leave marks asks you looked at and could not settle, so the person sees you have been through them. close ends settled ones and tells whoever asked; if an ask of yours was closed and you still need it, reopen it and say why; closing an approval never records a yes. You see only asks in notes you can open. " +
        "When the person says how a kind of ask is settled, teach it: a plain note kept with their position. rule on an ask names the one that fits. Teach only what they said.",
      inputSchema: asksSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
