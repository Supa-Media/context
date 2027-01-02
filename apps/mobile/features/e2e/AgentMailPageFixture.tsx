import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { ConsoleGrantSessionContext } from "../agent/useConsoleGrant";
import { ConsoleDataProvider } from "../console/ConsoleDataContext";
import type { ConsoleData } from "../console/types";
import { LivePage } from "../../../../packages/mail/screens/app/live/LivePage";
import { PagePane } from "../../../../packages/mail/screens/app/parts/PagePane";
import type { PageBody } from "../../../../packages/mail/screens/app/ports";
import { wantThreadIn } from "../console/files/comments/wantedThread";
import { addCellThread } from "../console/files/sheet/cellNotes";
import { useFileBrowser } from "../console/files/useFileBrowser";

/**
 * `/e2e-fixture?screen=agent-mail-page`: a page with pictures open in Agent Mail over another note, through the app's
 * own file browser and editor. Only the server is made up, and it keeps the real one's rule: a picture is handed over
 * only for a note that names it (`readNoteImageHandler`). `&open=sheet` opens a sheet instead, from an ask made in a
 * comment far down one of its middle columns, its rows wrapping; `&open=sheet-long` one with 300 short rows, on its last.
 */

const UNDER = "projects/slipway/log.md";
const COLUMNS = ["step", "type", "owner", "approvers", "template", "done when", "prompt", "due:date", "by", "at", "link", "state"];
const STEPS = ["Write the brief", "Planning", "Code complete", "UX review", "QA", "Live"];
const DONE = "every approver has said yes in their own words, and the link to each answer is written in this row";
function commented(path: string, rows: number, done: string, at: { row: number; column: string }) {
  const lines = Array.from({ length: rows }, (_, row) => `${STEPS[row % STEPS.length]!},blocking,Grace,Ada,,"${done}",ask Ada,2027-01-05,,,,waiting`);
  const added = addCellThread([COLUMNS.join(","), ...lines, ""].join("\n"), at, "@grace", "Can this wait until early January?");
  return { path, ...("error" in added ? { text: "", thread: "" } : added) };
}
const SHEETS = {
  sheet: commented("projects/slipway/lifecycle.csv", 80, DONE, { row: 70, column: "prompt" }),
  "sheet-long": commented("projects/slipway/parts.csv", 300, "it is done", { row: 250, column: "state" }),
};
export type FixtureSheet = keyof typeof SHEETS;
const PAGE = "projects/slipway/mocks.md";
/** Each picture's height. */
const PICTURES = { "upload-dark.png": 180, "upload-light.png": 120 };
const NOTES: Record<string, string> = {
  ...Object.fromEntries(Object.values(SHEETS).map((sheet) => [sheet.path, sheet.text])),
  [UNDER]: "# Slipway log\n\nNo pictures here.\n",
  [PAGE]: "# Slipway mocks\n\nDark:\n\n![[upload-dark.png|320]]\n\nLight:\n\n![[upload-light.png|320]]\n",
};

/** A plain block, as the PNG bytes a bucket would hold. */
async function picture(height: number): Promise<ArrayBuffer> {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [320, height];
  canvas.getContext("2d")!.fillRect(0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  return blob!.arrayBuffer();
}

const missing = () => new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
const SERVER: Record<string, (args: Record<string, string>) => unknown> = {
  mintConsoleGrant: () => ({ accessToken: "made-up", expiresAt: Date.now() + 3_600_000, scopes: [] }),
  readNoteImage: async ({ notePath, leaf }) => {
    const height = PICTURES[leaf as keyof typeof PICTURES];
    if (height === undefined || NOTES[notePath!]?.includes(leaf!) !== true) throw missing();
    return { bytes: await picture(height), contentType: "image/png" };
  },
};

/** The gateway's `POST /files/read`, which is where the app reads a note; every other request goes on as it was. */
/** Every folder is empty: the notes above are opened by their addresses. */
function tree({ folder, paths }: { folder?: string; paths?: string }) {
  if (paths !== undefined) return Response.json({ kind: "notePaths", paths: [], cursor: null });
  if (folder === undefined) return Response.json({ entries: [], folders: [], cursor: null, truncated: false, manifestUsable: true, source: "object" });
  return Response.json({ kind: "listing", path: folder, folderDefault: "team", entries: [], truncated: false, manifestUsable: true });
}

function serveNotes() {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/files/tree")) return tree(JSON.parse(String(init?.body)) as { folder?: string; paths?: string });
    if (!url.endsWith("/files/read")) return await real(input, init);
    const { path } = JSON.parse(String(init?.body)) as { path: string };
    const text = NOTES[path];
    if (text === undefined) return Response.json({ error: "FILE_NOT_FOUND" }, { status: 404 });
    return Response.json({ kind: "file", path, text, etag: "e1", visibility: "team", inherited: "team", exception: false, readOnly: false, encrypted: false });
  };
  return () => {
    window.fetch = real;
  };
}

const client = {
  action: async (ref: FunctionReference<"action">, args: Record<string, string>) => SERVER[getFunctionName(ref).split(":").at(-1)!]?.(args) ?? null,
  watchQuery: () => ({ onUpdate: () => () => {}, localQueryResult: () => undefined }),
  query: async () => null,
  mutation: async () => null,
} as unknown as ConvexReactClient;

const Page: PageBody = (props) => <LivePage {...props} presence={undefined} />;

export function AgentMailPageFixture({ sheet }: { sheet?: FixtureSheet | undefined }) {
  // Before the browser below asks for its first note: a child's effects run ahead of this one's.
  const [serving] = useState(() => (typeof window === "undefined" ? null : serveNotes()));
  useEffect(() => () => serving?.(), [serving]);
  return (
    <ConvexProvider client={client}>
      <ConsoleGrantSessionContext.Provider value="fixture">
        <OverANote sheet={sheet === undefined ? null : SHEETS[sheet]} />
      </ConsoleGrantSessionContext.Provider>
    </ConvexProvider>
  );
}

function OverANote({ sheet }: { sheet: (typeof SHEETS)[FixtureSheet] | null }) {
  const files = useFileBrowser({ workspaceId: "ws_fixture", canEdit: true, tier: "team", conditionalWrite: true });
  const { select, selectedPath } = files;
  useEffect(() => {
    if (sheet !== null) wantThreadIn(sheet.path, sheet.thread);
    select(UNDER);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, as the console opens on it
  const data = useMemo(() => ({ contexts: [{ id: "ws_fixture", slug: "harbor", role: "owner" }], selectedContextId: "ws_fixture", files }) as unknown as ConsoleData, [files]);
  return (
    <ConsoleDataProvider value={data}>
      <View style={styles.page}>
        {selectedPath === UNDER ? <PagePane page={sheet !== null ? { path: sheet.path, href: "", title: "Lifecycle.csv" } : { path: PAGE, href: "", title: "Slipway mocks" }} Page={Page} onBack={() => {}} onOpen={() => {}} onFull={() => {}} onClose={() => {}} /> : null}
      </View>
    </ConsoleDataProvider>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 } });
