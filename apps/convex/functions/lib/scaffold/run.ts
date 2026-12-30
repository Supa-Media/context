/**
 * Writing the starting layout, if and only if the bucket has none.
 *
 * Split out of `lib/scaffold.ts` — see that file's header for the scaffolder's
 * overall rules.
 */

import { hasExistingContext, hasForeignContent, legacyFolderNoteKey } from "./detect";
import { renderCustomFolderReadme, renderFolderReadme, renderIndex } from "./readmes";
import {
  INDEX_KEY,
  PARA_FOLDERS,
  type ContextKind,
  type CustomFolder,
  type ScaffoldStore,
  type StructureTemplate,
} from "./store";

/**
 * Every file a fresh context starts with, **in write order, essentials first**.
 *
 * A folder in object storage is not a thing you create — it is the prefix of a
 * key that exists. `about.md` is what makes each one real, and it carries the
 * folder's purpose while it is at it. (It used to be `README.md`; see
 * `hasForeignContent`, which still recognises the old name in old buckets.)
 *
 * The order is not cosmetic. A bucket can stop accepting writes partway
 * through — a credential rotated out from under us, a policy change, a bucket
 * that filled up — and what has landed by then is decided entirely by this
 * list. `privacy.md` goes first because it is the one file whose absence makes
 * the context behave differently rather than merely read thinner; see
 * `ESSENTIAL_KEYS`.
 */
export function scaffoldFiles(
  template: StructureTemplate,
  customFolders: readonly CustomFolder[] = [],
  kind: ContextKind = "personal",
): { key: string; body: string }[] {
  const files = [
    { key: INDEX_KEY, body: renderIndex(template, customFolders, kind) },
  ];
  if (template === "para") {
    for (const folder of PARA_FOLDERS) {
      files.push({ key: `${folder}/about.md`, body: renderFolderReadme(folder) });
    }
  } else {
    for (const entry of customFolders) {
      files.push({
        key: `${entry.folder}/about.md`,
        body: renderCustomFolderReadme(entry),
      });
    }
  }
  return files;
}

/* -------------------------------------------------------------------------- */
/*                                 scaffolding                                */
/* -------------------------------------------------------------------------- */

/**
 * THE FILES A CONTEXT CANNOT FUNCTION SAFELY WITHOUT. None: access is the tree's rows, and the scaffold writes
 * no access file. A scaffold that lands its folders and READMEs is `created`.
 */
export const ESSENTIAL_KEYS: readonly string[] = [];

/** How many starting files are checked and written at once. Kept small for a bring-your-own bucket's sake. */
const SCAFFOLD_CONCURRENCY = 6;

/**
 * How long to wait before each new try at the files a round could not write. A brand-new bucket now and then refuses
 * one write; with no second try that account had no `archive` folder and no starter note for good (Dev2, 2026-12-30).
 */
export const SCAFFOLD_RETRY_MS: readonly number[] = [300, 1_000, 3_000];

export type ScaffoldReason =
  /** Every file landed. `written` says which. */
  | "created"
  /**
   * The essentials landed; something best-effort did not. `written` says what
   * landed, `missing` says what did not, and both are true at once — this is a
   * success with a caveat, not a failure.
   */
  | "partial"
  /** The bucket already holds a context. Nothing was read or written. */
  | "existing-context"
  /** An essential file did not land. `written` says what did. */
  | "failed";

export interface ScaffoldResult {
  scaffolded: boolean;
  reason: ScaffoldReason;
  /** Keys this call created. */
  written: string[];
  /** Keys that already existed and were therefore left exactly as they were. */
  skipped: string[];
  /**
   * Keys of this layout that are **not in the bucket** now — whether the write
   * was refused or never attempted. Empty on `created`. This is what a retry
   * has left to do, and what the console tells the owner about.
   */
  missing: string[];
  /** Present when something failed. Never carries a credential. */
  error?: string;
}

/**
 * Write the starting layout, if and only if the bucket has none — or finish
 * one this control plane already began.
 *
 * Idempotent: running it twice writes nothing the second time, and running it
 * against somebody's existing workspace writes nothing at all.
 *
 * ## Best effort, except where it is not
 *
 * One failed `about.md` used to abandon the whole run and report `failed`,
 * which is both a lie and a dead end: the bucket had a working `privacy.md`
 * in it, and the person was told their context did not get set up. So the loop
 * carries on past a refused write and the *outcome* is decided by
 * `ESSENTIAL_KEYS` — `created` when everything landed, `partial` when the
 * essentials did and something optional did not, `failed` only when an
 * essential did not. A failed essential does stop the loop: there is no point
 * laying folder notes into a bucket that has just refused the access manifest, and
 * every extra `put` there is another write into storage that is misbehaving.
 */
