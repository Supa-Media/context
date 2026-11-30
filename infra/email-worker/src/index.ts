/**
 * context-email — the Cloudflare Email Worker behind `<username>@context.lc`.
 *
 * ============================================================================
 * ONE ADDRESS, ONE DESTINATION: THE SENDER'S PERSONAL CONTEXT
 * ============================================================================
 *
 * A username **is** a personal context — one per person, forever, and the
 * username is that context's path. `fixture-person-1@context.lc` delivers to `@fixture-person-1` and
 * there is no second thing it could mean.
 *
 * Shared contexts have no ingestion address at all. Not a disabled one, not one
 * pending setup: this Worker has no type that can hold a shared context and no
 * request field that could ask for one, so there is nothing here to switch off.
 * Everything from outside enters through one accountable owner's personal
 * context and gets into a shared context only if that owner, or an agent acting
 * for them, later decides to move it.
 *
 * Two things follow, and both are load-bearing:
 *
 *   - A name that belongs to a shared context is refused **exactly** as an
 *     unclaimed name is. Anything else publishes which names here are teams.
 *   - The `+tag` in `ada+receipts@` is stripped and thrown away. With one
 *     destination there is nothing for it to select, and a sender naming any
 *     part of a destination is a write primitive.
 *
 * One other kind of address exists, and only one: a Tex group chat's own
 * `group-<three words>@` (decided by the owner, 2026-11-08), which files into
 * that chat's sealed home and nowhere a workspace's roles open. It is asked about
 * by the same route, and `assertRecipientContext` holds the answer to the kind
 * the name asks for (`apps/convex/functions/lib/groupMailIngest.ts`).
 *
 * All the decisions live in ./ingest.ts, ./auth.ts, ./mime.ts, ./html.ts and
 * ./note.ts as pure functions, tested without a runtime. This module does the
 * I/O: drain a stream, ask the control plane, build a store, write two objects,
 * and turn every outcome into one of exactly three observable behaviours.
 *
 * ============================================================================
 * THE THREE OBSERVABLE BEHAVIOURS
 * ============================================================================
 *
 *   accept   — the message was captured (or was a duplicate of one that was).
 *              Nothing is sent back; the SMTP transaction simply succeeds.
 *   forward  — `postmaster@` and `abuse@` only. RFC 2142 requires these stay
 *              deliverable to a human and CLAUDE.md records that as
 *              load-bearing, so they never enter the ingestion path.
 *   refuse   — `setReject(REFUSAL)`, with **one frozen string**, for every
 *              other outcome without exception.
 *
 * ── Why the refusal is one string ───────────────────────────────────────────
 *
 * Ingestion is on the apex. `<name>@context.lc` is therefore an address anyone
 * on the internet can send to, and a rejection that differed between
 *
 *   - no such name,
 *   - the name is a shared context, which takes no mail,
 *   - the person exists but you are not an allowed sender,
 *   - the person exists and is over quota,
 *   - the person exists and their storage is broken,
 *
 * would be a username enumeration oracle drivable from any mail client on
 * earth: send to `alice@`, send to `bob@`, read the bounces, learn who has an
 * account — and, with the second line distinguishable, learn the roster of
 * teams too. That is exactly the oracle the control plane's byte-identical
 * `{"binding":null}` and the router's frozen link previews exist to deny, and
 * it would be silly to rebuild it in the one component a stranger can address
 * without authenticating at all.
 *
 * So: one constant, one call site, no formatting, nothing derived from the
 * message. `refuse()` below is the only place `setReject` is called.
 *
 * ── The cost, stated honestly ───────────────────────────────────────────────
 *
 * A storage failure for a real, allowed sender produces a permanent rejection
 * rather than a retryable one, and the message is lost. A temporary failure
 * there would be *correct* for mail and *wrong* for privacy: it happens only
 * for addresses that resolved to a real person, so it would be a perfect
 * existence oracle. Losing a message beats leaking a customer list.
 *
 * The one branch that is allowed to behave differently is a control-plane
 * outage, and only because it is recipient-independent: resolution is the first
 * call and it fails for every address alike, so a distinguishable outcome there
 * correlates with nothing. That branch rethrows, letting the runtime apply its
 * default handling rather than burning a real message on our downtime.
 *
 * ============================================================================
 * LOGGING
 * ============================================================================
 *
 * Structured logs carry the recipient username, a refusal reason, byte counts
 * and parser tags. They **never** carry a subject, a body, an attachment name,
 * a ticket, a credential, or the worker secret. `log()` is the only logging
 * call site and it takes a closed set of fields for exactly that reason.
 */

