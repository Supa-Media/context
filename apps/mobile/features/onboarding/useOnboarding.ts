/**
 * The first run, wired to the control plane.
 *
 * Every rule worth arguing about lives in the pure modules beside this file —
 * `route.ts`, `name.ts`, `structure.ts`, `flow.ts`, `verify.ts`. This holds the
 * subscriptions, the mutations, and the `useState` calls, and as little
 * judgement as possible.
 *
 * ## The one call pinned by hand
 *
 * It is a **pinned name**, not a search. There was a `findApplyStructure()`
 * here that walked `Object.values(api.functions)` looking for a callable with
 * one of several plausible names, so that a deployment without it could report
 * `structureAvailable: false`. It could never report anything else. `api` is
 * `anyApi` — a `Proxy` with a `get` trap and nothing else, no `ownKeys`, no
 * `getOwnPropertyDescriptor` — so enumeration falls through to the empty target
 * and `Object.values(api.functions)` is `[]` on every deployment that has ever
 * existed. The lookup returned `undefined` every single time, and the "Create
 * these" button silently advanced to the last screen without writing anything.
 * A probe whose negative answer is the only answer it can give is not a probe;
 * this is the same shape of bug as issue #16.
 *
 * So there is no probe now. The name is pinned, the call is made, and a
 * deployment that does not have it fails the way any other missing function
 * fails — loudly, into `describeStructureFailure`, which is already written to
 * say that the context and the bucket are fine and folders can be made in the
 * console. #21 has landed, so the call now goes through the generated `api`
 * and the hand-declared argument shape is gone.
 *
 * `scaffoldReason` on the storage binding is the other half-landed field, and
 * that one genuinely is optional: an older backend does not send it, and
 * `structureStepFor` treats absence as "ask".
 */

import { trackEvent } from "../observability/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { EMPTY_QUERY_SPEC } from "../console/querySpec";
import { useQueryWhileSignedIn } from "../console/useQueryWhileSignedIn";
import { toBindStorageArgs, type ConnectFormValues, type Provider } from "../console/storage/connect";
import { describeCreateFailure, type CreateFailure } from "./errors";
import {
  afterDryRun,
  laysOutAfterDryRun,
  afterName,
  forkStage,
  type ForkStage,
  afterStorage,
  type FlowShape,
  type Next,
  type StepKey,
  type StorageOutcome,
  type StorageRoute,
} from "./flow";
import { dryRunReport, type DryRunBinding, type DryRunReport } from "./dryRun";
import type { ForkOffer } from "./redesign/ForkStep";
import { canClaim, nameStatus, normalizedName, shouldCheckAvailability, type NameAvailability, type NameStatus } from "./name";
import type { CheckoutOutcome } from "@context/shared";
import { ownedContexts } from "./route";
import { useManagedOffer, type ManagedOffer } from "./useManagedOffer";
import { structureStepFor, toApplyStructureArgs } from "./structure";
import {
  CONNECT_TIMEOUT_MS,
  connectProgress,
  type ConnectState,
  type WatchedBinding,
} from "./verify";

export const APPLY_STRUCTURE = "functions/workspaces:applyStructure";

/**
 * Convex hands back `undefined` while loading and an `Error` when a query
 * throws. Both mean "no answer yet" here.
 */
function usable<T>(value: unknown): T | undefined {
  if (value === undefined || value instanceof Error) return undefined;
  return value as T;
}

export interface ClaimedContext {
  workspaceId: Id<"workspaces">;
  slug: string;
}

export interface OnboardingController {
  step: StepKey;
  shape: FlowShape;
  /** Personal contexts owned, or `undefined` while the list is outstanding. */
  owned: number | undefined;
  claimed: ClaimedContext | null;
  /**
   * True once the run is over and the person belongs in the console. The
   * screen navigates on it; nothing here does, so the controller stays a hook
   * with no router in it.
   */
  finished: boolean;

  // Step 1 — the handle
  name: string;
  setName: (value: string) => void;
  nameStatus: NameStatus;
  claiming: boolean;
  claimFailure: CreateFailure | null;
  claim: () => Promise<void>;
  canClaim: boolean;

  // Step 2 — the fork
  forkOffer: ForkOffer;
  /** "Start fresh": a bucket we run, then the standard folders, then the console. */
  pickManaged: () => void;
  /** "I already have notes": the point-at-your-bucket track. */
  pickOwn: () => void;
  startingFree: boolean;
  forkFailure?: string;
  /** `ask` draws the fork; `wait` and `start` draw the setting-up screen. */
  forkStage: ForkStage;

