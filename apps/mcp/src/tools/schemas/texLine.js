/** `tex_line` (`manage` action `tex_line`): see `tools/texLine.js`. */
export function texLineToolDefinitions() {
  return [
    {
      name: "tex_line",
      title: "Switch my Tex chat",
      description:
        "Switch the person's own 1:1 with Tex between production Tex and staging Tex, or see which one answers it now. " +
        "Only their own 1:1, and only when they are staff or a tester who said yes; the switch is recorded and the chat " +
        "is told in one line. Pass nothing to see where it is.",
      inputSchema: {
        type: "object",
        properties: {
          to: { type: "string", enum: ["staging", "production"], description: "Where to move the chat. Leave out to see where it is now." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
  ];
}