import {
  assertRecipientContext,
  createIngestControlPlane,
  ControlPlaneError,
  type IngestControlPlane,
} from "./controlPlane";
import {
  classifyRecipient,
  decideCapture,
  DEFAULT_TARGET_FOLDER,
  type RefusalReason,
} from "./ingest";
import { DEFAULT_MIME_LIMITS } from "./mime";
import { REFUSAL } from "./refusal";
import { senderIsAllowed, type IngestionPolicy } from "./policy";
import type { AttachmentPolicy } from "./note";
// The gateway's store factory, imported rather than reimplemented. Tenancy is
// bucket-level: no adapter namespaces a key, and the customer's optional
// rootPrefix is applied inside them and invisible here.
import { storeForBinding } from "../../../apps/mcp/src/store/factory.js";
import { workspaceClient } from "../../../apps/mcp/src/workspaceStore/api.js";
import { NoteCapReached } from "../../../apps/mcp/src/store/noteCap.js";
import { managedEncryptionFor } from "../../../apps/mcp/src/store/managedEncryption.js";
import { AUDIT_PREFIX } from "../../../packages/shared/src/storageLayout.cjs";
import { compressAndLog } from "../../../apps/mcp/src/notes/pictureCompression.js";

// `REFUSAL` and `DEFAULT_TARGET_FOLDER` used to be re-exported from here for
// the tests' convenience. They are not any more, and must not be again: a
// Workers entry module may only export handlers, so a single exported string
// makes the whole script fail to instantiate — before any handler runs, with no
// log and no stack. See the note on the default export at the bottom of this
// file, and `entryExports.test.ts`, which pins it.

/**
 * The subset of `ForwardableEmailMessage` this Worker uses.
 *
 * Declared structurally rather than taken from `@cloudflare/workers-types` so
 * the handler can be driven from a plain object in tests, with no runtime and
 * no network.
 */
export interface InboundMessage {
  /** SMTP envelope recipient. */
  readonly to: string;
  /** SMTP envelope sender. Used for rate limiting and logs; never authority. */
  readonly from: string;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  setReject(reason: string): void;
  forward(rcptTo: string, headers?: Headers): Promise<void>;
}

export interface Env {
  /** The gateway's workspace objects (`apps/mcp/src/workspaceStore.js`), bound by script name. */
  WORKSPACE_STORE?: unknown;
  /** Convex HTTP-actions origin, i.e. `https://<deployment>.convex.site`. */
  CONTROL_PLANE_URL?: string;
  /** This Worker's own secret. Never `GATEWAY_SECRET`. See ./controlPlane.ts. */
  EMAIL_WORKER_SECRET?: string;
  /** The apex we accept mail for. */
  INGEST_DOMAIN?: string;
  /** The authserv-id whose `Authentication-Results` we believe. See ./auth.ts. */
  AUTH_SERVICE_ID?: string;
  /** Where `postmaster@` and `abuse@` are delivered. */
  OPERATIONS_MAILBOX?: string;
  /** Hard ceiling, independent of any owner's policy. */
  MAX_MESSAGE_BYTES?: string;
  /** Allow-list of native R2 binding names, for self-hosters. See ./index.ts. */
  NATIVE_BINDINGS?: string;
  /**
   * `"1"` to log the bounded ARC shape beside an **unverified capture**.
   * Diagnostic only, off by default. See `describeArcShape` in ./auth.ts for
   * what it emits — integers and one closed enum, never a sender string.
   */
  LOG_ARC_SHAPE?: string;
  /** Cloudflare's Images binding, which keeps pictures compressed. Absent: stored as they came. */
  IMAGES?: unknown;
  [key: string]: unknown;
}

