/**
 * No credential the gateway holds survives being spread, stringified, or
 * enumerated.
 *
 * Three objects carry a secret through a request: the resolved session and its
 * cross-context sibling each hold the caller's OAuth access token, and the
 * store holds the key that opens its workspace's encrypted notes. All three
 * are attached with `Object.defineProperty(..., { enumerable: false })`.
 * The rule is argued at length where it is written down — "the single most
 * likely way for a bearer token to reach a log line" — the sibling session's half in
 * `sessionForContext`'s own header rather than at the property.
 *
 * ## Why this file exists
 *
 * **All three of those guards were proved by nothing.** Measured by flipping
 * each `enumerable: false` to `true` in turn and running the suite: 0, 0, 0,
 * ALL PASS every time. The argument was written down three times and checked
 * zero. With this file each flip reddens.
 *
 * The mutant is live in every case — `enumerable` is exactly what `Object.keys`,
 * the spread and `JSON.stringify` read — so these zeros were a missing proof
 * and not an unobservable edit.
 *
 * Nothing in the gateway spreads or stringifies a session or a store *today*;
 * `{ ...session }` in `meetings/` is a meeting record, a different object. That
 * is the point rather than a reason to skip it: this is a guard against a log
 * line somebody adds next year, which is exactly the kind that rots unobserved.
 * The property is asserted on the real functions — `resolveSession`,
 * `sessionForContext`, `storeForSession` — so it holds for whatever those
 * return, not for a hand-built copy of what they returned when this was written.
 */

import { silentObjects } from "./objectHomes.mjs";
import { resolveSession, sessionForContext, storeForSession } from "../src/session.js";
import { readEncryptionKey } from "../src/store/keyDescriptors.js";
import { storeForBinding } from "../src/store/factory.js";

const TOKEN = `cat_shape_${"0".repeat(30)}`;
const DATA_KEY = "note-data-key-not-a-real-one";
const SECRET_KEY = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
const OTHER_SECRET_KEY = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLE02";

/** The notes' data key: a sibling of the binding in `/gateway/binding`'s answer, never a property of it. */
const ENCRYPTION_KEY = Object.freeze({ current: "g1", keys: Object.freeze({ g1: DATA_KEY }) });

const BINDING = Object.freeze({
  provider: "s3",
  status: "active",
  workspaceId: "ws_home",
  notesHome: "object",
  notesBackfilledAt: 1,
  endpoint: "https://s3.example-credential-shape.test",
  region: "auto",
  bucket: "example-bucket",
  rootPrefix: "context/",
  accessKeyId: "AKIAEXAMPLEEXAMPLE00",
  secretAccessKey: SECRET_KEY,
  forcePathStyle: true,
  capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
});

const controlPlane = {
  async resolveSession() {
    return {
      grantId: "grant_shape",
      clientId: "client_shape",
      actorUserId: "user_shape",
      scopes: ["context:read", "context:write", "context:private"],
      defaultWorkspaceId: "ws_home",
      workspaces: [
        {
          workspaceId: "ws_home",
          slug: "home",
          role: "owner",
          grantedNames: ["home-readers"],
        },
        {
          workspaceId: "ws_other",
          slug: "other",
          role: "member",
          grantedNames: ["other-readers"],
        },
      ],
    };
  },
  // The envelope, exactly as `getStorageBinding` returns it after unwrapping
  // the route's two keys — and exactly as the route sends them.
  async getStorageBinding() {
    return { binding: BINDING, encryptionKey: ENCRYPTION_KEY };
  },
};

/*
  The channels that read enumerability. Not four independent probes — they are
  four readings of one bit, which is the bit the guard sets — but each is a
  shape somebody actually writes, and a check named after `JSON.stringify`
  should fail when `JSON.stringify` is the thing that changed.
*/
function exposedKeys(object) {
  return [
    ...Object.keys(object),
    ...Object.keys({ ...object }),
    ...Object.keys(JSON.parse(JSON.stringify(object))),
    ...Object.entries(object).map(([key]) => key),
  ];
}

/** The secret text itself, through the same three channels. */
function exposedText(object) {
  return [JSON.stringify(object), JSON.stringify({ ...object }), Object.entries(object).join("|")]
    .join("\n");
}