export async function scaffoldContext(
  store: ScaffoldStore,
  options: {
    structureTemplate: StructureTemplate;
    /**
     * The owner's own root folders, for a `custom` layout. Must already have
     * been through `validateCustomFolders` — these become bucket keys, and this
     * function does not re-check them.
     */
    customFolders?: readonly CustomFolder[];
    /**
     * Finish a layout **we** already started, rather than refusing because it
     * is there.
     *
     * Set only by a caller holding control-plane evidence that this bucket was
     * observed empty and then written into by us — `storageBindings`'
     * `scaffoldMissing`. It swaps the first guard from "is anything here" to
     * "is anything here that we did not write", which is `hasForeignContent`;
     * read its comment for why that is still safe for somebody's live vault.
     * The per-key `get` below is unchanged either way, so nothing this flag
     * does can overwrite a byte.
     */
    resume?: boolean;
    /**
     * Personal or shared. Decides what `privacy.md` says the
     * folders default to, and nothing else — see `startingVisibility`.
     *
     * Defaults to `personal`, which is the conservative branch: a caller that
     * forgets it scaffolds an all-private context, which is thin rather than
     * disclosing. The control plane always passes it; see `StructureChoice`.
     */
    kind?: ContextKind;
    /** Notes Context wrote itself, which do not make the bucket somebody's context. See `hasExistingContext`. */
    ownKeys?: ReadonlySet<string>;
    /** Told what made the bucket count as somebody's context. See `hasExistingContext`. */
    witness?: (what: string) => void;
    /** `SCAFFOLD_RETRY_MS`, unless a test cannot wait that long. */
    retryMs?: readonly number[];
  },
): Promise<ScaffoldResult> {
  const files = scaffoldFiles(
    options.structureTemplate,
    options.customFolders ?? [],
    options.kind ?? "personal",
  );

  const occupied =
    options.resume === true
      ? await hasForeignContent(store, files)
      : await hasExistingContext(store, {
          ...(options.ownKeys === undefined ? {} : { ownKeys: options.ownKeys }),
          ...(options.witness === undefined ? {} : { witness: options.witness }),
        });
  if (occupied) {
    return {
      scaffolded: false,
      reason: "existing-context",
      written: [],
      skipped: [],
      missing: [],
    };
  }

  /*
    Each file is checked and written on its own, so they go out together, a few at a time, rather than one after
    another: one at a time cost three round trips per file and was most of a new workspace's setup time (t114,
    2026-12-01). Results are gathered back in file order, so `written`, `skipped` and the first error read the same as
    before. Nothing is essential today; were something to be, a refusal of it still stops every file not yet started.
  */
  const essential = new Set(ESSENTIAL_KEYS);
  const outcomes: ({ kind: "written" | "skipped" } | { kind: "failed"; error: string } | null)[] = files.map(() => null);
  let stopped = false;
  let queue = files.map((_, index) => index);
  const worker = async (): Promise<void> => {
    while (!stopped && queue.length > 0) {
      const index = queue.shift()!;
      const file = files[index]!;
      try {
        // The second guard. The detector above looked at the shape of the
        // bucket; this looks at the exact key about to be written.
        if ((await store.get(file.key)) !== null) {
          outcomes[index] = { kind: "skipped" };
          continue;
        }
        // A folder whose note landed before the rename already has its note, under
        // the old name. Writing `about.md` beside it would give the folder two.
        // Counted as skipped, not missing: the folder is scaffolded.
        const legacy = legacyFolderNoteKey(file.key);
        if (legacy !== null && (await store.get(legacy)) !== null) {
          outcomes[index] = { kind: "skipped" };
          continue;
        }
        const put = await store.put(file.key, file.body);
        outcomes[index] = { kind: put === null ? "skipped" : "written" };
      } catch (caught) {
        outcomes[index] = { kind: "failed", error: scaffoldErrorMessage(caught) };
        if (essential.has(file.key)) stopped = true;
      }
    }
  };
  const round = async (indexes: number[]): Promise<void> => {
    queue = indexes;
    await Promise.all(Array.from({ length: Math.min(SCAFFOLD_CONCURRENCY, indexes.length) }, worker));
  };
  await round(queue);
  // What a round could not write is tried again. The per-key `get` runs again too, so a write that landed although its
  // answer was lost is skipped, and a note somebody made meanwhile is left alone.
  for (const wait of options.retryMs ?? SCAFFOLD_RETRY_MS) {
    const failed = outcomes.flatMap((outcome, index) => (outcome?.kind === "failed" ? [index] : []));
    if (stopped || failed.length === 0) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    await round(failed);
  }

  const written: string[] = [];
  const skipped: string[] = [];
  let error: string | undefined;
  files.forEach((file, index) => {
    const outcome = outcomes[index];
    if (outcome?.kind === "written") written.push(file.key);
    else if (outcome?.kind === "skipped") skipped.push(file.key);
    // First failure in file order wins the message: it is the one that describes what went wrong with the bucket,
    // and the ones that follow it are echoes.
    else if (outcome?.kind === "failed") error ??= outcome.error;
  });

  const landed = new Set([...written, ...skipped]);
  const missing = files
    .map((file) => file.key)
    .filter((key) => !landed.has(key));
  const reason: ScaffoldReason = !ESSENTIAL_KEYS.every((key) => landed.has(key))
    ? "failed"
    : missing.length > 0
      ? "partial"
      : "created";

  return {
    scaffolded: written.length > 0,
    reason,
    written,
    skipped,
    missing,
    error,
  };
}

function scaffoldErrorMessage(error: unknown): string {
  const message = String(
    (error as { message?: unknown })?.message ?? error ?? "unknown error",
  );
  return message.length > 200 ? `${message.slice(0, 199)}…` : message;
}
