/** Types for `texStoreWire.cjs`; see that file. */

export interface TexStoreStub {
  fetch(request: Request): Promise<Response>;
}
export interface TexOwner {
  person?: string;
  chat?: string;
  /** `<workspaceId>:<botId>`. */
  bot?: string;
}
export declare const CALL: string;
export declare const META: string;
export declare const ORIGIN: string;
export declare const OWNER_HEADER: string;
export declare const PLACED_PREFIX: string;
export declare const OWNER_PATTERN: RegExp;
export declare class TexObjectRefused extends Error {
  constructor(message: string);
}
export declare function placedName(owner: string): string;
export declare function personWorkspaceOf(owner: unknown): string | null;
export declare function botOf(owner: unknown): { workspaceId: string; botId: string } | null;
export declare function mergedName(owner: string): string;
export declare function ownerName(owner: TexOwner): string;
export declare function texStoreStubWith(objectByName: (namespace: any, name: string) => TexStoreStub, env: any, owner: TexOwner): TexStoreStub | null;
export declare function pack(value: unknown): string;
export declare function unpack(value: string | null): any;
export declare function r2Shaped(meta: any, bytes: Uint8Array | undefined): any;
export declare function texBucket(stub: TexStoreStub): any;
export declare function callTexStore(stub: TexStoreStub, op: string, fields?: Record<string, unknown>, body?: BodyInit): Promise<Response>;
export declare function texTimers(stub: TexStoreStub): { schedule(alarm: unknown): Promise<void>; cancel(id: string): Promise<void> };
export declare function texBucketStoreWith(R2Store: new (bucket: any) => any, bucket: any): any;
export declare function gatewayTexStoreWith(objectByName: (namespace: any, name: string) => TexStoreStub, R2Store: new (bucket: any) => any, env: any): (owner: string) => any;
export declare function pokeTexPageWith(objectByName: (namespace: any, name: string) => TexStoreStub, env: any, owner: TexOwner, sections: string[]): Promise<boolean>;
