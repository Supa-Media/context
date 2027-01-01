import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { SourcesPanel } from "../settings/panels/SourcesPanel";
import { MeetingsPanel as MeetingsToday } from "../settings/panels/MeetingsPanel";
import { MeetingsOffPanel } from "../settings/panels/MeetingsOffPanel";
import { useMeetingsOn } from "../plugins/meetingsOn";
import { eitherPart } from "../../meetings/rebuiltViews";
import { MeaningSearchCardView } from "../search/MeaningSearchCard";
import type { CheckoutOutcome } from "@context/shared";
import { OverviewPanel } from "../settings/panels/OverviewPanel";
import { PremiumPanel } from "../settings/panels/PremiumPanel";
import { ConnectedAppsCard } from "../settings/AccountSections";
import { DomainSection } from "../settings/panels/DomainPanel";
import { EmojiPanel } from "../settings/panels/EmojiPanel";
import { BuiltInFoldersPanel } from "../settings/panels/BuiltInFoldersPanel";
import { HostingSection } from "../storage/hosting/HostingSection";
import { WorkspaceHosting } from "../storage/WorkspaceHosting";
import { SettingsStorageChoice, SettingsVaultImport } from "../storage/SettingsStorageChoice";
import { AppsPanel } from "../settings/panels/AppsPanel";
import { forWorkspace } from "../plugins/appsWaiting";
import { ActivityPanel } from "../settings/panels/ActivityPanel";
import { SharingSection } from "../settings/panels/SharingSection";
import { EncryptionKeysRow } from "../settings/panels/StorageTools";
import { DeleteWorkspaceCard } from "../settings/DeleteWorkspaceCard";
import { PluginsPanel } from "../settings/panels/PluginsPanel";
import { selectedContext, type ConsoleData } from "../types";
import { settingsSectionLabel, type SettingsSectionKey } from "../settings/sections";
import { SettingsGroup, SettingsPage, SettingsRow } from "../settings/rows/SettingsRow";
import { ConnectForm } from "../storage/ConnectForm";
import { isSupportedProvider } from "../storage/connect";
import { StorageRows } from "../settings/panels/StorageCard";
import { StorageMigrationCard } from "../storage/StorageMigration";
import { HANDOFF_FORM_LEDE, MOVE_FORM_WORDS, OWN_MOVE, OWN_MOVE_FORM_LEDE, TAKE_IT_WITH_YOU } from "../storage/handoff/copy";
import { LeftBehindNotice } from "../storage/handoff/LeftBehindNotice";
import { HandoffCard } from "../storage/handoff/HandoffCard";
import type { SetupAgent } from "../../agentSetup/guides";
import { DownloadRow } from "../settings/DownloadRow";

const MeetingsPanel = eitherPart(MeetingsToday, (views) => views.MeetingsPanel);

/**
 * A context's settings: its bucket, its credentials, and its ingestion rules.
 *
 * This used to be a top-level "Storage" pane sitting beside Map and
 * Connections. It was in the wrong place, and not only visually — a storage
 * binding hangs off a `workspaceId`, never a `userId`, so two contexts can and
 * do point at two different buckets. A pane at app level was quietly claiming
 * there is one. It is reached now from the gear beside the storage chip in
 * Browse, which is where somebody looking at `R2 · notes-bucket` is already looking.
 *
 * The components below are the Storage pane's, moved rather than rewritten:
 * the same binding card, the same connect form, the same re-verify state
 * machine.
 *
 * Only two capability lines are live, and only those two are drawn.
 * `getStorageBinding` returns `capabilities.conditionalWrite` and a status;
 * nobody counts the objects in a bucket, looks for its PARA folders, or reads
 * its versioning setting. Those three used to be rendered anyway, from
 * constants, with a green check mark beside them — a bucket holding six
 * objects was told it held 1,284, a bucket with no PARA scaffold was told it
 * had one, and a bucket with versioning already on was told to go and turn it
 * on (#25). They are absent now, and stay absent until the connect-time probe
 * persists what it actually saw.
 *
 * Every control here comes from `data.storageActions`, which is **absent** in
 * the demo console and for anyone who is not the owner of this context. That is
 * deliberate: `bindStorage`, `reverifyStorage`, and `disconnectStorage` are all
 * owner-only, so rendering them for an editor would be offering a button whose
 * only possible outcome is a permission error.
 */
