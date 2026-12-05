/** The data source sync, as an agent starts it. See `tools/dataSync.js`. */
export function dataSyncToolDefinitions() {
  return [
    {
      name: "data_sync",
      title: "Sync a data source",
      description:
        "Start or restart a Fetch from a URL source's hourly sync, or read how its last runs went. op \"arm\" starts it: about is the path of " +
        "that source's about.md, which must sit in a source folder of the Data folder and say source: url with a public https address; it runs " +
        "at once and then every hour. op \"status\" reads it: about is one path or a list of up to 50, and each source's sync line comes back. " +
        "Owners and editors start one, acting for themselves; a member or a read-only connection is told so. Usage, agent mail and metric " +
        "sources, and connecting apps, stay in the Context app.",
      inputSchema: {
        type: "object",
        properties: {
          op: { type: "string", enum: ["arm", "status"], description: "arm starts a source's hourly sync; status reads how its runs went." },
          about: {
            description: "For arm, the path of one about.md as a string. For status, one path or a list of 1 to 50 paths.",
            minItems: 1,
            maxItems: 50,
            maxLength: 1024,
          },
        },
        required: ["op", "about"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
  ];
}
