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
export type ChartInput = { position?: string; offset?: number; seats?: boolean };
export const organizationChart: Paired<"chart", ChartInput>;

export type PropertyChanges = readonly (readonly [string, string | readonly string[] | null])[];
export function isWritableProperty(key: string): boolean;
export function whyNotWritable(key: string): string;
export function noteProperties(text: string): Record<string, string | string[]>;
export function patchProperties(text: string, changes: PropertyChanges): { text: string } | { error: string };
export const propertyEdit: {
  readonly id: "notes.properties";
  readonly agent: Agent;
  readonly field: "properties";
  readonly schema: object;
  apply: typeof patchProperties;
  mcp(path: string, etag: string, changes: PropertyChanges): {
    name: "write";
    arguments: { action: "save"; path: string; expected_etag: string; args: { properties: { key: string; value: string | readonly string[] | null }[] } };
  };
};
