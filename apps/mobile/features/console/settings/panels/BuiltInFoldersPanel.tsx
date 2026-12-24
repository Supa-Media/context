/**
 * Settings › Built-in folders: every job, what Context does with it, and the
 * folder doing it wherever it is nested (owner, 2026-10-18, "Built-in folder
 * jobs" boards 2, 4 and 6; `docs/decisions/app-and-console/folder-jobs.md`).
 *
 * Three groups: needed (can move, never removed), made when used (Tex,
 * Website), optional (Clients, Teams, Products). The Inbox's own folders are
 * one sentence under the Inbox, not a row each. "Change" picks any folder and
 * nothing moves; guesses from an import's folder names come first, each with
 * its reason. Only an owner is offered changes: the server says so too.
 */

import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { PlacePicker } from "../../files/PlacePicker";
import { toFileError, type FileBrowser } from "../../files/browser";
import { groupedJobs, inboxPartsLine, pathCrumbs, type FolderJobRow, type FolderJobsAnswer } from "../../files/folderJobsView";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { settingsSectionLabel } from "../sections";

export function BuiltInFoldersPanel({ files }: { files: FileBrowser }) {
  const [answer, setAnswer] = useState<FolderJobsAnswer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const read = files.folderJobs;
  const write = files.setFolderJob;

  const reload = useCallback(async () => {
    if (read === undefined) return;
    try {
      setAnswer(await read());
    } catch (failure) {
      setProblem(toFileError(failure).message);
    }
  }, [read]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** Run one change, show the server's sentence if it refuses, and read the jobs again. */
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      setPicking(null);
    } catch (failure) {
      setProblem(toFileError(failure).message);
    }
    await reload();
    setBusy(false);
  }

  return (
    <SettingsPage title={settingsSectionLabel("folders")}>
      {read === undefined || answer === null ? (
        <SettingsGroup>
          <SettingsRow icon="folder" title={read === undefined ? "Sign in to see these" : (problem ?? "Loading")} />
        </SettingsGroup>
      ) : (
        <>
          {answer.guesses.length > 0 && write !== undefined ? (
            <Guesses answer={answer} busy={busy} onUse={(pairs) => run(async () => {
              for (const [job, path] of pairs) await write(job, path);
            })} />
          ) : null}
          {groupedJobs(answer).map((group) => (
            <SettingsGroup key={group.group} title={group.label} testID={`folders-group-${group.group}`}>
              {group.jobs.map((row) => (
                <JobLine
                  key={row.job}
                  row={row}
                  answer={answer}
                  busy={busy}
                  picking={picking === row.job}
                  onPick={() => setPicking(picking === row.job ? null : row.job)}
                  onChoose={write === undefined ? undefined : (path) => run(() => write(row.job, path))}
                  onRemove={write === undefined ? undefined : () => run(() => write(row.job, null))}
                  onAdd={() => run(() => files.addBuiltInFolder(row.job))}
                />
              ))}
            </SettingsGroup>
          ))}
          {problem === null ? null : <RowProblem testID="folders-problem">{problem}</RowProblem>}
        </>
      )}
    </SettingsPage>
  );
}

/** "Which folders do these jobs?": the server's guesses from folder names, each with its reason (board 4). */
function Guesses({
  answer,
  busy,
  onUse,
}: {
  answer: FolderJobsAnswer;
  busy: boolean;
  onUse: (pairs: [string, string][]) => void;
}) {
  const label = (job: string) => answer.jobs.find((row) => row.job === job)?.label ?? job;
  return (
    <SettingsGroup title="Which folders do these jobs?" testID="folders-guesses">
      {answer.guesses.map((guess) => (
        <SettingsRow
          key={guess.job}
          icon="folder"
          title={`${label(guess.job)}: ${pathCrumbs(guess.path)}`}
          value={guess.why}
          control={
            <RowButton label="Use" accessibilityLabel={`Use ${pathCrumbs(guess.path)} as ${label(guess.job)}`} disabled={busy} onPress={() => onUse([[guess.job, guess.path]])} testID={`folders-guess-${guess.job}`} />
          }
        />
      ))}
      {answer.guesses.length > 1 ? (
        <SettingsRow
          title={`All ${answer.guesses.length} of them`}
          value="Nothing moves"
          control={
            <RowButton
              label="Use all"
              accessibilityLabel={`Use all ${answer.guesses.length}`}
              disabled={busy}
              onPress={() => onUse(answer.guesses.map((guess): [string, string] => [guess.job, guess.path]))}
              testID="folders-guesses-all"
            />
          }
        />
      ) : null}
    </SettingsGroup>
  );
}

function JobLine({
  row,
  answer,
  busy,
  picking,
  onPick,
  onChoose,
  onRemove,
  onAdd,
}: {
  row: FolderJobRow;
  answer: FolderJobsAnswer;
  busy: boolean;
  picking: boolean;
  onPick: () => void;
  onChoose: ((path: string) => void) | undefined;
  onRemove: (() => void) | undefined;
  onAdd: () => void;
}) {
  // Archive stays at the top, so only top folders are offered for it.
  const folders = row.job === "archive" ? answer.folders.filter((path) => !path.includes("/")) : answer.folders;
  const makeable = row.path === null && row.canChange && row.job !== "tex";
  const removable = row.canRemove && row.path !== null && onRemove !== undefined;
  const change = row.canChange && onChoose !== undefined;
  const where =
    row.path !== null
      ? pathCrumbs(row.path)
      : row.job === "tex"
        ? "Made the first time Tex is used"
        : "No folder";

  return (
    <View testID={`folders-job-${row.job}`}>
      <SettingsRow
        icon="folder"
        title={row.label}
        value={where}
        valueTestID={`folders-path-${row.job}`}
        control={
          change || makeable ? (
            <RowButton
              label={picking ? "Close" : makeable ? "Add" : "Change"}
              expanded={picking}
              accessibilityLabel={picking ? `Close ${row.label}` : `${makeable ? "Add" : "Change"} ${row.label}`}
              disabled={busy}
              // With nowhere to pick from, Add makes the folder at once.
              onPress={change ? onPick : onAdd}
              testID={makeable && !change ? `folders-add-${row.job}` : `folders-change-${row.job}`}
            />
          ) : null
        }
      />
      {picking && onChoose !== undefined ? (
        <RowDetail>
          {row.job === "inbox" && answer.inboxParts.length > 0 ? <RowNote testID="folders-inbox-parts">{inboxPartsLine(answer)}</RowNote> : null}
          {makeable ? (
            <RowButtons>
              <RowButton label="Make a new folder" disabled={busy} onPress={onAdd} testID={`folders-add-${row.job}`} />
            </RowButtons>
          ) : null}
          <PlacePicker
            folders={folders}
            rootLabel="This workspace"
            initial={row.path ?? ""}
            here={row.path}
            top={false}
            backLabel="Cancel"
            onBack={onPick}
            confirmLabel={(name) => `Use ${name} as ${row.label}`}
            onPick={(path) => onChoose(path)}
          />
          {removable && row.path !== null ? (
            <>
              <RowNote>{`Or stop using ${pathCrumbs(row.path)} as ${row.label}. It keeps everything in it.`}</RowNote>
              <RowButtons>
                <RowButton tone="danger" label="Stop using" accessibilityLabel={`Stop using ${pathCrumbs(row.path)} as ${row.label}`} disabled={busy} onPress={onRemove} testID={`folders-remove-${row.job}`} />
              </RowButtons>
            </>
          ) : null}
        </RowDetail>
      ) : null}
    </View>
  );
}
