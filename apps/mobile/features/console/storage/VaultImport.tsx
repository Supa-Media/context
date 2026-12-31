import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import {
  DESTRUCTIVE_ACTION_ACKNOWLEDGEMENT,
  matchesDestructiveActionAcknowledgement,
} from "@context/shared";
import { StatusWords } from "../../design/components/StatusWords";
import { FormError } from "../../design/components/Input";
import { useThemedStyles, type Colors } from "../../design/theme";
import { FlowButton, FlowField, FlowFoot, FlowGroup, FlowModal, FlowNote, type FlowBar } from "../../flow/Flow";
import { RowButton, SettingsRow } from "../settings/rows/SettingsRow";
import { pickObsidianVault } from "../../onboarding/vaultPicker";
import {
  batchVaultFiles,
  formatVaultBytes,
  planVaultFiles,
  vaultFingerprint,
  vaultPlanForStrategy,
  type VaultImportStrategy,
  type VaultPlan,
} from "../../onboarding/vaultImport";
import { planVaultPictures } from "../../onboarding/vaultPictures";
import { radii } from "../../design/tokens/radii";

type UploadState =
  | { kind: "idle" }
  | { kind: "clearing"; completed: number; total: number; phase: "counting" | "deleting" }
  | { kind: "uploading"; completed: number; total: number }
  | { kind: "complete"; created: number; skipped: number }
  | {
      kind: "failed";
      stage: "counting" | "clearing" | "uploading";
      message: string;
      completed: number;
      total: number;
    };

interface VaultJobStatus {
  jobId: Id<"vaultImportJobs">;
  strategy: VaultImportStrategy;
  status: "active" | "paused" | "complete";
  totalFiles: number;
  completedFiles: number;
  createdFiles: number;
  skippedFiles: number;
  completedBatches?: number[];
  replacement?: {
    phase: "counting" | "deleting" | "uploading";
    totalObjects: number;
    deletedObjects: number;
  };
}

function importPercent(completed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((completed / total) * 100)));
}

function ImportProgress({
  completed,
  total,
}: {
  completed: number;
  total: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const percent = importPercent(completed, total);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: total, now: completed }}
      style={styles.progressTrack}
    >
      <View style={[styles.progressFill, { width: `${percent}%` }]} />
    </View>
  );
}

/**
 * Import notes: a page over Settings' Storage.
 *
 * It stays mounted while it is closed, because the upload runs here: closing
 * the page puts it away, and an import under way carries on until the tab
 * goes. How the notes should join what is there is chosen first, by the row's
 * own button, which then asks for the folder.
 */
export function VaultImport({ workspaceId, open, onClose, testIDPrefix = "vault" }: { workspaceId: Id<"workspaces">; open: boolean; onClose: () => void; testIDPrefix?: string }) {
  const importBatch = useAction(api.functions.files.importVaultJobBatch);
  const clearReplacementBatch = useAction(api.functions.files.clearVaultImportBatch);
  const startJob = useMutation(api.functions.files.startVaultImport);
  const pauseJob = useMutation(api.functions.files.pauseVaultImport);
  const existingJob = useQuery(api.functions.files.latestVaultImportJob, { workspaceId });
  return (
    <VaultImportBody
      workspaceId={workspaceId}
      open={open}
      onClose={onClose}
      existingJob={existingJob ?? undefined}
      startJob={startJob}
      importBatch={importBatch}
      clearReplacementBatch={clearReplacementBatch}
      pauseJob={pauseJob}
      testIDPrefix={testIDPrefix}
    />
  );
}

