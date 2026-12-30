import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { StatusWords } from "../../design/components/StatusWords";
import { exportName, type WorkspaceExport } from "../files/workspaceExport";
import { selectedContext, type ConsoleData } from "../types";
import { downloadEverything } from "./downloadEverything";
import { RowButton, RowButtons, RowControls, RowDetail, RowNote, SettingsRow } from "./rows/SettingsRow";

const absent = () => null;
const ignore = () => () => {};

export function useExportVisible(job?: WorkspaceExport) {
  const visible = () => !!job?.snapshot() && !job.snapshot()?.hidden;
  return useSyncExternalStore(job?.subscribe ?? ignore, visible, visible);
}

/** A Settings row and a Browse notice share the same receipt and controls. */
type Props = {
  data: ConsoleData;
  testID?: string;
  browse?: boolean;
  how?: ReactNode;
};

export function DownloadRow(props: Props) {
  return (
    <>
      <ExportRow {...props} />
      <ExportRow data={props.data} browse={props.browse} images testID={props.testID && props.testID + "-images"} />
    </>
  );
}

function ExportRow({ data, testID, browse, how, images = false }: Props & { images?: boolean }) {
  const job = images ? data.files.imageExport : data.files.workspaceExport;
  const receipt = useSyncExternalStore(job?.subscribe ?? ignore, job?.snapshot ?? absent, absent);
  const [scopeOpen, setScopeOpen] = useState<boolean>();
  if (data.demo || (browse && (!receipt || receipt.hidden))) return null;
  const running = receipt?.state === "running";
  const name = receipt?.name ?? exportName((selectedContext(data)?.slug ?? "context") + (images ? "-images" : ""));
  const web = Platform.OS === "web";
  const expanded = scopeOpen ?? !receipt;
  const label = receipt?.hidden ? "Show details" : running ? "Preparing" : !receipt ? "Download"
    : receipt.state === "complete" ? "Download again" : "Try again";
  const button = web ? (
    <RowButton
      testID={testID}
      label={label}
      accessibilityLabel={label + " · " + name}
      disabled={running && !receipt?.hidden}
      onPress={receipt?.hidden ? job?.show : () => {
        setScopeOpen(undefined);
        downloadEverything(data, images);
      }}
    />
  ) : null;
  const title = images ? "Download images" : "Download a copy of notes";
  return (
    <>
      {!browse && (
        <SettingsRow
          icon="archive"
          title={title}
          value={name}
          disclosure={{
            open: expanded,
            label: "What’s in " + name,
            onToggle: () => setScopeOpen(!expanded),
          }}
          wrap
          control={how ? <RowControls>{how}{button}</RowControls> : button}
          testID={testID === "settings-download" ? "settings-row-download" : undefined}
        />
      )}
      {!browse && expanded && (
        <RowDetail attached>
          <RowNote small>{images
            ? "Uploaded images from notes you can open. Web images and other attachments are excluded."
            : "Notes and sheets with original links. Images download separately. Includes access details, old copies, Messages backups and Tex and bot chats when available."}</RowNote>
          <RowNote small>{web ? "Your browser uses Downloads or asks where to save." : "Open Settings in a browser to download the ZIP."}</RowNote>
        </RowDetail>
      )}
      {receipt && !receipt.hidden && (
        <RowDetail attached={!browse}>
          <View role="status" accessibilityLiveRegion="polite">
            <StatusWords tone={running ? "track" : receipt.state === "complete" ? "done" : receipt.state === "failed" ? "blocked" : "waiting"}>
              {browse ? name + " · " : ""}{receipt.stage}
            </StatusWords>
            <RowNote small>{receipt.detail}</RowNote>
          </View>
          <RowButtons>
            <RowButton label="Hide" accessibilityLabel={"Hide details for " + name} onPress={job?.hide} />
            {running ? <RowButton label="Cancel" accessibilityLabel={images ? "Cancel image download" : "Cancel download"} onPress={job?.cancel} /> : browse ? button : null}
          </RowButtons>
        </RowDetail>
      )}
    </>
  );
}
