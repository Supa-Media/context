import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * One Google sign-in in flight (sign-in step 3, `functions/oneSignIn.ts`).
 *
 * A row is made when `/auth/google/start` sends a browser to Google, holding the hash of that browser's sign-in
 * key (`keyHash`, base64url SHA-256 of a key that never leaves the browser), and the hash of the state and of the
 * completion secret the start set in that browser's cookie (the PKCE verifier stays in the cookie; no verifier is kept
 * here). The callback fills in what Google said and what it means
 * (`outcome`), and from then on the row lives 15 minutes and is spent once: only a caller holding the key whose
 * hash is `keyHash` can read it or sign in with it. No token is kept.
 */
export const googleSignInTables = {
  googleSignIns: defineTable({
    keyHash: v.string(),
    next: v.optional(v.string()),
    from: v.optional(v.literal("tex")),
    expiresAt: v.number(),
    // Until the callback: Google's round trip.
    hashedState: v.optional(v.string()),
    hashedCompletion: v.optional(v.string()),
    // After the callback: what Google said, from the id token of a code this server exchanged.
    sub: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerified: v.optional(v.boolean()),
    name: v.optional(v.string()),
    outcome: v.optional(
      v.union(v.literal("ready"), v.literal("email_code"), v.literal("phone"), v.literal("unverified"), v.literal("ambiguous"), v.literal("too_many")),
    ),
    // For `email_code`: the hash of the code mailed to `email`, and the wrong tries against it.
    emailCodeHash: v.optional(v.string()),
    emailCodeWrongTries: v.optional(v.number()),
    // A phone sign-in into an account that already has a confirmed email: the Google ID waits for an emailed proof.
    attachTo: v.optional(v.id("users")),
  })
    .index("by_hashed_state", ["hashedState"])
    .index("by_expiresAt", ["expiresAt"]),
};
