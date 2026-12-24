/** Texting as the person from their own Mac. See `tools/sendText.js` and `tools/sendTextGate.js`. */
export function sendTextToolDefinitions() {
  return [
    {
      name: "send_text",
      title: "Text someone from the person's Mac",
      description:
        "Send one iMessage or SMS as the person, through Messages on their own Mac, to one person's number or iMessage email. " +
        "Works only while that Mac is online with the Context app; if it isn't, say so, nothing waits for it. " +
        "It waits for the person's yes to the exact text and number, which they are shown; call it, don't ask for their OK yourself. " +
        "Only when the person asked for this text. Never send one again because its delivery wasn't confirmed.",
      inputSchema: {
        type: "object",
        properties: {
          to: { type: "string", description: "One phone number with its country code, like +15550100100, or the email they use for iMessage." },
          text: { type: "string", description: "The message's words, exactly as they go. At most 2,000 characters." },
        },
        required: ["to", "text"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
  ];
}