/** A ceiling this Worker will not read past, whatever a policy says. */
const HARD_MAX_MESSAGE_BYTES = 5_000_000;

/* --------------------------------- logging -------------------------------- */

interface LogFields {
  event: string;
  /** The recipient's local part — a username, hence a personal-context path. */
  username?: string;
  reason?: RefusalReason | string;
  bytes?: number;
  attachments?: number;
  /** The method that proved the sender's domain, or the literal `none`. */
  authMethod?: string;
  /**
   * Why nothing proved it — a fixed `AuthFailure` member, never sender text.
   *
   * This is where the old `auth_*` refusal reasons went. Authentication no
   * longer refuses anything (see ./auth.ts), so without this field an operator
   * would have no way to notice that every message on the deployment is being
   * captured unverified — which is a real operational fact, just not a reason
   * to bounce somebody's mail.
   */
  authFailure?: string;
  /**
   * A bounded description of the message's ARC header shape, e.g.
   * `chain=pass headers=2 readable=2 above=1 ours=1 top=2`.
   *
   * Extending this deliberately closed set was a real decision, so: it is
   * integers and one closed enum, with no header name, authserv-id, address or
   * value fragment in it — nothing a sender writes can reach a log through it.
   * It is here because whether the ARC path in ./auth.ts can ever fire depends
   * on where Cloudflare puts headers nobody has yet captured from a real
   * delivery, and without this the operator's only signal is that every capture
   * is unverified. Emitted only when `LOG_ARC_SHAPE` is set, and only on an
   * unverified capture. Remove it, and the `LOG_ARC_SHAPE` variable with it,
   * once a real delivery has settled that.
   */
  arc?: string;
  problems?: string[];
  duplicate?: boolean;
}

/**
 * The only logging call site.
 *
 * Takes a closed set of fields, so "just add the subject while debugging" is a
 * type error rather than a customer's private mail in a log aggregator. Note
 * what is absent and must stay absent: subject, body, sender address,
 * attachment names, ticket, context id, credential.
 */
function log(fields: LogFields): void {
  console.log(JSON.stringify({ worker: "context-email", ...fields }));
}

/* --------------------------------- store ---------------------------------- */

interface ContextStore {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  // `contentType` is not optional decoration: the adapter defaults it to
  // markdown, so a `put` that omits it *asserts* the object is a note. This
  // interface is a hand-rolled subset of the adapter's, and the last time one
  // of those drifted is recorded directly below — it drifted again here, and a
  // stored PNG was labelled `text/markdown` for as long as that code had shipped.
  put(
    key: string,
    value: string | Uint8Array | ArrayBuffer,
    options?: { contentType?: string },
  ): Promise<{ etag: string } | null>;
}

/**
 * Turn a binding into a store — via the gateway's own factory, never a local
 * switch.
 *
 * A hand-rolled subset of the factory lived here until 2026-08-28, knowing
 * only `r2-binding` and S3-shaped credentials; a binding for a retired store fell
 * through to the S3 field check and every message to that context bounced as
 * `storage_unavailable`. The factory's header explains why no second provider
 * switch may exist — this Worker is the case study. Its `r2-binding` path
 * applies the same two locks the local branch did: the `NATIVE_BINDINGS`
 * allow-list, and the named binding actually being a bucket.
 *
 * Returns `null` rather than throwing, because every failure here collapses to
 * the same refusal anyway and a thrown error is one more thing that could
 * escape with a credential in its message — the factory's `StorageUnavailable`
 * and the adapters' own validation errors can both quote configuration.
 */
