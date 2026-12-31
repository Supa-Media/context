/**
 * Session and binding resolution: turning a presented access token into a
 * session or a storage binding, and asking whether a turn may spend the
 * built-in model.
 */
import { CONTROL_PLANE_MOVE_BATCH_TIMEOUT_MS, CONTROL_PLANE_MOVE_TIMEOUT_MS, CONTROL_PLANE_SITE_TIMEOUT_MS, ControlPlaneError } from "./client.js";
import { TREE_RESPONSE_BYTE_CAP } from "./tree.js";
import { zoneOrNull } from "./timeZone.js";
import { sha256Hex } from "./client.js";
import { parseToken } from "../workspaceStore/access.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { timedAccessStep } from "../workspaceStore/personClient.js";
import { holdOpened } from "../store/openedHere.js";
import { stagingPersonaOf } from "../http/stagingPersona.js";

/**
 * A token that names its person object (`workspaceStore/access.js`) is answered there, with its hash and nothing else,
 * and never by the control plane: the object is the one copy of that connection. No answer (no object binding, a
 * hash the object does not hold) is the same `null` every other miss is. An object that cannot be reached is a
 * `ControlPlaneError`, which `session.js` turns into the same refusal.
 */
async function sessionFromObject(env, sessionObjects, parsed, accessToken) {
  const client = (sessionObjects ?? workspaceClient)(env, parsed.personalWorkspaceId);
  if (client === null) return null;
  try {
    return await timedAccessStep(env, "person.session", parsed.personalWorkspaceId, async () => {
      const hash = await sha256Hex(accessToken);
      if (typeof client.access.sessionWithOpen !== "function") return await client.access.session(hash);
      // The store's open rides back beside the session where both are this object's (`store/openedHere.js`).
      const { session, open } = await client.access.sessionWithOpen(hash);
      if (session !== null && open !== null) holdOpened(session, open);
      return session;
    });
  } catch {
    throw new ControlPlaneError("person object unreachable");
  }
}

/**
 * The control plane's word that a person object's session is Tex's staging test account (`/gateway/staging-persona`).
 * `/gateway/session` adds it to the sessions the control plane answers; a token its person object answers never passed
 * there, so without this the staging doors refused the test account as `not_test_account` (2026-12-06). Asked only
 * when `TEX_STAGING_PERSONA` names the session's person, so nobody else's request makes the call; any failure leaves the
 * word off, which closes staging and nothing else.
 */
async function withStagingPersonaWord(session, env, post) {
  if (session === null || typeof session !== "object" || stagingPersonaOf(env)?.userId !== session.actorUserId) return session;
  try {
    const answer = await post("/gateway/staging-persona", { userId: session.actorUserId });
    // Set on the object's own answer, not a copy: what `holdOpened` keeps is keyed by this object.
    if (answer?.texLivePersona === true) session.texLivePersona = true;
    return session;
  } catch {
    return session;
  }
}

