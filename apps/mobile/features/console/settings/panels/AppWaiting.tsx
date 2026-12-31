import { useState } from "react";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem } from "../rows/SettingsRow";

/** What an app that is off still has on this device, in words, and what can be done with it. */
export interface WaitingOnDevice {
  id: string;
  /** "2 meetings aren't fully saved yet. The rest is only on this device." */
  words: string;
  /** Finish it without turning the app on, and what to say when it didn't. `null` where trying again can't help. */
  send: { label: string; busy: string; failed: string; run: () => Promise<boolean> } | null;
  /** Put the words of it on the clipboard. `null` where it has none. */
  copy: (() => Promise<boolean>) | null;
  /** What deleting takes and what it leaves, said before it does it. */
  remove: { question: string; means: string; run: () => Promise<boolean> } | null;
}

type Doing = "send" | "copy" | "remove";

/**
 * Under an app's row while it is off: nothing it recorded is dropped with it, so what is left is named here, where the
 * app was turned off. Drawn only while something waits.
 */
export function AppWaiting({ waiting }: { waiting: WaitingOnDevice }) {
  const [asking, setAsking] = useState(false);
  const [doing, setDoing] = useState<Doing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const run = async (what: Doing, act: () => Promise<boolean>, failed: string) => {
    setAsking(false);
    setProblem(null);
    setCopied(false);
    setDoing(what);
    const worked = await act().catch(() => false);
    setDoing(null);
    if (!worked) setProblem(failed);
    else if (what === "copy") setCopied(true);
  };
  const { id, words, send, copy, remove } = waiting;
  // Two lines can stand under one app, so a button said aloud says which it is about.
  const about = (label: string) => `${label}: ${words}`;
  return (
    <RowDetail attached testID={`app-waiting-${id}`}>
      {asking && remove !== null ? (
        <>
          <RowNote strong>{remove.question}</RowNote>
          <RowNote>{remove.means}</RowNote>
          <RowButtons>
            <RowButton confirm label="Delete" accessibilityLabel={`Delete. ${remove.question}`} onPress={() => void run("remove", remove.run, "It couldn't be deleted. Try again.")} testID={`app-waiting-delete-yes-${id}`} />
            <RowButton label="Keep" accessibilityLabel={`Keep. ${remove.question}`} onPress={() => setAsking(false)} testID={`app-waiting-delete-no-${id}`} />
          </RowButtons>
        </>
      ) : (
        <>
          <RowNote testID={`app-waiting-words-${id}`}>{words}</RowNote>
          <RowButtons>
            {send === null ? null : (
              <RowButton label={doing === "send" ? send.busy : send.label} accessibilityLabel={about(doing === "send" ? send.busy : send.label)} disabled={doing !== null} onPress={() => void run("send", send.run, send.failed)} testID={`app-waiting-send-${id}`} />
            )}
            {copy === null ? null : (
              <RowButton label={copied ? "Copied" : "Copy"} accessibilityLabel={about(copied ? "Copied" : "Copy")} disabled={doing !== null} onPress={() => void run("copy", copy, "It couldn't be copied. It's still on this device.")} testID={`app-waiting-copy-${id}`} />
            )}
            {remove === null ? null : (
              <RowButton label={doing === "remove" ? "Deleting…" : "Delete"} accessibilityLabel={about("Delete")} disabled={doing !== null} onPress={() => setAsking(true)} testID={`app-waiting-delete-${id}`} />
            )}
          </RowButtons>
        </>
      )}
      {problem === null ? null : <RowProblem testID={`app-waiting-problem-${id}`}>{problem}</RowProblem>}
    </RowDetail>
  );
}