function storeFor(
  opened: {
    binding: Record<string, unknown>;
    noteCap: number | null;
    noteCount?: number | null;
    managedEncryption: unknown;
    encryptionKey: unknown;
  },
  env: Env,
  idLayout: IdLayoutHooks,
): ContextStore | null {
  const { binding, noteCap } = opened;
  // The cap counts the Convex tree, never the bucket (`store/noteCap.js`); the
  // control plane sent the count with the binding. None, and the note lands.
  const counted = typeof opened.noteCount === "number" ? opened.noteCount : null;
  const noteCount = counted === null ? null : async () => counted;
  if (binding.status !== "active") return null;
  try {
    // A managed bucket being or already encrypted gets the wrapper; a mode
    // with no usable key throws here, and the message is refused rather
    // than written in the clear.
    const managedEncryption = managedEncryptionFor(
      opened,
      String(binding.workspaceId ?? ""),
      (why: string) => new Error(why),
    );
    // The id layer is handed to the factory, not wrapped around its result: the
    // factory places it inside the note cap, which must count a note once, at
    // its path, and never the id key the layer writes underneath it.
    // Note texts to the workspace's object where they live there (`store/workspaceRouting.js`), by the home the
    // control plane put on the binding; without the binding (`WORKSPACE_STORE`) a workspace at home in its object is
    // refused rather than written to the bucket alone.
    if (binding.notesHome === "object" && !env.WORKSPACE_STORE) return null;
    return storeForBinding(binding, env, {
      noteCap,
      noteCount,
      managedEncryption,
      idLayout,
      workspaceStore: (workspaceId: string) => workspaceClient(env, workspaceId),
    }) as unknown as ContextStore;
  } catch {
    return null;
  }
}

/**
 * The id layer's hooks for one capture (`apps/mcp/src/store/idLayout.js`),
 * bound to its ticket. Mail creates and rewrites its own notes; it
 * never retires one, so `removed` refuses. The ticket is the only credential,
 * and it names the workspace and the inbox the control plane will accept.
 */
interface IdLayoutHooks {
  lookup: (paths: string[]) => Promise<unknown>;
  wrote: (record: { path: string; key: string; etag: string; keyed?: boolean; size?: number; at?: number }) => Promise<unknown>;
  adopt: (note: { path: string; noteId: string; key: string; etag: string; size?: number; at: number }) => Promise<unknown>;
  removed: () => Promise<never>;
}

function mailIdLayout(controlPlane: IngestControlPlane, ticket: string): IdLayoutHooks {
  return {
    lookup: (paths) => controlPlane.noteIdLookup(ticket, paths),
    wrote: (record) => controlPlane.noteIdWrote(ticket, record),
    adopt: (note) => controlPlane.noteIdAdopt(ticket, note),
    removed: async () => {
      throw new Error("removing a note is not supported for mail");
    },
  };
}

/* --------------------------------- stream --------------------------------- */

/**
 * Read the message, refusing to buffer more than `cap`.
 *
 * `rawSize` is checked first and is the cheap path, but it is a number the SMTP
 * transaction reported and this is the byte count that actually enters memory,
 * so it is enforced here too.
 */
async function drain(stream: ReadableStream<Uint8Array>, cap: number): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > cap) return null;
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* a released lock is not an error worth propagating */
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/* ---------------------------------- audit --------------------------------- */

/**
 * One `.audit/` record per capture, in the same shape the gateway writes.
 *
 * The on-bucket layout is a stable format, not an internal detail, so an email
 * capture is auditable exactly like an API capture. Best-effort: a note that
 * landed is not un-landed because its audit record did not.
 */
async function recordAudit(
  store: ContextStore,
  now: Date,
  paths: string[],
  details: Record<string, unknown>,
): Promise<void> {
  const at = now.toISOString();
  const entry = { at, action: "inbox_capture", actor_scope: "email", paths, details };
  const slug = at.replace(/[:.]/g, "-");
  await store.put(`${AUDIT_PREFIX}${slug}-${crypto.randomUUID()}.json`, JSON.stringify(entry));
}

