import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";

import { Switch } from "../../../design/components/Switch";
import { TextField } from "../../../design/components/Input";
import { RowButton, RowButtons, RowDetail, RowProblem, SettingsGroup, SettingsRow } from "../rows/SettingsRow";
import { foldersLine, thisMacLine, useThisMac } from "../../../tex/page/useThisMac";

/**
 * How Tex talks to this person in their own chat, in their own words, the same
 * text Tex changes when they ask it to (Dev2, 2026-11-01;
 * docs/decisions/texting-assistant/custom-instructions.md). Quick picks and
 * progress updates are retired (Dev2, 2026-11-11;
 * docs/decisions/texting-assistant/retire-settings.md); a group chat keeps its
 * own words and is changed there. A row on Tex's page (`TexPanel.tsx`): its
 * value is what they wrote, and Change opens the box under it.
 */
type Saved = { instructions?: string } | { refused: string };

/** The control plane's limit (`MAX_INSTRUCTIONS`). */
export const MAX_INSTRUCTIONS = 1_500;

/**
 * "Let Tex use this Mac", inside the Mac app only (`useThisMac` is null
 * anywhere else, so nothing is drawn). The Tex page's connect screen sends a
 * Mac owner here ("open Settings › Tex"), and the Mac app has no link to the
 * Tex page, so the switch must be here as well as on the Tex page's settings.
 */
export function ThisMac() {
  const thisMac = useThisMac();
  if (thisMac === null) return null;
  return (
    <SettingsGroup title="This Mac" testID="tex-this-mac">
      <SettingsRow
        icon="device"
        title="Let Tex use this Mac"
        value={thisMacLine(thisMac.status)}
        wrap
        control={
          thisMac.status.available ? (
            <Switch value={thisMac.status.enabled} label="Let Tex use this Mac" onValueChange={thisMac.setEnabled} testID="tex-this-mac-switch" />
          ) : null
        }
      />
      {/* Only while it is on: a folder choice for a Mac Tex can't use is noise (artboard audit, finding 1). Nor when
          the app's runner can't run, as beside the runner's own service: the line above says why. */}
      {thisMac.status.enabled && thisMac.status.state !== "failed" && thisMac.folders !== null ? (
        <SettingsRow
          icon="folder"
          title="Folders Tex can work in"
          value={foldersLine(thisMac.folders.list, thisMac.folders.failed)}
          wrap
          control={
            <RowButton
              label={thisMac.folders.list && thisMac.folders.list.length > 0 ? "Change" : "Choose"}
              onPress={thisMac.folders.choose}
              testID="tex-this-mac-folders-choose"
            />
          }
          testID="tex-this-mac-folders"
        />
      ) : null}
    </SettingsGroup>
  );
}

export function TexVoiceLive() {
  const saved = useQuery(api.functions.texStyle.myTexStyle, {});
  const save = useMutation(api.functions.texStyle.setMyTexStyle);
  // What the account holds now, so saving the box unchanged sends nothing (and keeps "Tex, undo the change" for a real one).
  const [kept, setKept] = useState("");
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    if (saved) setKept(saved.instructions ?? "");
  }, [saved]);

  /** Whether it landed. */
  async function send(text: string): Promise<boolean> {
    if (text.trim() === kept) return true;
    setProblem(false);
    try {
      const answer = (await save({ change: { replace: text } })) as Saved;
      if (!("refused" in answer)) {
        setKept(answer.instructions ?? "");
        return true;
      }
    } catch {
      // Said under the box, below.
    }
    setProblem(true);
    return false;
  }

  return <TexVoiceRow kept={kept} loading={saved === undefined} problem={problem} onSave={send} />;
}

/** What the row draws, with no client behind it. */
export function TexVoiceRow({
  kept,
  loading = false,
  problem,
  onSave,
}: {
  /** What Tex goes by now; "" is nothing asked. */
  kept: string;
  loading?: boolean;
  problem: boolean;
  onSave: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState<string | null>(null);
  const open = text !== null;
  return (
    <>
      <SettingsRow
        icon="chat"
        title="Voice"
        value={loading ? "Loading" : kept === "" ? "Tex's own" : kept.replace(/\s+/g, " ")}
        valueTestID="tex-voice-value"
        control={
          <RowButton
            label={open ? "Close" : "Change"}
            accessibilityLabel="Change how Tex talks to you"
            disabled={loading}
            expanded={open}
            onPress={() => setText(open ? null : kept)}
            testID="tex-voice-change"
          />
        }
      />
      {open ? (
        <RowDetail>
          <TextField
            label="How Tex talks to you"
            value={text}
            onChangeText={setText}
            placeholder="No emoji. Call me Sam."
            multiline
            maxLength={MAX_INSTRUCTIONS}
            testID="tex-instructions"
          />
          <RowButtons>
            <RowButton label="Save" onPress={() => void onSave(text).then((landed) => landed && setText(null))} testID="tex-save" />
            <RowButton label="Cancel" onPress={() => setText(null)} testID="tex-cancel" />
          </RowButtons>
          {problem ? <RowProblem testID="tex-unsaved">Not saved. Try again.</RowProblem> : null}
        </RowDetail>
      ) : null}
    </>
  );
}
