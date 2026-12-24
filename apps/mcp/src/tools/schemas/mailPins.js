/** The chats pinned to the top of someone's Agent Mail. See `tools/mailPins.js`. */
export function mailPinsToolDefinitions() {
  return [
    {
      name: "mail_pins",
      title: "Pinned chats",
      description: "The chats this person pinned to the top of Agent Mail, the same on every device of theirs. list them, or pin or unpin one when they ask; pins are theirs alone and change nothing about the mail.",
      inputSchema: {
        type: "object",
        properties: {
          op: { type: "string", enum: ["list", "pin", "unpin"] },
          chat: { type: "string", minLength: 1, maxLength: 512, description: 'With pin and unpin: a position ("pos-4"), a person\'s @handle, a bot\'s mail name, a mail note\'s path, or a chat from the list.' },
        },
        required: ["op"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
