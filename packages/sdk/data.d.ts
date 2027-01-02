
type Agent = { family: "write" | "manage" | "send"; name: string; tool: string };
type Spec<A extends string, I> = {
  id: string;
  description: string;
  path: string;
  action: A;
  fields: Record<keyof I, object>;
  required?: readonly (keyof I)[];
};
type Request<A extends string, I> = { action: A } & I;
type Arguments<I> = {} extends I ? [input?: I] : [input: I];
type Action<A extends string, I> = Readonly<Spec<A, I>> & {
  request(...args: Arguments<I>): Request<A, I>;
  call<T>(send: (path: string, request: Request<A, I>) => T, ...args: Arguments<I>): T;
};
type Paired<A extends string, I> = Action<A, I> & {
  agent: Agent;
  mcp(...args: Arguments<I>): { name: Agent["family"]; arguments: { action: string; args: Request<A, I> } };
};
export function defineAction<A extends string, I>(spec: Spec<A, I> & { agent: Agent; handoff?: never }): Paired<A, I>;
export function defineAction<A extends string, I>(spec: Spec<A, I> & { handoff: string; agent?: never }): Action<A, I> & { handoff: string };

export type PropertyChanges = readonly (readonly [string, string | readonly string[] | null])[];
export { isWritableProperty, whyNotWritable } from "./writable.js";
export function noteProperties(text: string): Record<string, string | string[]>;
export function patchProperties(text: string, changes: PropertyChanges): { text: string } | { error: string };
export const propertyEdit: {
  readonly id: "notes.properties";
  readonly agent: Agent;
  readonly field: "properties";
  readonly schema: object;
  apply: typeof patchProperties;
  matchesCell(before: string, after: string): boolean;
  sameNote(expected: unknown, actual: unknown): boolean;
  mcp(path: string, etag: string, changes: PropertyChanges): {
    name: "write";
    arguments: { action: "save"; path: string; expected_etag: string; args: { properties: { key: string; value: string | readonly string[] | null }[] } };
  };
};

