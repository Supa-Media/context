/**
 * Laying a chosen layout into a bucket, as one step of `verifyStorageBinding`.
 *
 * Split out of `functions/provisioning.ts` because it is the one part of that
 * action that **writes note surface**, and writing note surface has a rule the
 * probe around it does not: it goes through whatever the workspace's readers
 * use.
 *
 * A managed bucket may already be sealed. A workspace is enrolled when its
 * bucket is bound, and a walk over an empty bucket reaches `encrypted` in a
 * single pass — long before anybody picks a layout. A plain `privacy.md`
 * written into that bucket is refused on every read that follows
 * (`ENCRYPTED_UNREADABLE`), and the walk does not come back for it.
 *
 * The probe in the caller keeps the bare store deliberately: it writes and
 * removes its own object under `.context/probes/` with that same store, and
 * nothing reads a probe object through the gateway.
 */

import { consoleWorkspaceRouting } from "../rowWatch/consoleRouting";
import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import type { Id } from "../../../_generated/dataModel";
import { storeForBinding } from "../../../../mcp/src/store/factory.js";
import { managedEncryptionOption } from "../managedEncryptionFns/storeOption";
import { consoleIdLayoutHooks, type ConsoleIdLayoutHooks } from "../noteIds/consoleLayer";
import { productNoteKeys } from "./ownNotes";
import { redactSecrets } from "../verification";
import { PARA_FOLDERS, type CustomFolder, type ScaffoldStore, scaffoldContext } from "../scaffold";
import { firstAccessInObject, ObjectNotOpen, onItsObject } from "./inObject";
import { layStarterNotes } from "./starters";
import { INDEX_KEY } from "./store";

const FIRST_ACCESS_RETRY_MS = 5_000;

/** The layout somebody chose, as `verifyStorageBinding` receives it. */
export interface StructureChoice {
  template: "para" | "custom";
  folders: CustomFolder[];
  kind?: "personal" | "shared";
  /** The starter note after a fresh layout, and which sign-up it is marked with; absent for none (`lib/workspaces/starters.ts`). */
  starters?: "web" | "tex";
}

/** What the caller records on the binding about this attempt. */
export interface ScaffoldStepResult {
  scaffolded: boolean;
  /** One of `ScaffoldState`; the caller owns that type. */
  reason: "existing-context" | "created" | "partial" | "failed" | "not-attempted";
  error?: string;
  missing?: string[];
  /** Nothing was written because the workspace's object is not open yet: the caller lays it again later. */
  waiting?: boolean;
}

