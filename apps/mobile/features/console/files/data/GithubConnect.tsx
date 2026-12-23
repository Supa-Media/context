/**
 * GitHub's two steps in Connect a source: board 02b, what it reads and fills before anyone approves it, with
 * Connect GitHub (read-only), which opens GitHub's install page in a window of its own; and board 02c, the
 * repositories to read once it is connected (all of them until the owner picks). The calls and the window are
 * `githubSync.ts`'s; this file only draws and hands on.
 */

import { useEffect, useRef, useState } from "react";
import { Switch } from "../../../design/components/Switch";
import { StatusWords } from "../../../design/components/StatusWords";
import { FlowGroup } from "../../../flow/Flow";
import { RowButton, SettingsRow } from "../../settings/rows/SettingsRow";
import { Foot, Problem } from "./connectParts";
import { GITHUB_DATASETS, type GithubRepo } from "./githubSync";

/** What the dialog hands GitHub's steps: each resolves to null once done, or the sentence saying why not. */
export interface GithubFlow {
  /**
   * Make the source's folder and sheets if missing, open GitHub, and finish the install when it sends the owner back.
   * `onStep("connecting")` is called once GitHub has sent the owner back and the gateway is finishing it.
   */
  readonly begin: (onStep?: (step: "connecting") => void) => Promise<string | null>;
  readonly repos: () => Promise<{ repos: GithubRepo[]; picked: string[] | null } | string>;
  readonly pick: (names: readonly string[]) => Promise<string | null>;
}

/** What each one holds, in words; the full columns are the folder's own. */
const GITHUB_SAYS: Readonly<Record<(typeof GITHUB_DATASETS)[number], string>> = {
  "pull-requests": "Who, when, and whether it merged",
  deploys: "Where, when, and how it went",
  "workflow-runs": "Which branch, when, and how it ended",
};

/** Board 02b. */
export function GithubForm({ flow, onConnected, onClose }: { flow: GithubFlow; onConnected: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // "github" while the window is open; "connecting" once GitHub sent the owner back.
  const [step, setStep] = useState<"github" | "connecting">("github");
  const begin = async () => {
    setBusy(true);
    setStep("github");
    setProblem(null);
    const why = await flow.begin((next) => setStep(next)).catch(() => "That did not work. Try again.");
    setBusy(false);
    if (why === null) onConnected();
    else setProblem(why);
  };
  return (
    <>
      <FlowGroup testID="connect-github">
        <SettingsRow icon="shield" title="Read-only, every hour" value="Starts with the last 90 days" />
      </FlowGroup>
      <FlowGroup title="What it fills">
        {GITHUB_DATASETS.map((dataset) => (
          <SettingsRow key={dataset} icon="grid" title={sentence(dataset)} value={GITHUB_SAYS[dataset]} testID={`github-set-${dataset}`} />
        ))}
        <Problem text={problem} />
      </FlowGroup>
      <Foot
        note={busy ? (step === "connecting" ? "GitHub sent you back. Context is connecting it." : "Finish on GitHub, in the window that opened") : null}
        busy={busy}
        ready={!busy}
        label="Connect"
        accessibilityLabel="Connect GitHub, read-only"
        busyLabel={step === "connecting" ? "Connecting…" : "Waiting for GitHub…"}
        onMake={() => void begin()}
        onClose={onClose}
        testID="connect-github-make"
      />
    </>
  );
}

/** "pull-requests" and "merge_commit" as somebody would say them. */
function sentence(name: string): string {
  const words = name.replace(/[-_]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Board 02c. `firstRun`: the owner has just connected, so the first sync is still to come. */
export function GithubRepos({ flow, firstRun = false, onClose }: { flow: GithubFlow; firstRun?: boolean; onClose: () => void }) {
  const [repos, setRepos] = useState<GithubRepo[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The list is asked once per open, and again only on Try again: `flow` is a new object on every redraw of the parent.
  const [listProblem, setListProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const flowRef = useRef(flow);
  flowRef.current = flow;
  useEffect(() => {
    let live = true;
    void flowRef.current.repos().then((answer) => {
      if (!live) return;
      if (typeof answer === "string") {
        setListProblem(answer);
        setRepos([]);
        return;
      }
      setRepos(answer.repos);
      setPicked(new Set(answer.picked ?? answer.repos.slice(0, 10).map((repo) => repo.name)));
    });
    return () => {
      live = false;
    };
  }, [tries]);
  const retry = () => {
    setListProblem(null);
    setRepos(null);
    setTries((n) => n + 1);
  };
  const toggle = (name: string) =>
    setPicked((now) => {
      const next = new Set(now);
      if (next.has(name)) next.delete(name);
      else if (next.size < 10) next.add(name);
      return next;
    });
  const start = async () => {
    setBusy(true);
    setProblem(null);
    const why = await flow.pick([...picked]).catch(() => "That did not work. Try again.");
    setBusy(false);
    if (why === null) onClose();
    else setProblem(why);
  };
  return (
    <>
      <FlowGroup>
        <SettingsRow
          icon="shield"
          title="Read-only, by you"
          value={firstRun ? "Syncing for the first time, then every hour" : "Syncs every hour"}
          control={<StatusWords tone="ok">Connected</StatusWords>}
        />
      </FlowGroup>
      <FlowGroup title="Repositories to read" aside="At most 10" testID="github-repos">
        {repos === null ? (
          <SettingsRow logo="github" title="Asking GitHub…" />
        ) : listProblem !== null ? (
          <SettingsRow logo="github" title={listProblem} wrap control={<RowButton label="Try again" onPress={retry} testID="github-repos-retry" />} />
        ) : repos.length === 0 ? (
          <SettingsRow logo="github" title="None yet" value="Add some to the app's installation on GitHub" wrap />
        ) : (
          repos.map((repo) => (
            <SettingsRow
              key={repo.name}
              logo="github"
              title={repo.name}
              value={repo.private ? "Private" : null}
              control={
                <Switch
                  value={picked.has(repo.name)}
                  onValueChange={() => toggle(repo.name)}
                  label={repo.name}
                  disabled={busy || (!picked.has(repo.name) && picked.size >= 10)}
                  testID={`github-repo-${repo.name}`}
                />
              }
            />
          ))
        )}
        <Problem text={problem} />
      </FlowGroup>
      <Foot busy={busy} ready={!busy && picked.size > 0} label="Start syncing" busyLabel="Syncing…" onMake={() => void start()} onClose={onClose} testID="github-repos-start" />
    </>
  );
}