type Scalar = string | number | boolean;
export type PropertyCondition = Scalar | {
  eq?: Scalar; ne?: Scalar; lt?: string | number; lte?: string | number;
  gt?: string | number; gte?: string | number; exists?: boolean; contains?: string;
};
export type NoteAggregate = { op: "count" } | { op: "sum" | "min" | "max" | "avg"; field: string };
export type QueryApp = string;
export type NoteQuery = {
  app?: QueryApp;
  linksTo?: string;
  aggregate?: NoteAggregate;
  diagnose?: boolean;
  where?: Record<string, PropertyCondition>;
  sort?: Record<string, "asc" | "desc">;
  select?: readonly string[];
  limit?: number;
  cursor?: string;
};
export type NoteQueryInput = NoteQuery & { folder: string };
/** The notes an app's offered index holds, by its public name, wherever they are. For the parts in `together.tsx`. */
export type OfferQueryInput = Pick<NoteQuery, "app" | "where" | "sort" | "limit" | "select"> & { offer: string; folder?: never };
export type NoteRow = {
  noteId: string;
  path: string;
  properties: Record<string, string | string[]>;
  /** What `diagnose: true` added. The app that asked knows its shape. */
  diagnosis?: Readonly<Record<string, unknown>>;
};
export type NotePage = { kind: "noteQuery"; rows: NoteRow[]; nextCursor: string | null; aggregate?: number | null };
type NoteRequest = { folder: string; query: NoteQuery } | { offer: string; query: NoteQuery };
type NoteTransport = (path: "/files/folder-notes", request: NoteRequest) => Promise<unknown>;
export const queryNotes: {
  readonly id: "notes.query";
  readonly path: "/files/folder-notes";
  readonly field: "query";
  readonly agent: { family: "fetch"; name: "list"; tool: "list_notes" };
  readonly schema: object;
  request(input: NoteQueryInput | OfferQueryInput): NoteRequest;
  mcp(input: NoteQueryInput): { name: "fetch"; arguments: { id: string; args: { query: NoteQuery } } };
  call(send: NoteTransport, input: NoteQueryInput | OfferQueryInput): Promise<NotePage>;
};
export type NoteViewOptions = Omit<NoteQuery, "cursor">;
export type SavedNoteView = { folder: string; query: NoteViewOptions };
export type NoteView = { query(cursor?: string): Promise<NotePage>; toJSON(): SavedNoteView };
export type NoteTable = {
  query(options?: NoteQuery): Promise<NotePage>;
  view(options?: NoteViewOptions): NoteView;
  count(filter?: Pick<NoteQuery, "where" | "linksTo">): Promise<number>;
  aggregate(spec: NoteAggregate, filter?: Pick<NoteQuery, "where" | "linksTo">): Promise<number | null>;
};
export type NotePatch = { path: string; etag: string; changes: PropertyChanges };
export type PatchResult = { content: readonly unknown[]; isError?: boolean; structuredContent?: { unchanged?: boolean } };
export type DataChange = { type: "change"; paths: string[] | null } | { type: "patch"; path: string } | { type: "batch"; paths: string[] } | { type: "invalidate" };
export type DataClient = {
  table(folder: string): NoteTable;
  view(definition: SavedNoteView): NoteView;
  queryMany(inputs: readonly NoteQueryInput[]): Promise<NotePage[]>;
  references(input: { path: string; folders: readonly string[]; limit?: number }): Promise<Array<{ folder: string; page: NotePage }>>;
  patch(edit: NotePatch): Promise<PatchResult>;
  patchMany(edits: readonly NotePatch[]): Promise<PromiseSettledResult<PatchResult>[]>;
  changed(paths: readonly string[] | null): void;
  invalidate(): void;
  subscribe(listener: (change: DataChange) => void): () => void;
};
export function createDataClient(send: NoteTransport, options?: {
  app?: QueryApp;
  save?: (request: ReturnType<typeof propertyEdit.mcp>) => Promise<PatchResult>;
}): DataClient;

interface BotControl<Input, AgentInput = Input, Body = Record<string, string>> {
  readonly id: string;
  readonly path: "/app/bots/run";
  request(input: Input): Body;
  call<T>(send: (body: Body) => T, input: Input): T;
  mcp(input: AgentInput): { name: "manage"; arguments: { action: "area"; args: { bot_run: Body } } };
}
export const botLoginsStatus: BotControl<{ bot: string }>;
type WithdrawInput = { bot: string; all?: true };
type ApproveInput = { bot: string; version: string } & ({ all?: true; keepInstructions?: never } | { all?: never; keepInstructions: true });
export const botLoginsApprove: BotControl<ApproveInput, ApproveInput, ApproveInput & { op: "logins-approve" }>;
export const botLoginsWithdraw: BotControl<WithdrawInput, WithdrawInput, WithdrawInput & { op: "logins-withdraw" }>;
export const botRestart: BotControl<{ bot: string }>;
type ModelAccount = { bot: string; environment: string };
type ModelKeyTarget = { bot: string; environment?: string };
export const botKey: BotControl<ModelKeyTarget & { billing: string; secret: string }, ModelKeyTarget>;
export const botEnvironmentStatus: BotControl<ModelAccount>;
export const botEnvironmentDisconnect: BotControl<ModelAccount & { harness: string; account?: string }>;

type SharingInput = ModelAccount & { recipient: string; allow: boolean };
export const botEnvironmentOpenRouterShare: BotControl<SharingInput, SharingInput, SharingInput & { op: "environment-openrouter-share" }>;

