/** The chats pinned to the top of someone's Agent Mail. See `tools/mailPins.js`. */
export function mailPinsToolDefinitions() {
  return [
    {
      name: "mail_pins",
      title: "Pinned chats",
      description: "The chats this person pinned to the top of Agent Mail, the same on every device of theirs. list them, or pin or unpin one when they ask; pin with section puts it under a heading of their own instead, and unpin takes it out of either. Pins are theirs alone and change nothing about the mail. mark_unread puts one thread back to unread for them until they read it, and mark_read ends it. mute keeps a chat, or one thread of a note, from ever showing as unread for them, and unmute ends it; what waits on them still shows. archive puts one open thread with their done ones until somebody writes in it, later keeps it aside until a time, and bring_back ends either; whoever it waits on still has it.",
      inputSchema: {
        type: "object",
        properties: {
          op: { type: "string", enum: ["list", "pin", "unpin", "mark_unread", "mark_read", "mute", "unmute", "later", "archive", "bring_back"] },
          chat: { type: "string", minLength: 1, maxLength: 512, description: 'With pin, unpin, mute and unmute: a position ("pos-4"), a person\'s @handle, a bot\'s mail name, a mail note\'s path, or a chat from the list.' },
          section: { type: "string", minLength: 1, maxLength: 200, description: "With pin: the section's name, 40 letters at most. It is made if new." },
          note: { type: "string", minLength: 1, maxLength: 1024, description: "With mark_unread and mark_read, to mute one thread, and with later, archive and bring_back: the mail note's path." },
          thread: { type: "string", maxLength: 24, description: "With note: the thread's id in it, like t_8f2a." },
          until: { type: "string", maxLength: 40, description: "With later: when it comes back, an ISO time with its offset." },
        },
        required: ["op"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