/* --------------------------------- handler -------------------------------- */

function attachmentPolicyOf(value: string): AttachmentPolicy {
  return value === "ignore" || value === "store" ? value : "list";
}

export interface HandlerOptions {
  /** Injected in tests so the suite cannot reach the network by accident. */
  controlPlane?: IngestControlPlane;
  now?: () => Date;
  nonce?: () => string;
}

/** 16 hex characters of real entropy. See ./note.ts for why it must be random. */
function randomNonce(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function handleEmail(
  message: InboundMessage,
  env: Env,
  options: HandlerOptions = {},
): Promise<void> {
  const now = options.now ? options.now() : new Date();
  const nonce = options.nonce ? options.nonce() : randomNonce();

  /**
   * The only `setReject` in this Worker. One constant, no interpolation, and
   * the reason goes to the log rather than to the sender.
   */
  const refuse = (reason: RefusalReason, username?: string) => {
    log({ event: "refused", reason, ...(username ? { username } : {}) });
    message.setReject(REFUSAL);
  };

  const recipient = classifyRecipient(message.to, env.INGEST_DOMAIN || "");

  if (recipient.kind === "refuse") return refuse(recipient.reason);

  if (recipient.kind === "operations") {
    // RFC 2142's mandatory mailboxes. Never ingested — they are ours, not a
    // customer's — and never refused if we can help it.
    const mailbox = (env.OPERATIONS_MAILBOX || "").trim();
    if (!mailbox) {
      // Nothing to forward to. This is a deployment error, not a sender error,
      // and it is worth shouting about: `postmaster@` going nowhere is an RFC
      // 2142 violation and the thing CLAUDE.md calls out by name.
      log({ event: "operations_mailbox_unset", username: recipient.localPart });
      message.setReject(REFUSAL);
      return;
    }
    try {
      await message.forward(mailbox);
      log({ event: "forwarded", username: recipient.localPart });
    } catch {
      log({ event: "forward_failed", username: recipient.localPart });
      message.setReject(REFUSAL);
    }
    return;
  }

  // A username, and therefore the path of exactly one personal context. There
  // is no other kind of destination this Worker can produce.
  // A person's username, or a group chat's `group-<words>`: the one name the control plane is asked about.
  const username = recipient.kind === "group" ? recipient.localPart : recipient.username;

  const hardCap = Math.min(
    Number(env.MAX_MESSAGE_BYTES) > 0 ? Number(env.MAX_MESSAGE_BYTES) : HARD_MAX_MESSAGE_BYTES,
    HARD_MAX_MESSAGE_BYTES,
  );
  if (message.rawSize > hardCap) return refuse("message_too_large", username);

  const controlPlane = options.controlPlane || createIngestControlPlane(env);

  // ── Resolution. The one branch allowed to behave differently on failure. ──
  //
  // The only identifier that goes over the wire is the username. There is no
  // field in this call — or in any other call this Worker makes — that could
  // name a context, so there is no input by which this Worker, or anyone
  // holding its secret, could ask for a shared one.
  let resolution;
  try {
    resolution = await controlPlane.resolveIngestion(username, message.rawSize, message.from);
  } catch (error) {
    // Recipient-independent: this call happens for every well-formed address
    // alike, so a distinguishable outcome here correlates with nothing about
    // who exists. Rethrowing lets the runtime apply its own handling rather
    // than burning a real message on our downtime.
    log({
      event: "control_plane_unavailable",
      username,
      reason: error instanceof ControlPlaneError ? error.reason : "unknown",
    });
    throw error;
  }

  /*
    ── The body is read BEFORE the recipient is decided. ────────────────────

    The frozen refusal closes what an SMTP peer can READ. It does not close
    what this Worker DOES, and those are two answers, not one.

    Draining after the `resolution === null` check meant a name nobody owns
    cost **0 bytes** and a real one whose owner does not admit the sender cost
    the **whole message** — measured, not reasoned: `worker.test.ts` meters it.
    Ingestion is on the apex, so the party who can measure that needs no
    account: it is the enumeration this file's header says must not exist,
    reached by the clock instead of by the reply.

    So the read happens for every well-formed recipient alike, on the hard cap,
    and the decisions are taken afterwards — the same shape the gateway's read
    tools took for the same reason. The per-workspace cap is applied below by
    `decideCapture`, which already refuses an oversize message; moving the read
    ahead of it costs at most `hardCap` bytes for a name nobody owns, and those
    bytes have already crossed the network into Cloudflare before this Worker
    runs. What is spent here is memory and CPU, bounded per message, not
    bandwidth.

    **The residue, stated rather than hidden**: the MIME *parse* still happens
    only for a recipient that resolved, because `decideCapture` parses with the
    workspace's own limits and there is no second set to parse with beforehand.
    Closing that would mean either parsing twice on every legitimate capture or
    parsing with limits that are not the owner's. The dominant term — reading
    the message — is equal; the parse is not, and a fix for it is a change to
    `decideCapture`'s signature rather than an ordering.
  */
  const raw = await drain(message.raw, hardCap);

  // Unknown name, **the name is a shared context**, ingestion disabled, unbound
  // storage, over quota — one answer, because any two of those being told apart
  // is an oracle.
  if (resolution === null) return refuse("unknown_recipient", username);

  // Defence in depth, and honestly labelled as such: ./controlPlane.ts already
  // folded a non-personal answer into the `null` above, so against the real
  // client this line is unreachable. It is here because `options.controlPlane`
  // is injectable — the suite injects one, and a self-hoster could — and a
  // replaced client must not be able to hand this Worker a shared context.
  // Note where it sits: *before* the credential call, so a control plane that
  // answered wrongly still causes no decrypt.
  if (!assertRecipientContext(resolution.context, username)) {
    return refuse("not_a_personal_context", username);
  }

  if (raw === null) return refuse("message_too_large", username);

  const decision = await decideCapture(
    {
      recipient: `${username}@${(env.INGEST_DOMAIN || "").toLowerCase()}`,
      owner: resolution.context.path,
      ...(recipient.kind === "group" ? { recipientKind: "group" as const } : {}),
      raw,
      now,
      fenceNonce: nonce,
    },
    {
      targetFolder: resolution.targetFolder,
      policy: resolution.policy as IngestionPolicy,
      attachmentPolicy: attachmentPolicyOf(resolution.attachmentPolicy),
      maxMessageBytes: Math.min(hardCap, resolution.maxMessageBytes || hardCap),
      // The owner's per-attachment cap. Already clamped to
      // `MAX_ATTACHMENT_BYTES_HARD_CAP` when it was parsed, and already floored
      // to this worker's own fallback when the control plane said nothing
      // usable — so this is a value that has been bounded, not one taken on
      // faith from the answer.
      limits: { ...DEFAULT_MIME_LIMITS, maxAttachmentBytes: resolution.maxAttachmentBytes },
      authServiceId: env.AUTH_SERVICE_ID || "",
      arcDiagnostics: env.LOG_ARC_SHAPE === "1",
      // Pictures are kept compressed, through this Worker's Images binding.
      compressPicture: (bytes, type) =>
        compressAndLog(env.IMAGES, bytes, type, { worker: "email" }) as Promise<{ bytes: Uint8Array; contentType: string; extension: string }>,
    },
    senderIsAllowed,
  );

  if (decision.kind === "refuse") return refuse(decision.reason, username);

  // ── Credentials, fetched only now: after size, parsing and policy. ────────
  let opened: Awaited<ReturnType<IngestControlPlane["getBinding"]>>;
  try {
    opened = await controlPlane.getBinding(resolution.ticket);
  } catch {
    // Recipient-*dependent* — we only get here for an address that resolved —
    // so this one collapses into the frozen refusal like everything else.
    return refuse("control_plane_unavailable", username);
  }
  if (opened === null) return refuse("storage_unavailable", username);
  // Every workspace's notes live at `notes/<noteId>.md`: the id layer writes a
  // new note at its id key and asks the control plane for its row, under this
  // capture's ticket (`mailIdLayout`). A workspace the control plane says is
  // not keyed is refused by the layer, never written at a path.
  const store = storeFor(opened, env, mailIdLayout(controlPlane, resolution.ticket));
  if (!store) return refuse("storage_unavailable", username);

  try {
    // Idempotency. The key is `sha256("email " + Message-ID)`, so a retried
    // SMTP delivery of the same message computes the same key and finds the
    // note already there. A duplicate is an *accept*: the message did arrive,
    // and rejecting a retry would make every transient network blip look like a
    // policy refusal to the sender.
    const existing = await store.get(decision.key);
    if (existing) {
      log({ event: "captured", username, duplicate: true, bytes: decision.bytes });
      await controlPlane.record(resolution.ticket, "duplicate", decision.bytes).catch(() => {});
      return;
    }

    // Attachments first: a note that links to bytes that are not there yet is
    // worse than bytes with no note, and this order makes the note the commit
    // point.
    for (const attachment of decision.attachments) {
      // The type the parser read off the part, which reached here only because
      // `storableImageExtension` recognised it — so it is a key of
      // `STORABLE_IMAGE_TYPES`, every one of which the adapter's own allow-list
      // accepts. `ParsedAttachment.contentType` is the bare `type/subtype`
      // (parameters live in `ContentType.params`), so nothing here can hand the
      // adapter an `image/png; charset=binary` to refuse.
      await store.put(attachment.key, attachment.bytes, {
        contentType: attachment.contentType,
      });
    }
    await store.put(decision.key, decision.note);
    // A group chat's mail sits in its sealed home inside the pinned workspace, whose audit files the people who
    // run that workspace can read: a line naming the home and the sender there would show them what the seal hides.
    // The control plane's own audit row (`record` below) carries no path and no sender, and is the one kept.
    if (recipient.kind !== "group") await recordAudit(store, now, [decision.key, ...decision.attachments.map((a) => a.key)], {
      source: "email",
      sender: decision.log.sender,
      // `none` when nothing passed, plus the reason. The audit trail is read
      // after the fact by someone asking "where did this come from?", and an
      // `auth_method` that could only ever hold a passing method taught them to
      // read its presence as proof. It can now hold `none`, so it says which.
      auth_method: decision.log.authMethod,
      auth_failure: decision.log.authFailure ?? null,
    });
  } catch (error) {
    // A context on the free managed tier that is full. The sender sees the
    // same single refusal as for everything else — the reason is log-only.
    //
    // The cap refused the note before its put; the attachments went first (the
    // note is the commit point) and are deliberately LEFT. They are
    // content-addressed under `.context/assets/images/`, so the same image
    // emailed last week is the same key — deleting "what this message wrote"
    // could delete bytes an existing note links to. A leftover is plumbing,
    // never a note, and never somebody's lost picture.
    if (error instanceof NoteCapReached) return refuse("note_cap_reached", username);
    // A storage failure for a real, allowed sender. Permanent rejection and a
    // lost message, because a retryable failure here would happen only for
    // addresses that exist. See the module comment.
    return refuse("write_failed", username);
  }

  log({
    event: "captured",
    username,
    duplicate: false,
    bytes: decision.bytes,
    attachments: decision.log.attachmentCount,
    authMethod: decision.log.authMethod,
    ...(decision.log.authFailure ? { authFailure: decision.log.authFailure } : {}),
    ...(decision.log.arc ? { arc: decision.log.arc } : {}),
    problems: decision.log.problems,
  });
  await controlPlane.record(resolution.ticket, "captured", decision.bytes).catch(() => {});
}

export default {
  email(message: InboundMessage, env: Env): Promise<void> {
    return handleEmail(message, env);
  },
};