export function createSessionMethods({ post, required, env = null, sessionObjects = null }) {
  return {
    /**
     * @param {string} accessToken the bearer token exactly as presented
     * @param {{kind: "path", route: string} | {kind: "header"} | null} [transport]
     *   how it came; only the path form is sent, with its route's coarse name.
     * @returns {Promise<object|null>} the session, or null for no live grant.
     */
    async resolveSession(accessToken, transport = null) {
      const parsed = parseToken(accessToken);
      // A refresh token is never an access token, whichever door it came through.
      if (parsed?.kind === "refresh") return null;
      if (parsed?.format === "object") return await withStagingPersonaWord(await sessionFromObject(env, sessionObjects, parsed, accessToken), env, post);
      const pathRoute = transport?.kind === "path" ? { transport: "path", route: transport.route } : {};
      return required(await post("/gateway/session", { accessToken, ...pathRoute }), "session");
    },

    /** Re-authorize the bounded set of grants currently seated in one room. */
    async resolveGrantSessions(expectedWorkspaceId, grantIds) {
      const sessions = required(
        await post("/gateway/sessions/by-grant", { expectedWorkspaceId, grantIds }),
        "sessions"
      );
      if (!Array.isArray(sessions) || sessions.length !== grantIds.length) {
        throw new ControlPlaneError("malformed grant sessions");
      }
      return sessions;
    },

    /**
     * Fetch the storage binding for the workspace **the user's token names**.
     *
     * `expectedWorkspaceId` is the gateway's own independent conclusion, sent
     * so the control plane can refuse a mismatch. It is not a lookup key and
     * the control plane must not treat it as one — see the contract above.
     *
     * ## The response is TWO things, and reading one of them was the whole bug
     *
     * `/gateway/binding` answers `{binding, searchIndex}` — **siblings**, and
     * `http.ts` says so: "the storage binding, and — only where an owner asked
     * for one and it exists — the index credential BESIDE it". That shape is
     * deliberate: a D1 write credential is not a property of a bucket, and
     * nesting it inside the binding would mean adding it to both provider
     * validators and handing it to `storeForBinding`, which has no business
     * with it.
     *
     * This returned `parsed.binding` alone, and `session.js` then looked for
     * the descriptor at `binding.searchIndex` — a key the control plane has
     * never sent. So `store.searchIndex` was `null` on every request in
     * production, `fastSearchAnswer` returned on its first line, and fast
     * search served **not one search** between the reader shipping and this
     * being found. Both sides' contract comments described their own shape
     * correctly and neither described the other's, which is exactly why no
     * test caught it: the gateway's fixtures were written from the gateway's
     * assumption.
     *
     * So the envelope is returned whole. `binding` keeps `required`'s
     * null-vs-missing discipline — a missing key is a version skew and throws.
     * `searchIndex` is read with `??`, because ABSENT IS THE NORMAL CASE: it is
     * `undefined` for every context that never opted in, `JSON.stringify` drops
     * it, and demanding it would refuse every binding in the product.
     *
     * `rotation` is a fourth sibling on the same request. `rotate_encryption_keys`
     * passes `{start: true}` to mint (or continue) a workspace-key rotation, or
     * `{complete: "<generation>"}` to report a bucket-side walk finished —
     * both spend the same two proofs this call already carries rather than a
     * separate route, exactly as `searchIndex` and `encryptionKey` do. Every
     * other caller passes nothing, and the control plane still reports whether
     * a rotation is outstanding, because starting one is optional but knowing
     * about one is not.
     *
     * @param {{start?: true, complete?: string}} [rotationRequest]
     * @param {{setupRead?: boolean}} [options] Tex reading its setup in the pin (`session.js` `sessionForSetup`)
     * @returns {Promise<{binding: object|null, searchIndex: object|null, encryptionKey: object|null, rotation: object|null}>}
     */
    async getStorageBinding(accessToken, expectedWorkspaceId, rotationRequest, { setupRead = false, privacyFromObject = false } = {}) {
      const parsed = await post("/gateway/binding", {
        accessToken,
        expectedWorkspaceId,
        // Tex reading its setup in the pin (`session.js` `sessionForSetup`): the control plane narrows the rules.
        ...(setupRead === true ? { setupRead: true } : {}),
        // This request already holds the reader's rules from the workspace object (`store/objectBinding.js`): the
        // control plane may skip rendering them and answer `privacyFrom: "object"` (SUPA-93).
        ...(privacyFromObject === true ? { privacyFromObject: true } : {}),
        ...(rotationRequest?.start === true ? { startEncryptionRotation: true } : {}),
        ...(typeof rotationRequest?.complete === "string"
          ? { completeEncryptionRotation: rotationRequest.complete }
          : {}),
        // The tree's cap, for the tree's reason: the answer carries the workspace's access rules, one line per
        // note with its own (`nodesPrivacy.ts` heldFor), so the 256 KB every other answer is held to refused
        // every request to a workspace past a few thousand such notes (@supa, 2026-10-29: group Tex dark).
      }, { maxBytes: TREE_RESPONSE_BYTE_CAP });
      // Four siblings on the response, not one shape with the other three
      // nested inside it. `binding` is required; `searchIndex`, `encryptionKey`
      // and `rotation` are absent in the ordinary case — no index opted in, no
      // note ever encrypted, no rotation ever started — and absent again when
      // the control plane could not open or resolve one. Reading any of them
      // out of the binding instead of off the response is the bug that left
      // fast search dead in production for a year, so all four are read here,
      // beside each other, where the shape is visible.
      return bindingAnswerOf(parsed, required);
    },

    /**
     * Ask the control plane to queue a folder move (phase 4 of the Convex
     * tree): the tree draws it at once and the bucket catches up behind it.
     * The same two proofs as every route; the workspace is the grant's, and
     * whether the caller may move anything there is decided there again.
     *
     * @returns {Promise<{queued: true, count: number}|{queued: false}|{queued: false, error: string, message: string}>}
     */
    async startQueuedMove(accessToken, expectedWorkspaceId, from, to, expectedEtag, options = {}) {
      const body = { accessToken, expectedWorkspaceId, from, to };
      // A note asked against the version the caller read; absent for a folder or an online press.
      if (typeof expectedEtag === "string") body.expectedEtag = expectedEtag;
      // A folder move with everything in it (`files.whole-folder-moves`), decided by the gateway's session flags.
      if (options.wholeFolder === true) body.wholeFolder = true;
      // An archive resolved by the control plane itself (its destination, hidden collisions and merge), as the console's
      // archive does; `to` is only what the gateway picked and is ignored by a control plane that knows the flag.
      if (options.archive === true) body.archive = true;
      // Longer than a lookup (`CONTROL_PLANE_MOVE_TIMEOUT_MS`); a timeout is worded as "may still finish" by the caller.
      return required(await post("/gateway/moves/start", body, { timeoutMs: CONTROL_PLANE_MOVE_TIMEOUT_MS }), "move");
    },

    /**
     * Ask the control plane to make several note moves in a keyed workspace,
     * whole or not at all (`/gateway/moves/batch`). The same proofs as
     * `startQueuedMove`. Each move may carry the version the caller read.
     *
     * @param {{from: string, to: string, expectedEtag?: string}[]} moves
     * @returns {Promise<{ok: true, moves: {from: string, to: string}[]}|{ok: false, error: string, message: string}>}
     */
    async startMoveBatch(accessToken, expectedWorkspaceId, moves) {
      return required(
        // The control plane moves every row before it answers: longer than a lookup.
        await post("/gateway/moves/batch", { accessToken, expectedWorkspaceId, moves }, { timeoutMs: CONTROL_PLANE_MOVE_BATCH_TIMEOUT_MS }),
        "move"
      );
    },

    /**
     * Ask the control plane to move a note or folder into another workspace
     * the grant reaches (`/gateway/moves/across`), with the engine the
     * console's Move uses: the only way a keyed note crosses. The same proofs
     * as `startQueuedMove`; both workspaces' roles are checked there.
     *
     * @returns {Promise<{status: "complete"|"failed"|"moving", movedObjects: number, skipped: {path: string, reason: string}[], error?: string}|null>}
     */
    async moveAcross(accessToken, sourceWorkspaceId, destinationWorkspaceId, from, to) {
      return required(
        // The engine carries the note before it answers: longer than a lookup.
        await post(
          "/gateway/moves/across",
          { accessToken, sourceWorkspaceId, destinationWorkspaceId, from, to },
          { timeoutMs: CONTROL_PLANE_SITE_TIMEOUT_MS }
        ),
        "move"
      );
    },

    /**
     * May this turn spend the built-in model? The control plane decides and
     * counts the turn (`apps/convex/functions/builtinModel.ts`); `null` is an
     * unknown token or a workspace the token cannot reach.
     *
     * @returns {Promise<{allowed: true, remaining: number}|{allowed: false, reason: string}|null>}
     */
    async startBuiltinTurn(accessToken, expectedWorkspaceId, { tryIt = false, background = false, noteRun = false, round = false, labRun = false } = {}) {
      // `tryIt` only from the AI tab's Try it route (`http/tryItDoor.js`, whose try asks through `tex_model` purpose `try-it`): the control plane checks the person may.
      // `background`: a job's part or its report (`agent/route.js`), never counted against the daily cap.
      // `noteRun` only from an ask in a note's comments (`apps/mcp/src/http/noteRunDoor.js`): the app's own grant may spend it.
      // `round`: a model round's own ask (`tools/texModel.js` `roundGate`), counted once with its run's start.
      // `labRun` only from `tex_model` purpose `lab-note-run`: the control plane believes it for a Tex developer's grant alone.
      const parsed = await post("/gateway/builtin-model", { accessToken, expectedWorkspaceId, ...(tryIt ? { tryIt: true } : {}), ...(background ? { background: true } : {}), ...(noteRun ? { noteRun: true } : {}), ...(round ? { round: true } : {}), ...(labRun ? { labRun: true } : {}) });
      return required(parsed, "verdict");
    },

    /**
     * A run's spend so far, by model, as a whole percent of its workspace's Tex spend over the last 7 days, for the
     * `[used N%]` on Tex's own note mail (`apps/convex/functions/builtinModel.ts` `spendShare`). `null` is an
     * unknown token or a workspace it cannot reach.
     *
     * @returns {Promise<{used: number}|null>}
     */
    async builtinSpendShare(accessToken, expectedWorkspaceId, parts) {
      const parsed = await post("/gateway/builtin-model/share", { accessToken, expectedWorkspaceId, parts });
      return required(parsed, "share");
    },

    /**
     * May this grant spend one meeting summary? Every plan may, under a daily
     * ceiling that depends on the plan (`apps/convex/functions/meetingSummary.ts`),
     * and the answer counts the summary. `null` is an unknown token or a
     * workspace it cannot reach.
     *
     * @returns {Promise<{allowed: true, remaining: number, paying: boolean}|{allowed: false, reason: string, paying: boolean}|null>}
     */
    async startMeetingSummary(accessToken, expectedWorkspaceId) {
      const parsed = await post("/gateway/meeting-summary", { accessToken, expectedWorkspaceId });
      return required(parsed, "verdict");
    },

    /** What one meeting summary spent: token counts, the model and a duration, never text. */
    async recordMeetingSummaryUsage(
      accessToken,
      expectedWorkspaceId,
      { input, output, cacheRead = 0, cacheWrite = 0, model, failed, ms },
    ) {
      await post("/gateway/meeting-summary/usage", {
        accessToken,
        expectedWorkspaceId,
        inputTokens: input,
        outputTokens: output,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        model,
        failed,
        ms,
      });
    },

    /**
     * One finished agent turn for the turn log (`apps/convex/functions/agentTurns.ts`):
     * provider, model, outcome, durations, token counts and the trace of
     * model rounds and tool names. Never text, never a tool's arguments.
     */
    async recordAgentTurn(accessToken, expectedWorkspaceId, turn) {
      await post("/gateway/agent-turn", { accessToken, expectedWorkspaceId, ...turn });
    },

    /**
     * A run's failed tool calls (`apps/convex/functions/mcpToolFailures.ts`): each tool's name, its
     * cause as a code and its reason with every value taken out (`agent/toolFailures.js`). The
     * grant proves the gateway is asking for a live connection; the rows keep nobody.
     */
    async recordToolFailures(accessToken, expectedWorkspaceId, { kind, failures }) {
      await post("/gateway/tool-failures", { accessToken, expectedWorkspaceId, kind, failures });
    },

    /**
     * What a finished built-in turn spent: token counts, the model that answered
     * (for its price) and a duration, never text. Cache counts default to zero.
     * Answers whether the control plane recorded it.
     */
    async recordBuiltinUsage(
      accessToken,
      expectedWorkspaceId,
      { input, output, cacheRead = 0, cacheWrite = 0, model, decision = 0, failed, ms, botReport, tryIt = false, background = false, noteRun = false, labRun = false },
    ) {
      return required(await post("/gateway/builtin-model/usage", {
        ...(tryIt ? { tryIt: true } : {}),
        ...(noteRun ? { noteRun: true } : {}),
        ...(labRun ? { labRun: true } : {}),
        ...(background ? { background: true } : {}),
        accessToken,
        expectedWorkspaceId,
        inputTokens: input,
        outputTokens: output,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        model,
        ...(botReport ? { botReport } : {}),
        decisionTokens: decision,
        failed,
        ms,
      }), "recorded") === true;
    },
  };
}

