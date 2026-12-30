/**
 * Whether what the server said is its STORAGE_NOT_CONNECTED refusal
 * (`apps/convex/functions/lib/filesFns/fileOperationBarrier.ts`), which is the
 * same fact as the binding being `null`: the page says it once (`Empty`), and no
 * line repeats it. Matched on the first sentence, which every one of those
 * messages shares.
 */
export function isNoBucketNotice(notice: string | null): boolean {
  return notice !== null && notice.startsWith("This context has no bucket connected yet.");
}