export async function scaffoldStep(
  ctx: ActionCtx,
  options: {
    workspaceId: Id<"workspaces">;
    credential: Parameters<typeof storeForBinding>[0];
    structure: StructureChoice;
    resume: boolean;
    /** Redacted out of anything this returns. */
    secrets: (string | undefined)[];
  },
): Promise<ScaffoldStepResult> {
  let store: ScaffoldStore;
  let idLayout: ConsoleIdLayoutHooks;
  let sealing: Awaited<ReturnType<typeof managedEncryptionOption>> = null;
  let inObject = false;
  try {
    // A new workspace's object is opened a moment after its binding, and the layout is written there.
    inObject = await onItsObject(ctx, options.workspaceId);
    // Independent lookups, asked together: one after another they sat on every new workspace's setup (t114).
    // The layout is written through the id switch, as every other console write is (`lib/noteIds/consoleLayer.ts`).
    const [sealed, routing] = await Promise.all([
      managedEncryptionOption(ctx, options.workspaceId),
      consoleWorkspaceRouting(ctx, options.workspaceId, { caller: "step" }),
    ]);
    sealing = sealed;
    idLayout = consoleIdLayoutHooks(ctx, options.workspaceId, { routing });
    store = storeForBinding(routing.credential(options.credential), undefined, {
      probeCapabilities: true,
      managedEncryption: sealing,
      idLayout,
      ...routing.options,
    }) as unknown as ScaffoldStore;
  } catch (error) {
    // A key that will not open is a refusal, never a plain write: the bucket
    // is still connected and the layout can be applied again.
    return {
      scaffolded: false,
      reason: "not-attempted",
      error: redactSecrets(
        String((error as { message?: unknown })?.message ?? error ?? "unknown error"),
        options.secrets,
      ),
      ...(error instanceof ObjectNotOpen ? { waiting: true } : {}),
    };
  }

  // Notes Context wrote itself (the activity log, Tex's first notes) do not make a new bucket somebody's context.
  let ownKeys: ReadonlySet<string> | undefined;
  try {
    ownKeys = await productNoteKeys(ctx, options.workspaceId, idLayout.lookupRead);
  } catch (error) {
    // Without them Context's own notes would read as somebody's context, and that answer is final: asked again shortly.
    if (inObject) return { scaffolded: false, reason: "not-attempted", error: redactSecrets(String((error as { message?: unknown })?.message ?? error), options.secrets), waiting: true };
    // Every note counts, which only ever refuses a layout.
    ownKeys = undefined;
  }
  let witness: string | undefined;
  const result = await scaffoldContext(store, {
    ...(ownKeys === undefined ? {} : { ownKeys }),
    witness: (what) => {
      witness ??= what;
    },
    structureTemplate: options.structure.template,
    customFolders: options.structure.folders,
    kind: options.structure.kind ?? "personal",
    resume: options.resume,
  });
  // Laid plain: a walk that started meanwhile may have passed these files
  // and declared the bucket sealed, leaving them unreadable (`reseal.ts`).
  // The layout itself landed either way: a refusal here must not fail it,
  // and staff's Seal again still reaches anything left plain.
  // The access rows are the only access: a new context's folders take the access their scaffold gives them once
  // their rows exist (`nodesPrivacy.scaffoldFolderDefaults`, which does nothing once the workspace has an access state).
  const completePersonal = result.reason === "created" && options.structure.template === "para" &&
    options.structure.kind === "personal";
  if (result.scaffolded || completePersonal) {
    const kind = options.structure.kind === "shared" ? "shared" : "personal";
    const folders =
      options.structure.template === "para" ? [...PARA_FOLDERS] : options.structure.folders.map((entry) => entry.folder);
    if (inObject) {
      // A resumed layout settles only what it wrote now: a folder from the first run may since be as its owner wants it.
      const laid = (folder: string) => !options.resume || result.written.some((path) => path.startsWith(`${folder}/`));
      const first = {
        kind,
        folders: folders.filter(laid),
        index: !options.resume || result.written.includes(INDEX_KEY),
        fresh: completePersonal,
      } as const;
      try {
        await firstAccessInObject(ctx, options.workspaceId, first);
      } catch (error) {
        // The layout landed and stays private, the narrower answer, until a later try opens it.
        console.error("scaffold.first_access_failed", { workspaceId: options.workspaceId, error: error instanceof Error ? error.name : "unknown" });
        await ctx.scheduler.runAfter(FIRST_ACCESS_RETRY_MS, internal.functions.workspaceObjectsMove.advance, { workspaceId: options.workspaceId, firstAccess: first });
      }
    } else {
      await ctx.scheduler.runAfter(0, internal.functions.nodesPrivacy.scaffoldFolderDefaults, {
        workspaceId: options.workspaceId,
        kind,
        folders,
        attempt: 0,
        ...(completePersonal && { freshLayout: true }),
      });
    }
  }
  if (result.missing.length > 0) {
    // Named here because a verified binding keeps no error, so nothing else says why a layout is short.
    console.error("scaffold.files_missing", {
      workspaceId: options.workspaceId,
      // The owner's own folder names are theirs: counted, never named.
      missing: options.structure.template === "para" ? result.missing : result.missing.length,
      error: redactSecrets(result.error ?? "unknown error", options.secrets),
    });
  }
  // Only beside a layout laid into an empty bucket just now: never into a workspace that held anything.
  if (result.reason === "created" && options.structure.starters !== undefined && options.structure.kind === "personal") {
    const layout = { standardFolders: options.structure.template === "para" };
    const laid = await layStarterNotes(store, options.structure.starters, layout, (event, details) =>
      console.log(JSON.stringify({ event, workspaceId: options.workspaceId, ...details })),
    );
    result.written.push(...laid.written);
  }
  if (result.reason === "existing-context" && witness !== undefined) {
    try {
      await ctx.runMutation(internal.functions.layoutHeal.recordWitness, {
        workspaceId: options.workspaceId,
        witness: witness.slice(0, 200),
      });
    } catch {
      // Only an explanation: the layout's answer stands without it.
    }
  }
  if (sealing === null && result.written.length > 0) {
    try {
      await ctx.runMutation(internal.functions.managedEncryption.afterPlainWrites, { workspaceId: options.workspaceId });
    } catch {
      console.error("scaffold.after_plain_writes_failed", { workspaceId: options.workspaceId });
    }
  }
  return {
    scaffolded: result.scaffolded,
    reason: result.reason,
    ...(result.error ? { error: redactSecrets(result.error, options.secrets) } : {}),
    // Recorded only when we actually tried to write. `existing-context` means
    // the guard refused before the first `get`, so this attempt learned
    // nothing about what the bucket still owes — and clearing the previous
    // attempt's list there would strand a half-written bucket exactly the way
    // issue #22 describes.
    ...(result.reason !== "existing-context" ? { missing: result.missing } : {}),
  };
}
