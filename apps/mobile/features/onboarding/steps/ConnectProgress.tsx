import { FormError } from "../../design/components/Input";
import { StatusWords } from "../../design/components/StatusWords";
import { SettingsRow } from "../../console/settings/rows/SettingsRow";
import { FlowGroup, FlowNote } from "../../flow/Flow";
import { connectProgressLabel, type ConnectState } from "../verify";

/** What is happening to a bucket somebody just pointed us at: checking, connected, or why not. */
export function ConnectProgress({ state }: { state: ConnectState }) {
  const progress = connectProgressLabel(state);
  if (state.kind === "connected") {
    return (
      <FlowGroup>
        <SettingsRow icon="shield" title="Your bucket" value="We can list it and write to it" control={<StatusWords tone="ok">Connected</StatusWords>} />
      </FlowGroup>
    );
  }
  if (state.kind === "failed") {
    return <FormError headline={state.failure.headline} next={[state.failure.next, state.failure.detail].filter(Boolean).join(" ")} />;
  }
  if (state.kind === "timeout") return <FlowNote tone="warn">{state.message}</FlowNote>;
  if (!progress) return null;
  return (
    <FlowGroup>
      <SettingsRow icon="shield" title="Your bucket" value={progress} control={<StatusWords tone="waiting">Checking</StatusWords>} wrap />
    </FlowGroup>
  );
}
