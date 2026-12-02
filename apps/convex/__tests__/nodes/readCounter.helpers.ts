/**
 * A read counter for one query's `ctx.db`: what a test hands a reader in place of the real one, to count how many
 * reads it makes, by table, and roughly how many bytes they return (`nodesFeedReads.test.ts`,
 * `nodesPrivacyReads.test.ts`).
 */

import type { MutationCtx, QueryCtx } from "../../_generated/server";

export interface Reads {
  /** Database calls that read: each `unique`/`first`/`take`/`collect`/`paginate`, iteration and `get`. */
  calls: Record<string, number>;
  /** Documents those calls returned. */
  docs: Record<string, number>;
  /** Their size as JSON: a stand-in for the bytes Convex bills a read by. */
  bytes: number;
}

const WRITES = new Set(["insert", "patch", "replace", "delete"]);

/**
 * `ctx.db` as a query sees it: no write methods (so `accessStateOf` caches as it does in a query), every read
 * counted by table.
 */
export function countingReader(db: MutationCtx["db"]): { db: QueryCtx["db"]; reads: Reads } {
  const reads: Reads = { calls: {}, docs: {}, bytes: 0 };
  const note = (table: string, docs: number, got: unknown) => {
    reads.calls[table] = (reads.calls[table] ?? 0) + 1;
    reads.docs[table] = (reads.docs[table] ?? 0) + docs;
    reads.bytes += got === null || got === undefined ? 0 : JSON.stringify(got).length;
  };
  const wrap = (table: string, target: object): object =>
    new Proxy(target, {
      get(inner, key) {
        const value = Reflect.get(inner, key);
        if (key === Symbol.asyncIterator) {
          return () => {
            const it = (value as () => AsyncIterator<unknown>).call(inner);
            reads.calls[table] = (reads.calls[table] ?? 0) + 1;
            return {
              next: async () => {
                const step = await it.next();
                if (!step.done) {
                  reads.docs[table] = (reads.docs[table] ?? 0) + 1;
                  reads.bytes += JSON.stringify(step.value).length;
                }
                return step;
              },
              return: async () => (it.return ? await it.return() : { done: true, value: undefined }),
            };
          };
        }
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          const out = (value as (...a: unknown[]) => unknown).apply(inner, args);
          if (out instanceof Promise) {
            return out.then((got: unknown) => {
              const n = Array.isArray(got) ? got.length : got !== null && typeof got === "object" && "page" in got ? (got.page as unknown[]).length : got === null ? 0 : 1;
              note(table, n, got);
              return got;
            });
          }
          return out !== null && typeof out === "object" ? wrap(table, out) : out;
        };
      },
    });
  const reader = new Proxy(db, {
    has(target, key) {
      return WRITES.has(String(key)) ? false : Reflect.has(target, key);
    },
    get(target, key) {
      if (WRITES.has(String(key))) return undefined;
      if (key === "query") return (table: string) => wrap(table, target.query(table as never));
      if (key === "get") {
        return async (...args: unknown[]) => {
          const got = await (target.get as (...a: unknown[]) => Promise<unknown>)(...args);
          note("get", got === null ? 0 : 1, got);
          return got;
        };
      }
      return Reflect.get(target, key);
    },
  });
  return { db: reader as unknown as QueryCtx["db"], reads };
}

export const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);
