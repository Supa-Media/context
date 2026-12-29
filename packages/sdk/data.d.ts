import type { ProjectDiagnosis } from "./diagnoseProject.js";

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
export { diagnoseProject, type ProjectDiagnosis } from "./diagnoseProject.js";
export type NoteQuery = {
  diagnose?: boolean;
  where?: Record<string, PropertyCondition>;
  sort?: Record<string, "asc" | "desc">;
  select?: readonly string[];
  limit?: number;
  cursor?: string;
};
export type NoteQueryInput = NoteQuery & { folder: string };
export type NoteRow = {
  noteId: string;
  path: string;
  properties: Record<string, string | string[]>;
  diagnosis?: ProjectDiagnosis;
};
export type NotePage = { kind: "noteQuery"; rows: NoteRow[]; nextCursor: string | null };
type NoteRequest = { folder: string; query: NoteQuery };
type NoteTransport = (path: "/files/folder-notes", request: NoteRequest) => Promise<unknown>;
export const queryNotes: {
  readonly id: "notes.query";
  readonly path: "/files/folder-notes";
  readonly field: "query";
  readonly agent: { family: "fetch"; name: "list"; tool: "list_notes" };
  readonly schema: object;
  request(input: NoteQueryInput): NoteRequest;
  mcp(input: NoteQueryInput): { name: "fetch"; arguments: { id: string; args: { query: NoteQuery } } };
  call(send: NoteTransport, input: NoteQueryInput): Promise<NotePage>;
};
export function queryProjects(queryPage: (input: NoteQueryInput) => Promise<NotePage>, folder: string, view?: "controller" | "list"): Promise<NoteRow[]>;
export function createDataClient(send: NoteTransport): {
  table(folder: string): { query(options?: NoteQuery): Promise<NotePage> };
};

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
export * from "./interactions.js";

export interface UsagePoolsControl<Input = Record<string, unknown>> {
  readonly id: string;
  readonly path: "/files/usage-pools";
  readonly agent: Agent;
  request(input?: Input): Record<string, unknown>;
  call<T>(send: (path: string, body: Record<string, unknown>) => T, input?: Input): T;
  mcp(input?: Input): { name: "manage"; arguments: { action: "usage_pools"; args: Record<string, unknown> } };
}
export const usagePoolsList: UsagePoolsControl;
export const usagePoolsSet: UsagePoolsControl;
export const usagePoolsRead: UsagePoolsControl;
export const usagePoolsRemove: UsagePoolsControl;
export const usagePoolsRate: UsagePoolsControl;
export const usagePoolsPlan: UsagePoolsControl;
export const usagePoolsWhatIf: UsagePoolsControl;
export const usagePoolsApply: UsagePoolsControl;
export const usagePoolsClear: UsagePoolsControl;
export const usagePoolsKill: UsagePoolsControl;