/** Hook-free seam for render tests and fixtures. */
export function VaultImportBody({
  workspaceId,
  open = true,
  onClose = () => {},
  existingJob,
  startJob,
  importBatch,
  clearReplacementBatch,
  pauseJob,
  testIDPrefix = "vault",
}: {
  workspaceId: Id<"workspaces">;
  open?: boolean;
  onClose?: () => void;
  existingJob?: Omit<VaultJobStatus, "jobId"> & {
    jobId?: Id<"vaultImportJobs">;
  };
  startJob: (args: {
    workspaceId: Id<"workspaces">;
    strategy: VaultImportStrategy;
    sourceFingerprint: string;
    totalFiles: number;
    totalBytes: number;
    totalBatches: number;
    confirmation?: string;
  }) => Promise<VaultJobStatus>;
  importBatch: (args: {
    workspaceId: Id<"workspaces">;
    jobId: Id<"vaultImportJobs">;
    sourceFingerprint: string;
    batchIndex: number;
    files: { path: string; bytes: ArrayBuffer; contentType: string; picture?: true }[];
  }) => Promise<VaultJobStatus>;
  clearReplacementBatch?: (args: {
    workspaceId: Id<"workspaces">;
    jobId: Id<"vaultImportJobs">;
    sourceFingerprint: string;
  }) => Promise<VaultJobStatus>;
  pauseJob?: (args: {
    workspaceId: Id<"workspaces">;
    jobId: Id<"vaultImportJobs">;
  }) => Promise<unknown>;
  testIDPrefix?: string;
}) {
  const [strategy, setStrategy] = useState<VaultImportStrategy | null>(existingJob?.strategy ?? null);
  const [confirming, setConfirming] = useState(false);
  const [plan, setPlan] = useState<VaultPlan | null>(null);
  const [replaceConfirmation, setReplaceConfirmation] = useState("");
  const [picking, setPicking] = useState(false);
  const [pickingUnavailable, setPickingUnavailable] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [upload, setUpload] = useState<UploadState>({ kind: "idle" });
  const busy = picking || upload.kind === "uploading" || upload.kind === "clearing";
  const unfinished = existingJob !== undefined && existingJob.status !== "complete";

  useEffect(() => {
    if (strategy === null && existingJob?.strategy !== undefined)
      setStrategy(existingJob.strategy);
  }, [existingJob?.strategy, strategy]);

  /** Back to the three choices. */
  const startOver = () => {
    setConfirming(false);
    setPlan(null);
    setPickError(null);
    setPickingUnavailable(false);
    setUpload({ kind: "idle" });
    setReplaceConfirmation("");
  };

  const select = async (strategy: VaultImportStrategy) => {
    setStrategy(strategy);
    setPickingUnavailable(false);
    setPickError(null);
    setPicking(true);
    setPlan(null);
    setUpload({ kind: "idle" });
    try {
      const picked = await pickObsidianVault();
      if (picked.kind === "unavailable") {
        setPickingUnavailable(true);
        return;
      }
      if (picked.kind === "selected") {
        const nextPlan = vaultPlanForStrategy(
          await planVaultPictures(planVaultFiles(picked.files)),
          strategy,
        );
        if (nextPlan.files.length === 0) {
          setPickError(
            "No importable files were found in that folder. Choose a folder containing Markdown notes or attachments smaller than 4.5 MB.",
          );
          return;
        }
        setPlan(nextPlan);
      }
    } catch {
      setPickError(
        "Context could not read that folder. Choose it again to retry.",
      );
    } finally {
      setPicking(false);
    }
  };

  const start = async () => {
    if (plan === null || strategy === null || plan.files.length === 0 || busy)
      return;
    setUpload({ kind: "uploading", completed: 0, total: plan.files.length });
    let jobId: Id<"vaultImportJobs"> | undefined;
    let completed = 0;
    let total = plan.files.length;
    let failureStage: "counting" | "clearing" | "uploading" = "uploading";
    try {
      const batches = batchVaultFiles(plan.files);
      const sourceFingerprint = vaultFingerprint(plan, strategy);
      const job = await startJob({
        workspaceId,
        strategy,
        sourceFingerprint,
        totalFiles: plan.files.length,
        totalBytes: plan.totalBytes,
        totalBatches: batches.length,
        ...(strategy === "replace"
          ? { confirmation: DESTRUCTIVE_ACTION_ACKNOWLEDGEMENT }
          : {}),
      });
      jobId = job.jobId;
      let latest = job;
      while (latest.replacement !== undefined && latest.replacement.phase !== "uploading") {
        failureStage = latest.replacement.phase === "counting" ? "counting" : "clearing";
        completed = latest.replacement.deletedObjects;
        total = latest.replacement.totalObjects;
        if (clearReplacementBatch === undefined) {
          throw new Error("Replacement clearing is unavailable.");
        }
        setUpload({
          kind: "clearing",
          phase: latest.replacement.phase,
          completed: latest.replacement.deletedObjects,
          total: latest.replacement.totalObjects,
        });
        latest = await clearReplacementBatch({
          workspaceId,
          jobId,
          sourceFingerprint,
        });
      }
      failureStage = "uploading";
      completed = latest.completedFiles;
      total = latest.totalFiles;
      setUpload({
        kind: "uploading",
        completed: latest.completedFiles,
        total: latest.totalFiles,
      });
      const completedBatches = new Set(latest.completedBatches ?? []);
      for (const [batchIndex, batch] of batches.entries()) {
        if (completedBatches.has(batchIndex)) continue;
        const files = await Promise.all(
          batch.map(async (file) => ({
            path: file.path,
            bytes: await file.read(),
            contentType: file.contentType,
            ...(file.leaf === undefined ? {} : { picture: true as const }),
          })),
        );
        latest = await importBatch({
          workspaceId,
          jobId,
          sourceFingerprint,
          batchIndex,
          files,
        });
        completed = latest.completedFiles;
        total = latest.totalFiles;
        setUpload({
          kind: "uploading",
          completed: latest.completedFiles,
          total: latest.totalFiles,
        });
      }
      setUpload({
        kind: "complete",
        created: latest.createdFiles,
        skipped: latest.skippedFiles + plan.skipped,
      });
    } catch {
      if (jobId !== undefined && pauseJob !== undefined) {
        try {
          await pauseJob({ workspaceId, jobId });
        } catch {
          // The progress row already lives in Convex. A failed pause marker
          // must not replace the original upload failure or lose that count.
        }
      }
      setUpload({
        kind: "failed",
        stage: failureStage,
        completed,
        total,
        message: "Resume, or choose the same folder later: it carries on from here.",
      });
    }
  };

  if (!open) return null;

  const problems = (
    <>
      {pickingUnavailable ? <FlowNote tone="warn">Folders can be chosen in the Mac app and on the web</FlowNote> : null}
      {pickError !== null ? <FormError headline="That folder is not ready to import." next={pickError} /> : null}
    </>
  );
  const page = (title: string, bar: FlowBar, body: ReactNode) => (
    <FlowModal title={title} bar={bar} onRequestClose={bar.back?.onPress ?? onClose}>
      <View style={PAGE} testID={`${testIDPrefix}-import`}>
        {body}
      </View>
    </FlowModal>
  );
  const toStorage: FlowBar = { back: { label: "Storage", onPress: onClose, testID: `${testIDPrefix}-close` } };
  const toChoices: FlowBar = { back: { label: "Import notes", onPress: startOver, testID: `${testIDPrefix}-back` } };

  if (upload.kind === "complete") {
    const finish = () => {
      startOver();
      onClose();
    };
    return page(
      "Import complete",
      { back: { label: "Storage", onPress: finish, testID: `${testIDPrefix}-close` } },
      <>
        <FlowGroup>
          <SettingsRow
            icon="folder"
            title={`${filesWord(upload.created)} uploaded`}
            value={upload.skipped > 0 ? `${upload.skipped} already there or skipped` : null}
            control={<StatusWords tone="ok">Done</StatusWords>}
          />
        </FlowGroup>
        <FlowFoot>
          <FlowButton kind="primary" label="Done" onPress={finish} testID={`${testIDPrefix}-continue`} />
        </FlowFoot>
      </>,
    );
  }

  if (upload.kind === "uploading" || upload.kind === "clearing") {
    const counting = upload.kind === "clearing" && upload.phase === "counting";
    return page(
      upload.kind === "uploading" ? "Importing notes" : "Replacing everything",
      toStorage,
      <>
        <FlowGroup>
          <SettingsRow
            icon={upload.kind === "uploading" ? "folder" : "trash"}
            title={
              counting
                ? "Counting the files here"
                : upload.kind === "uploading"
                  ? `${upload.completed} of ${upload.total} files uploaded`
                  : `${upload.completed} of ${upload.total} files deleted`
            }
            value={counting ? null : `${importPercent(upload.completed, upload.total)}%`}
            control={<StatusWords tone="waiting">Working</StatusWords>}
          />
          {counting ? null : <ImportProgress completed={upload.completed} total={upload.total} />}
        </FlowGroup>
        <FlowNote>Keep this tab open. If it closes, choose the same folder to carry on.</FlowNote>
      </>,
    );
  }

  if (upload.kind === "failed") {
    return page(
      "Import paused",
      toStorage,
      <>
        <FlowGroup>
          <SettingsRow
            icon={upload.stage === "uploading" ? "folder" : "trash"}
            title={
              upload.stage === "counting"
                ? "Stopped while counting the files here"
                : `Stopped at ${upload.completed} of ${upload.total} files ${upload.stage === "clearing" ? "deleted" : "uploaded"}`
            }
            value={upload.stage === "counting" ? null : `${importPercent(upload.completed, upload.total)}%`}
          />
          {upload.stage === "counting" ? null : <ImportProgress completed={upload.completed} total={upload.total} />}
        </FlowGroup>
        <FlowNote tone="warn">{upload.message}</FlowNote>
        {problems}
        <FlowFoot>
          <FlowButton label="Another folder" disabled={busy || strategy === null} onPress={() => void select(strategy!)} testID={`${testIDPrefix}-another`} />
          <FlowButton kind="primary" label="Resume" disabled={busy || plan === null} onPress={() => void start()} testID={`${testIDPrefix}-upload`} />
        </FlowFoot>
      </>,
    );
  }

  if (plan !== null && strategy !== null) {
    const replacing = strategy === "replace";
    return page(
      "Ready to import",
      unfinished ? toStorage : toChoices,
      <>
        <FlowGroup>
          <SettingsRow
            icon="folder"
            title={`${filesWord(plan.files.length)} · ${formatVaultBytes(plan.totalBytes)}`}
            value={plan.skipped > 0 ? `${plan.skipped} skipped` : plan.rootName}
            control={<RowButton label="Change" accessibilityLabel="Choose another folder" disabled={busy} onPress={() => void select(strategy)} testID={`${testIDPrefix}-another`} />}
          />
          <SettingsRow
            icon={CHOICES[strategy].icon}
            title={CHOICES[strategy].title}
            value={strategy === "folder" ? `Imports / ${plan.rootName}` : CHOICES[strategy].value}
          />
        </FlowGroup>
        {problems}
        <FlowNote>
          {replacing ? "Ask everyone to stop editing until it finishes, and keep this tab open." : "Keep this tab open while it uploads."}
        </FlowNote>
        <FlowFoot>
          <FlowButton label="Cancel" disabled={busy} onPress={unfinished ? onClose : startOver} testID={`${testIDPrefix}-cancel`} />
          <FlowButton
            kind="primary"
            {...(replacing ? { tone: "danger" as const } : {})}
            label={replacing ? "Replace" : "Import"}
            accessibilityLabel={replacing ? `Delete every file here and import ${filesWord(plan.files.length)}` : `Import ${filesWord(plan.files.length)}`}
            disabled={busy}
            onPress={() => void start()}
            testID={`${testIDPrefix}-upload`}
          />
        </FlowFoot>
      </>,
    );
  }

  if (unfinished) {
    const clearing = existingJob.replacement !== undefined && existingJob.replacement.phase !== "uploading" ? existingJob.replacement : null;
    const done = clearing === null ? existingJob.completedFiles : clearing.deletedObjects;
    const total = clearing === null ? existingJob.totalFiles : clearing.totalObjects;
    const counting = clearing?.phase === "counting";
    return page(
      "Finish this import",
      toStorage,
      <>
        <FlowGroup>
          <SettingsRow
            icon={clearing === null ? "folder" : "trash"}
            title={counting ? "Stopped while counting the files here" : `${done} of ${total} files ${clearing === null ? "uploaded" : "deleted"}`}
            value={counting ? null : `${importPercent(done, total)}%`}
          />
          {counting ? null : <ImportProgress completed={done} total={total} />}
        </FlowGroup>
        {problems}
        <FlowNote>Choose the same folder to carry on. Nothing uploads twice.</FlowNote>
        <FlowFoot>
          <FlowButton
            kind="primary"
            label={picking ? "Reading…" : "Choose folder"}
            disabled={busy}
            onPress={() => void select(existingJob.strategy)}
            testID={`${testIDPrefix}-choose`}
          />
        </FlowFoot>
      </>,
    );
  }

  if (confirming) {
    return page(
      "Replace everything?",
      toChoices,
      <>
        <FlowGroup>
          <SettingsRow icon="trash" title="Every file here is deleted" value="Notes, attachments and who can see them. This can't be undone" wrap />
          <FlowField
            label={`Type “${DESTRUCTIVE_ACTION_ACKNOWLEDGEMENT}”`}
            value={replaceConfirmation}
            onChangeText={setReplaceConfirmation}
            autoCapitalize="none"
            autoCorrect={false}
            testID={`${testIDPrefix}-replace-confirmation`}
          />
        </FlowGroup>
        {problems}
        <FlowFoot>
          <FlowButton label="Cancel" disabled={busy} onPress={startOver} testID={`${testIDPrefix}-cancel`} />
          <FlowButton
            kind="primary"
            tone="danger"
            label={picking ? "Reading…" : "Replace"}
            accessibilityLabel="Choose the folder that replaces everything"
            disabled={busy || !matchesDestructiveActionAcknowledgement(replaceConfirmation)}
            onPress={() => void select("replace")}
            testID={`${testIDPrefix}-choose`}
          />
        </FlowFoot>
      </>,
    );
  }

  return page(
    "Import notes",
    toStorage,
    <>
      <FlowGroup>
        {(["merge", "folder", "replace"] as const).map((each) => (
          <SettingsRow
            key={each}
            icon={CHOICES[each].icon}
            title={CHOICES[each].title}
            value={CHOICES[each].value}
            control={
              <RowButton
                label={each === "replace" ? "Replace" : picking && strategy === each ? "Reading…" : "Choose"}
                {...(each === "replace" ? { tone: "danger" as const } : {})}
                accessibilityLabel={each === "replace" ? "Replace everything" : `${CHOICES[each].title}: choose a folder`}
                disabled={busy}
                onPress={() => {
                  if (each !== "replace") return void select(each);
                  setPickError(null);
                  setPickingUnavailable(false);
                  setConfirming(true);
                }}
                testID={`${testIDPrefix}-${each}`}
              />
            }
          />
        ))}
      </FlowGroup>
      {problems}
    </>,
  );
}

const CHOICES = {
  merge: { icon: "folder", title: "Add to my notes", value: "Keeps folders, skips duplicates" },
  folder: { icon: "archive", title: "Keep in one folder", value: "Under Imports" },
  replace: { icon: "trash", title: "Replace everything", value: "Deletes every file here first" },
} as const;

/** The page's own gap, for a body drawn in one box. */
const PAGE = { gap: 28 } as const;

const filesWord = (count: number): string => `${count} ${count === 1 ? "file" : "files"}`;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    progressTrack: { height: 4, marginBottom: 8, overflow: "hidden", borderRadius: radii.pill, backgroundColor: colors.line },
    progressFill: { height: "100%", borderRadius: radii.pill, backgroundColor: colors.accent },
  });
