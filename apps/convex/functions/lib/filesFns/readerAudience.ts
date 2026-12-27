import { audienceOfNames } from "../pinnedReaders";

/**
 * Which rules the operation's store holds: a pin reader's are a guest's (`lib/pinnedReaders.ts`). A pass that keeps
 * a search index is the workspace's, not the caller's, so it is judged by a member's rules whoever scheduled it:
 * an index built from a guest's rules would file every team note under the wrong tier for every member.
 */
const INDEX_PASSES = new Set(["maintainIndex", "projectIndex", "pruneIndex", "projectMeaning"]);
export function readerAudience(args: { grantedNames?: string[]; operation: { kind: string } }): "member" | "guest" {
  return INDEX_PASSES.has(args.operation.kind) ? "member" : audienceOfNames(args.grantedNames);
}
