// Tree requests share the grant transport, but do not need folder rows,
// Projects, or note query handling. Keep those behind the first folder read.
export function folderGateway(): Promise<typeof import("./gatewayFolderNotes")> {
  return process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? import("./gatewayFolderNotes")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    : Promise.resolve(require("./gatewayFolderNotes"));
}