export function SettingsPane({
  data,
  onSelect,
  section,
  returned = null,
  onConnectAgent,
  onClose,
}: {
  data: ConsoleData;
  /** Open another section, for the rows that lead to one. */
  onSelect?: (key: SettingsSectionKey) => void;
  /** The one page to draw; the overlay owns the chrome and the list. */
  section: SettingsSectionKey;
  /** What a return from Stripe said, from the route. Only Premium reads it. */
  returned?: CheckoutOutcome | null;
  onConnectAgent?: (agent: SetupAgent) => void;
  /** Closes settings, for a page whose work goes on without it. */
  onClose?: () => void;
}) {
  const storage = data.storage;
  const actions = data.storageActions;
  const current = selectedContext(data);
  const forHere = useMemo(() => forWorkspace(current, data.contexts), [current, data.contexts]);
  // A binding whose provider this build no longer runs (a retired provider,
  // until its cleanup lands) is shown as "not supported": no controls that
  // assume a provider we cannot operate, and nothing crashes on it.
  const unsupported =
    storage !== null && storage !== undefined && storage.managed !== true && !isSupportedProvider(storage.provider);
  const [rebinding, setRebinding] = useState(false);
  const [switchingBack, setSwitchingBack] = useState(false);
  // The `to_own` move's destination form: a different job from `rebinding`,
  // which on storage the owner holds re-points (or re-keys) without copying.
  const [moving, setMoving] = useState(false);

  const meetingsOn = useMeetingsOn(data);
  const show = (key: SettingsSectionKey) => section === key;
  const onMac = current?.kind === "shared" && current.hosting === "local";
  const owns = !data.demo && current?.role === "owner" && data.members?.actions?.iAmOwner !== false && actions?.workspaceId === current.id;
  // Where it lives leads the page once it lives somewhere: on a Mac, or in Context Cloud with no form over it.
  const lives = onMac || (!data.demo && storage?.managed === true && !switchingBack && !(rebinding && actions));

  return (
    <View>
      {show("storage") ? (
      <StoragePage lives={lives} data={data} owner={owns} onClose={onClose}>
      {onMac ? null : current?.kind === "shared" && storage === null && !data.loading ? (
        <WorkspaceHosting key={current.id} workspaceId={current.id} contextName={`@${current.slug}`} owner={owns} />
      ) : storage === null || storage === undefined ? (
        // `undefined` is the binding still in flight, which is what the
        // spinner is for; `data.loading` is the workspace list and lands
        // first. See `ConsoleData.storage`.
        data.loading || storage === undefined ? (
          <SettingsGroup>
            <SettingsRow icon="drive" title="Loading" />
          </SettingsGroup>
        ) : actions ? (
          <SettingsStorageChoice
            workspaceId={actions.workspaceId}
            contextName={current == null ? "this context" : `@${current.slug}`}
            connect={actions.connect}
          />
        ) : (
          <SettingsGroup>
            <SettingsRow
              icon="drive"
              title="No storage connected"
              value={data.demo ? "Point it at a bucket you own" : "Only an owner can connect it"}
            />
          </SettingsGroup>
        )
      ) : switchingBack && actions ? (
        // Back to Context's storage while its copy is still kept: the same
        // choice a new workspace gets, whose managed option adopts that copy.
        <SettingsStorageChoice
          workspaceId={actions.workspaceId}
          contextName={current == null ? "this context" : `@${current.slug}`}
          connect={async (values) => {
            const result = await actions.connect(values);
            setSwitchingBack(false);
            return result;
          }}
          onCancel={() => setSwitchingBack(false)}
        />
      ) : moving && actions && storage.managed !== true ? (
        <ConnectForm
          lede={OWN_MOVE_FORM_LEDE}
          words={{ title: OWN_MOVE.title, ...MOVE_FORM_WORDS }}
          connect={async (values) => {
            await actions.move(values);
            setMoving(false);
            return { status: "copying" };
          }}
          onCancel={() => setMoving(false)}
        />
      ) : rebinding && actions ? (
        // Two different jobs behind one flag, decided by what is connected now.
        //
        // Rotating an S3 key must not mean retyping an endpoint, so that path
        // gets the form back with everything but the secret prefilled.
        storage.managed === true ? (
          <ConnectForm
            lede={HANDOFF_FORM_LEDE}
            words={{ title: TAKE_IT_WITH_YOU.title, ...MOVE_FORM_WORDS }}
            connect={async (values) => {
              await actions.handoff(values);
              setRebinding(false);
              return { status: "copying" };
            }}
            onCancel={() => setRebinding(false)}
          />
        ) : (
          <ConnectForm
            connect={async (values) => {
              const result = await actions.connect(values);
              setRebinding(false);
              return result;
            }}
            // Everything but the credential is prefilled: rotating a key should
            // not mean retyping an endpoint. The secret is never sent back down
            // from the control plane, so it is the one field that starts empty.
            //
            // `?? ""` on all three, and it is load-bearing rather than tidy.
            // They are optional on the binding (a binding mid-connect may not
            // have them yet), and `initial` is spread *over* `emptyConnectForm()`
            // — so an explicit `undefined` wins, and `values.endpoint.trim()`
            // throws on the next render. `Partial<ConnectFormValues>` accepts
            // `undefined` happily, so the type checker has nothing to say about it.
            initial={{
              endpoint: storage.endpoint ?? "",
              region: storage.region ?? "",
              bucket: storage.bucket ?? "",
              rootPrefix: storage.rootPrefix ?? "",
              forcePathStyle: storage.forcePathStyle ?? null,
            }}
            onCancel={() => setRebinding(false)}
          />
        )
      ) : unsupported ? (
        <>
          <SettingsGroup>
            <SettingsRow
              icon="drive"
              title="This storage isn't supported any more"
              value={actions ? "Your notes are untouched · connect a bucket below" : "Your notes are untouched · an owner can connect a new one"}
              wrap
              testID="storage-unsupported"
            />
          </SettingsGroup>
          {actions ? (
            <View style={styles.afterNotice}>
              <SettingsStorageChoice
                workspaceId={actions.workspaceId}
                contextName={current == null ? "this context" : `@${current.slug}`}
                connect={actions.connect}
              />
            </View>
          ) : null}
        </>
      ) : (
        <SettingsGroup title={lives ? "Storage" : undefined}>
          <StorageRows storage={storage} actions={actions} demo={data.demo} onRebind={() => setRebinding(true)} />
          <EncryptionKeysRow action={data.advanced.keyExport} />
          {/* Taking everything is a row of its own in every state: the exit is never a connection detail (non-negotiable #1). */}
          {data.demo ? null : (
            <DownloadRow data={data} testID="storage-download-all" />
          )}
          {current?.kind !== "shared" || storage.handoffStatus != null ? <HandoffCard
            storage={storage}
            owner={actions !== undefined}
            onMove={() => (storage.managed === true ? setRebinding(true) : setMoving(true))}
            onStop={actions?.cancelHandoff}
            onChooseExisting={actions?.chooseExistingFiles}
            onSwitchBack={() => setSwitchingBack(true)}
          /> : null}
          <LeftBehindNotice
            left={storage.leftBehind}
            onDismiss={actions?.dismissLeftBehind === undefined ? undefined : () => void actions.dismissLeftBehind?.()}
          />
          {storage.connected === true && actions ? <SettingsVaultImport workspaceId={actions.workspaceId} /> : null}
          {/*
            Search by meaning, with the bucket its index is built from: an index
            is a disposable derivative of the files (CLAUDE.md #3).
          */}
          {data.meaningSearch === undefined || data.demo ? null : (
            <MeaningSearchCardView status={data.meaningSearch.status} demo={false} onSet={data.meaningSearch.set} />
          )}
          {/*
            Gated on the action alone, which `useFileBrowser` hands to an owner
            and nobody else. Once it has run there is nothing left to press or
            to know, so the row goes with it.
          */}
          {data.files.updateStorageLayout === undefined || storage.layoutState === "complete" ? null : (
            <StorageMigrationCard
              run={data.files.updateStorageLayout}
              state={storage.layoutState}
              workspaceId={data.files.contextId}
            />
          )}
        </SettingsGroup>
      )}
      </StoragePage>
      ) : null}

      {/* What this workspace is, and the one lever that acts on the whole of it. */}
      {show("workspace") ? (
        <SettingsPage title={settingsSectionLabel("workspace")}>
          <OverviewPanel data={data} onSelect={onSelect} />
          {data.advanced.deletion === undefined || data.demo ? null : (
            <DeleteWorkspaceCard
              deletion={data.advanced.deletion}
              people={data.members.loading ? undefined : data.members.members.length}
            />
          )}
        </SettingsPage>
      ) : null}

      {show("activity") ? (
        <ActivityPanel
          view={data.advanced.audit}
          members={data.members?.members}
        />
      ) : null}

      {show("premium") ? <PremiumPanel data={data} returned={returned} onSelect={onSelect} /> : null}

      {show("sharing") ? <SharingSection data={data} /> : null}

      {show("website") ? (
        <DomainSection
          workspaceId={data.files.contextId ?? null}
          handle={current?.slug.replace(/^@/, "") ?? ""}
          demo={data.demo}
        />
      ) : null}

      {show("emoji") ? <EmojiPanel /> : null}

      {show("folders") ? <BuiltInFoldersPanel files={data.files} /> : null}

      {show("integrations") ? (
        <SettingsPage title={settingsSectionLabel("integrations")}>
          <ConnectedAppsCard data={data} onConnectAgent={onConnectAgent} />
          <SourcesPanel data={data} />
        </SettingsPage>
      ) : null}

      {show("meetings") ? meetingsOn ? <MeetingsPanel data={data} /> : <MeetingsOffPanel data={data} onSelect={onSelect} /> : null}

      {show("workspaceApps") ? <AppsPanel view={data.contextPlugins} workspace={selectedContext(data)?.slug ?? null} forHere={forHere} /> : null}

      {show("plugins") ? (
        <PluginsPanel
          view={data.plugins}
          installs={data.pluginInstalls}
          grants={data.pluginGrants}
          browse={data.pluginBrowse}
          runtime={data.pluginRuntime}
        />
      ) : null}
    </View>
  );
}

/** Hosting: led by where the workspace lives, where it lives somewhere, and the storage forms alone until then. */
function StoragePage({ lives, children, ...hosting }: Parameters<typeof HostingSection>[0] & { lives: boolean }) {
  if (lives) return <HostingSection key={hosting.data.selectedContextId} {...hosting}>{children}</HostingSection>;
  return <SettingsPage title={settingsSectionLabel("storage")}>{children}</SettingsPage>;
}

const styles = StyleSheet.create({
  afterNotice: { marginTop: 12 },
});
