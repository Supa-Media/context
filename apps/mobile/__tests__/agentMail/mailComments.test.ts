import { openRequest } from "../../../../packages/mail/screens/app/data/address";
import { expect, jest, test } from "@jest/globals";
import { useNoteComments } from "../../features/console/files/comments/useNoteComments";
import type { ConsoleData, ConsoleContext } from "../../features/console/types";
import type { FolderListSource } from "../../features/console/files/listBlock/model";

jest.mock("../../features/console/layout/slots", () => ({ texChatTarget: () => "personal" }));
jest.mock("../../features/console/files/comments/tex/useTexInNote", () => ({
  noteRefOf: (workspace: string | null, editor: { path: string }) => (workspace === null ? null : { workspace, path: editor.path }),
  useMentionables: (members: unknown, source: unknown, access: unknown) => ({ members, source, access }),
  useTexInNote: (input: unknown) => input,
}));

test("mail and console use personal Tex but check mentions against the opened workspace note", () => {
  const path = "projects/launch/about.md";
  const members = [{ handle: "sam" }];
  const data = { selectedContextId: "team", contexts: [{ id: "team", slug: "group" }], files: { editor: { path } }, members: { members } } as unknown as ConsoleData;
  const source = {} as FolderListSource;
  const current = { id: "team", slug: "group" } as ConsoleContext;
  const read = useNoteComments;
  expect(read(data, current, source)).toEqual({
    tex: "personal", note: { workspace: "team", path },
    people: { members, source, access: { workspaceId: "team", slug: "group", path } },
  });
});


test("a note kept on a Mac is never named to the cloud's comments", () => {
  const current = { id: "team", slug: "group", hosting: "local" } as ConsoleContext;
  const data = { selectedContextId: "team", contexts: [current], files: { editor: { path: "private/plan.md" } }, members: { members: [] } } as unknown as ConsoleData;
  const read = useNoteComments;
  expect(read(data, current, undefined)).toMatchObject({ note: null, people: { access: { workspaceId: null } } });
});

test("the selected step wins when two requests share one lifecycle sheet", () => {
  const path = "projects/launch/lifecycle.csv";
  const rows = ["first", "second"].map(ask => ({ ask, note: path, thread: null }));
  expect(openRequest(rows, { ask: "second", page: { path, href: "", title: "Launch" } })).toBe(rows[1]);
});