  // The storage track
  connect: (values: ConnectFormValues) => Promise<{ status: string }>;
  connectState: ConnectState;
  managed: ManagedOffer | null;
  /** "I'll do this later" — out to the console; storage stays in Settings → Storage. */
  skipStorage: () => void;
  continuePastStorage: () => void;

  dryRun: DryRunReport | null;
  finishDryRun: () => void;
}

export function useOnboarding(
  options: {
    /**
     * Re-enter mid-run for a person who already owns their workspace.
     *
     * `fork` is the sign-in gate's (`resume.ts`): a name, and no storage.
     * `storage` is a return from Stripe, which lands on the settling screen.
     * `structure` is what a link from an older build still carries; the layout
     * choice moved to the console, so it re-enters by finishing.
     */
    resume?: "structure" | "storage" | "fork";
    /** What a return from Stripe said, from `/welcome?checkout=…`. */
    checkout?: CheckoutOutcome | null;
    /** Test seam for the settling copy's later wording. */
    settlingSlowAfter?: number;
  } = {},
): OnboardingController {
  const workspaces = useQueryWhileSignedIn(api.functions.workspaces.listMyWorkspaces, {}) as
    | Array<{ workspaceId: Id<"workspaces">; slug: string; kind: string; role: string }>
    | undefined;

  const [step, setStep] = useState<StepKey>("name");
  const [finished, setFinished] = useState(false);
  const [claimed, setClaimed] = useState<ClaimedContext | null>(null);

  /** Move on: to a step, or out of the wizard altogether. */
  const go = useCallback((next: Next) => {
    if (next === "console") setFinished(true);
    else setStep(next);
  }, []);

  // Resume happens exactly once, when the owned workspace becomes known, and
  // only while the flow is still sitting on its first step — a person who has
  // moved on their own is never yanked back.
  const resumed = useRef(false);
  useEffect(() => {
    if (options.resume === undefined) return;
    if (resumed.current || claimed !== null) return;
    if (workspaces === undefined) return;
    const own = workspaces.find(
      (workspace) => workspace.kind === "personal" && workspace.role === "owner",
    );
    if (own === undefined) return;
    resumed.current = true;
    setClaimed({ workspaceId: own.workspaceId, slug: own.slug });
    go(options.resume === "structure" ? "console" : options.resume);
  }, [claimed, go, options.resume, workspaces]);

  const lastTrackedStep = useRef<string | null>(null);
  useEffect(() => {
    if (options.resume !== undefined && claimed === null) return;
    const stage = finished ? "completed" : step;
    if (lastTrackedStep.current === stage) return;
    lastTrackedStep.current = stage;
    trackEvent(finished ? "onboarding_completed" : "onboarding_step_viewed", {
      step: stage, resumed: options.resume !== undefined,
    });
  }, [finished, step, options.resume, claimed]);

  const [route, setRoute] = useState<StorageRoute | undefined>(
    options.checkout ? "managed" : undefined,
  );

  // ── Step 1 ──────────────────────────────────────────────────────────────────
  const [name, setNameRaw] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimFailure, setClaimFailure] = useState<CreateFailure | null>(null);
  const createWorkspace = useMutation(api.functions.workspaces.createWorkspace);

  const normalized = normalizedName(name);

  // Shared and frozen, for `console/querySpec.ts`'s reason.
  const availabilitySpec = useMemo<RequestForQueries>(() => {
    if (!shouldCheckAvailability(name)) return EMPTY_QUERY_SPEC;
    return {
      availability: {
        query: api.functions.names.checkNameAvailable,
        args: { name: normalized },
      },
    };
  }, [name, normalized]);

  const availabilityResults = useQueries(availabilitySpec);
  const availability = usable<NameAvailability>(availabilityResults.availability);
  const status = nameStatus(name, availability);

  const setName = useCallback((value: string) => {
    setNameRaw(value);
    setClaimFailure(null);
  }, []);

  const claim = useCallback(async () => {
    if (status.kind !== "available" || claiming) return;
    setClaiming(true);
    setClaimFailure(null);
    try {
      // No `structureTemplate`: the layout is decided by what the fork does
      // with the bucket (`applyStructure` below), never presumed at create.
      const result = await createWorkspace({
        slug: status.normalized,
        displayName: status.normalized,
        kind: "personal",
      });
      trackEvent("workspace_created", { kind: "personal" });
      setClaimed({ workspaceId: result.workspaceId, slug: result.slug });
      go(afterName());
    } catch (error) {
      setClaimFailure(describeCreateFailure(error));
    } finally {
      setClaiming(false);
    }
  }, [claiming, createWorkspace, go, status]);

  // ── The storage track ───────────────────────────────────────────────────────
  const bindStorage = useAction(api.functions.storage.bindStorage);
  const [submitted, setSubmitted] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  const bindingSpec = useMemo<RequestForQueries>(() => {
    if (claimed === null) return EMPTY_QUERY_SPEC;
    return {
      binding: {
        query: api.functions.storage.getStorageBinding,
        args: { workspaceId: claimed.workspaceId },
      },
    };
  }, [claimed]);

  const bindingResults = useQueries(bindingSpec);
  const binding = usable<(WatchedBinding & { scaffoldReason?: string; scaffoldQueuedAt?: number }) | null>(
    bindingResults.binding,
  );

  const connectState = connectProgress({ submitted, binding, timedOut });

  const managed = useManagedOffer({
    workspaceId: claimed?.workspaceId ?? null,
    returned: options.checkout ?? null,
    slowAfter: options.settlingSlowAfter,
  });

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  useEffect(() => clearTimer, [clearTimer]);

  const connect = useCallback(
    async (values: ConnectFormValues) => {
      if (claimed === null) throw new Error("No workspace to connect a bucket to.");
      setSubmitted(true);
      setTimedOut(false);
      clearTimer();
      timer.current = setTimeout(() => setTimedOut(true), CONNECT_TIMEOUT_MS);
      try {
        const args = toBindStorageArgs(values, claimed.workspaceId);
        const result = await bindStorage({
          ...args,
          workspaceId: claimed.workspaceId,
          provider: args.provider as Provider,
        });
        return { status: result.status };
      } catch (error) {
        // The form owns the failure display for a *rejected* bind.
        clearTimer();
        setSubmitted(false);
        throw error;
      }
    },
    [bindStorage, claimed, clearTimer],
  );

  /*
    "Start fresh" means the canvas's promise: our bucket, *with* the standard
    five folders in it, and then the console. So once a bucket we made is
    verified, the standard layout is asked for here rather than on a screen of
    its own. Best-effort on purpose: a layout that fails to queue leaves an
    empty bucket, which the console already offers to lay out (`SetupPrompt`)
    — a failure here is never a reason to hold somebody out of their workspace.

    A bucket somebody brought is reported on first, and gets the same five
    folders only when the report found it empty — nobody is asked which
    folders they want (decided by the owner, 2026-10-16). A bucket with notes
    in it is never laid out: `finishDryRun` below.
  */
  const applyStructure = useMutation(api.functions.workspaces.applyStructure);
  // Once per run. A refusal goes to the console rather than round again:
  // retrying here is how a refusal becomes a stream of mutations.
  const layoutAttempted = useRef(false);
  const layOutFreshBucket = useCallback(async () => {
    if (claimed === null || layoutAttempted.current) return;
    layoutAttempted.current = true;
    // `created` is a layout already written (a Stripe return can land after
    // it); `existing-context` is somebody's notes. Everything else on a bucket
    // we just made is empty — `features/console/setup.ts` has the vocabulary.
    const reason = binding?.scaffoldReason;
    if (reason !== "created" && structureStepFor(reason).kind === "ask") {
      try {
        const args = toApplyStructureArgs(claimed.workspaceId, "para", []);
        await applyStructure({ ...args, workspaceId: claimed.workspaceId });
      } catch {
        // See above: the console offers it again.
      }
    }
    /*
      Straight to the console, without waiting for the folders to land.

      Queuing returns at once and the job takes a few seconds. The console is
      where those seconds are spent: the mutation above has stamped the
      binding (`scaffoldQueuedAt`) before it resolves, so the console opens
      already knowing a layout is on its way and draws the folders being
      written (`LayingOutFolders`) rather than a privacy warning about a
      `privacy.md` that does not exist yet. The owner asked for it there
      rather than on a screen of its own here (2026-09-25).
    */
    go("console");
  }, [applyStructure, binding?.scaffoldReason, claimed, go]);

  /**
   * The probe landing is what moves the flow on — not the action returning.
   * `bindStorage` resolves as soon as the row is written, while the bucket is
   * still `unverified`.
   */
  useEffect(() => {
    if (step !== "storage") return;
    if (connectState.kind !== "connected") return;
    clearTimer();
    // Submitting the connect form is what makes it their bucket.
    const landed: StorageRoute = submitted ? "byo" : "managed";
    setRoute(landed);
    if (landed === "managed") void layOutFreshBucket();
    else go(afterStorage("connected", landed));
  }, [clearTimer, connectState.kind, go, layOutFreshBucket, step, submitted]);

  /*
    A bucket we made, still waiting out its new key, with the folders already
    queued by the control plane (`managedProvisioningFns/complete.ts`): the
    console is where that wait is spent, drawing the folders arriving, so the
    first run hands over the moment the row exists. That wait was the "taking
    time to set up your account" the owner asked about (2026-10-28) — up to two
    minutes of Cloudflare propagating a key, on a screen of its own.
  */
  const queuedOnBind = binding?.status === "unverified" && typeof binding.scaffoldQueuedAt === "number";
  useEffect(() => {
    if (step !== "storage" || submitted || !queuedOnBind) return;
    clearTimer();
    setRoute("managed");
    go("console");
  }, [clearTimer, go, queuedOnBind, step, submitted]);

  // ── Step 2 ──────────────────────────────────────────────────────────────────
  // Storage we run, with no price, wherever it can be started; the priced
  // offer only where this deployment sells (dormant while Context is free).
  const forkOffer: ForkOffer =
    managed.ours !== null
      ? { kind: "free" }
      : managed.selling && managed.available
        ? { kind: "paid", price: managed.price, founding: managed.founding }
        : null;

  const pickManaged = useCallback(() => {
    setRoute("managed");
    if (managed.ours !== null) {
      // No confirmation screen: nothing is charged, so there is nothing to
      // confirm. The start lands on the settling screen.
      managed.ours.onChoose();
      return;
    }
    managed.choose();
    setStep("storage");
  }, [managed]);

  // The free start is a mutation; once it lands the settling screen takes over.
  useEffect(() => {
    if (step === "fork" && managed.mode === "settling") setStep("storage");
  }, [managed.mode, step]);

  /*
    No storage question (SUPA-199 step 2): where the free start is on offer it
    is taken for the person, once per run. A failure comes back as `ask`, so
    the fork is drawn with our sentence and its own "Start fresh" to retry.
  */
  const forkFailure = step === "fork" ? managed.failure : undefined;
  const fork = forkStage(forkOffer, managed.answered !== false, forkFailure);
  const autoStarted = useRef(false);
  useEffect(() => {
    if (step !== "fork" || fork !== "start" || autoStarted.current) return;
    autoStarted.current = true;
    pickManaged();
  }, [fork, pickManaged, step]);

  const pickOwn = useCallback(() => {
    setRoute("byo");
    setStep("storage");
  }, []);

  // ── The report ──────────────────────────────────────────────────────────────
  const dryRun = useMemo(
    () => (binding ? dryRunReport(binding as unknown as DryRunBinding) : null),
    [binding],
  );
  const finishDryRun = useCallback(() => {
    if (laysOutAfterDryRun(binding?.scaffoldReason)) void layOutFreshBucket();
    else go(afterDryRun());
  }, [binding?.scaffoldReason, go, layOutFreshBucket]);

  const leaveStorage = useCallback(
    (outcome: StorageOutcome) => go(afterStorage(outcome, route)),
    [go, route],
  );
  const skipStorage = useCallback(() => leaveStorage("skipped"), [leaveStorage]);
  const continuePastStorage = useCallback(() => leaveStorage("unverified"), [leaveStorage]);

  return {
    step,
    shape: { route },
    owned: ownedContexts(workspaces),
    claimed,
    finished,

    name,
    setName,
    nameStatus: status,
    claiming,
    claimFailure,
    claim,
    canClaim: canClaim(status) && !claiming,

    forkOffer,
    pickManaged,
    pickOwn,
    startingFree: managed.startingFree,
    forkFailure,
    /** Whether the fork is asked, waited on, or answered for them. */
    forkStage: fork,

    connect,
    connectState,
    managed: managed.available || managed.mode !== "choose" ? managed : null,
    skipStorage,
    continuePastStorage,
    dryRun,
    finishDryRun,
  };
}