export async function runCredentialShapeChecks(check) {
  const session = await resolveSession(TOKEN, null, controlPlane);

  check("a resolved session still carries its token by name", session.accessToken === TOKEN);
  check(
    "but the token is not one of the session's own keys",
    !exposedKeys(session).includes("accessToken")
  );
  check("so no spread or stringify of it carries the token", !exposedText(session).includes(TOKEN));
  check(
    "the selected context receives its validated group clearance",
    session.grantedGroups instanceof Set && session.grantedGroups.has("@home-readers"),
  );

  const sibling = sessionForContext(session, "@other");
  check("a cross-context sibling still carries the token by name", sibling.accessToken === TOKEN);
  check(
    "and does not expose it either — it is re-attached, never spread",
    !exposedKeys(sibling).includes("accessToken") && !exposedText(sibling).includes(TOKEN)
  );
  check(
    "a cross-context session selects that context's group clearance",
    sibling.grantedGroups instanceof Set &&
      sibling.grantedGroups.has("@other-readers") &&
      !sibling.grantedGroups.has("@home-readers"),
  );

  const emptySession = await resolveSession(TOKEN, null, {
    async resolveSession() {
      return {
        grantId: "grant_empty_groups",
        clientId: "narrow_oauth_client",
        actorUserId: "user_shape",
        scopes: ["context:read"],
        defaultWorkspaceId: "ws_empty",
        // This is the wire shape for a pinned or ordinary OAuth context:
        // no console-only names are present.
        workspaces: [{ workspaceId: "ws_empty", slug: "empty", role: "member" }],
      };
    },
  });
  check(
    "an omitted group field becomes an empty set",
    emptySession.grantedGroups instanceof Set && emptySession.grantedGroups.size === 0,
  );

  let malformedRefused = false;
  try {
    await resolveSession(TOKEN, null, {
      async resolveSession() {
        return {
          grantId: "grant_bad_groups",
          clientId: "client_shape",
          actorUserId: "user_shape",
          scopes: ["context:read"],
          defaultWorkspaceId: "ws_home",
          workspaces: [{ workspaceId: "ws_home", slug: "home", role: "owner", grantedNames: [42] }],
        };
      },
    });
  } catch {
    malformedRefused = true;
  }
  check("a malformed group field is refused rather than coerced", malformedRefused);

  const store = await storeForSession(session, { WORKSPACE_STORE: silentObjects() }, controlPlane);

  check("the store carries its notes' key by name", store.encryptionKey?.keys.g1 === DATA_KEY);
  check("but the key is not one of the store's own keys", !exposedKeys(store).includes("encryptionKey"));
  check("so no spread or stringify of the store carries the key", !exposedText(store).includes(DATA_KEY));
  /*
    THE BUCKET CREDENTIAL IS THE OLDER HALF OF THE SAME RULE AND HAD NO GUARD.

    `secretAccessKey` was an ordinary enumerable property, so `JSON.stringify(store)` emitted a customer's bucket secret in
    full while the key beside it was carefully hidden. `S3Store`'s own
    constructor says of it: "never logged, never written to the bucket, never
    placed in a URL." A provider's access token was the same.

    Nothing in the gateway stringifies or spreads a store today — `{ ...session }`
    in `meetings/` is a meeting record — so this was latent rather than leaking.
    That is what the guard is for: the log line somebody adds next year.

    Asserted on what the store LOOKS like rather than on how it is built, so it
    survives a rewrite of either adapter.
  */
  /*
    PAIRED, because the negative alone is vacuous. Every other check here has a
    positive twin asserting the credential is still reachable by name, and this
    one did not: an `S3Store` that stored the WRONG secret passed the whole
    suite, so "the secret is not on the store" would have gone green on a store
    that had lost it. Review caught it; the twin is the fix, and it also closes
    a gap older than this file — nothing proved the S3 store carries the
    credential it was built with.
  */
  check("the store carries its bucket secret by name", store.secretAccessKey === SECRET_KEY);
  check(
    "and the bucket secret is not on the store either",
    !exposedText(store).includes(SECRET_KEY)
  );

  // A second S3 store, so the same rule is proved on a second credential, on a
  // binding built the same way the first one was.
  const otherStore = storeForBinding(
    {
      provider: "s3",
      endpoint: "https://s3.example-object-storage.test",
      region: "auto",
      bucket: "example-bucket-two",
      status: "active",
      workspaceId: "ws_home",
      accessKeyId: "AKIAEXAMPLEEXAMPLE01",
      secretAccessKey: OTHER_SECRET_KEY,
      rootPrefix: "/context",
      capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    },
    {}
  );
  check(
    "a second S3 store still holds its secret by name",
    otherStore.secretAccessKey === OTHER_SECRET_KEY
  );
  check(
    "but does not carry it out through a spread or a stringify either",
    !exposedKeys(otherStore).includes("secretAccessKey") &&
      !exposedText(otherStore).includes(OTHER_SECRET_KEY)
  );

  // Half a key is no key: read as one, it would seal a note with something nobody holds.
  for (const [what, half] of [
    ["no generation", { keys: ENCRYPTION_KEY.keys }],
    ["an empty generation", { current: "", keys: { "": DATA_KEY } }],
    ["no keys", { current: "g1" }],
    ["no key for its generation", { current: "g2", keys: ENCRYPTION_KEY.keys }],
    ["an empty key", { current: "g1", keys: { g1: "" } }],
  ]) {
    check(`a data key with ${what} is no key`, readEncryptionKey(half) === null);
  }
  check("while a whole one is read whole", readEncryptionKey(ENCRYPTION_KEY)?.keys.g1 === DATA_KEY);
}