/** Mail topics put aside for the reader alone: until a time in milliseconds, until somebody writes, or back. */
interface MailAside<Timed> {
  readonly id: string;
  readonly path: "/files/mail";
  request(input: { threads: readonly string[]; shown?: readonly number[] } & Timed): { later: { threads: string[]; until: number | "reply" | null; shown?: number[] } };
  call<T>(send: (body: { later: { threads: string[]; until: number | "reply" | null; shown?: number[] } }) => T, input: { threads: readonly string[]; shown?: readonly number[] } & Timed): T;
  mcp(input: { note: string; thread: string } & Timed): { name: "manage"; arguments: { action: "mail_pins"; args: { op: string; note: string; thread: string; until?: string } } };
}
export const mailLater: MailAside<{ until: number }>;
export const mailArchive: MailAside<{ until?: undefined }>;
export const mailBringBack: MailAside<{ until?: undefined }>;
export * from "./interactions.js";

export { createReadBudget, readNoteRows, type ReadBudget, type ReadLimits } from "./readNoteRows.js";

type NoteRead<Input, Body, MCP> = {
  readonly id: string;
  readonly path: string;
  readonly agent: { family: "fetch"; name: string; tool: string };
  request(input: Input): Body;
  call<T>(send: (path: string, body: Body) => T, input: Input): T;
  mcp(input: MCP): { name: "fetch"; arguments: { id: string; args?: { paths: string[] } } };
};
export const readNote: NoteRead<
  { path: string; peek?: boolean; background?: boolean },
  { path: string; peek?: true; background?: true },
  { path: string }
>;
export const readNotes: NoteRead<
  { paths: readonly string[]; plain?: boolean },
  { paths: string[]; plain?: true },
  { paths: readonly string[] }
>;
export { readFolderDirectory } from "./noteDirectory.js";
export { personalGrants } from "./personalGrants.js";
export type AppReadInput = { app: string; action: string; args?: Readonly<Record<string, unknown>> };
export const readApp: {
  readonly path: "/files/app-action";
  request(input: AppReadInput): Required<AppReadInput>;
  /** `send` adds the open workspace and answers the read's own JSON, or null. */
  call<T>(send: (path: "/files/app-action", body: Required<AppReadInput>) => T, input: AppReadInput): T;
};

/** `routePath` is where on a site the name is served, when that is not at the name itself. */
export type ShareLinkAsk = ({ token: string } | { handle: string; slug: string; routePath?: string }) & { path?: string };
interface ShareLinkOp<Path extends string, Input> {
  readonly path: Path;
  request(input: Input): Input;
  call<T>(send: (path: Path, body: Input) => T, input: Input): T;
}
export const openShareLink: ShareLinkOp<"/share/open", ShareLinkAsk>;
export const shareLinkPicture: ShareLinkOp<"/share/picture", ShareLinkAsk & { leaf: string }>;

type Hosted = { machineId: string; hosted: string } & (
  | { op: "begin" }
  | { op: "finish"; answer: string }
  | { op: "move"; move: "plan" | "step" | "cancel" | "status"; to?: "mac" | "cloud"; approval?: string }
);
interface AcrossEnd { workspaceId: string; path: string }
interface AcrossHandle { workspace: string; path: string }
export const moveNoteAcross: {
  readonly id: "notes.moveAcross";
  readonly path: "/files/move-across";
  request(input: { from: AcrossEnd; to: AcrossEnd }): { from: AcrossEnd; to: AcrossEnd };
  call<T>(send: (path: string, body: { from: AcrossEnd; to: AcrossEnd }) => T, input: { from: AcrossEnd; to: AcrossEnd }): T;
  mcp(input: { from: AcrossHandle; to: AcrossHandle }): { name: "manage"; arguments: { action: "move"; args: Record<string, string> } };
};
/** A workspace moving to a server of its owner's, or back. The host names the workspace the computer is in. */
export const hostOnServer: {
  readonly id: "hosting.server";
  readonly path: "/machines/app/host";
  readonly handoff: string;
  request(input: Hosted): Record<string, unknown>;
  call<T>(send: (path: string, body: Record<string, unknown>) => T, input: Hosted): T;
};
