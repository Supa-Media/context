// SUPA-93. Cloudflare indexes edits. A rebuild of the old Vectorize
// derivative is an explicit operation, never a consequence of a deploy.
// Independent of the owner preference used for Cloudflare search.
export function convexMeaningRebuild() {
  return process.env.CONVEX_VECTORIZE_REBUILD === "on";
}