/**
 * `/gateway/binding`'s answer as the session store reads it, from the parsed body. Also how a binding kept in the
 * workspace's object is read (`store/objectBinding.js`), so both arrive in one shape.
 */
export function bindingAnswerOf(parsed, required) {
  return {
    binding: required(parsed, "binding"),
    searchIndex: parsed.searchIndex ?? null,
    // Search by meaning's index, `searchIndex`'s terms: absent until it takes writes.
    meaningIndex: parsed.meaningIndex ?? null,
    // Whether the owner's switch for search by meaning is on, whatever that index's health: a workspace whose notes
    // live in its object answers meaning from its own index (`search/meaning/serve.js` `meaningSearchable`). Only a
    // literal `true` is on.
    meaningOn: parsed.meaningOn === true,
    encryptionKey: parsed.encryptionKey ?? null,
    rotation: parsed.rotation ?? null,
    // The free managed tier's note cap, a fifth sibling and absent for
    // every context without one. Only a positive integer means a cap.
    noteCap: Number.isInteger(parsed.noteCap) && parsed.noteCap > 0 ? parsed.noteCap : null,
    // Managed-storage encryption, a sixth sibling: `{mode}` for a managed
    // bucket being encrypted or already encrypted, absent otherwise.
    managedEncryption: parsed.managedEncryption ?? null,
    // An eighth sibling: the access rules the rows render for this reader (`store/privacyAuthority.js`).
    privacy: parsed.privacy ?? null,
    // Its stand-in, only to a request that said it holds the object's rules: `"object"` when the control plane did
    // not render them (`privacy-from-the-object.md`). The caller supplies the object's; absent otherwise.
    ...(parsed.privacy === undefined && parsed.privacyFrom === "object" ? { privacyFrom: "object" } : {}),
    // `"keys"`: notes live only at their id keys (`store/idLayout.js`). Every
    // workspace is keyed; anything else is a control plane that cannot say
    // where notes are, and the session store refuses it.
    idLayout: parsed.idLayout === "keys" ? "keys" : null,
    // The workspace owner's zone, as `/gateway/time-zone` answers the same token (`controlPlane/timeZone.js`): a zone,
    // or null for an owner who never set one. `undefined` where the answer does not say (an older control plane, or a
    // copy the object kept before it did), and then the store asks that route as before (`http/routing.js`).
    ownerTimeZone: parsed.ownerTimeZone === undefined ? undefined : zoneOrNull(parsed.ownerTimeZone),
  };
}
