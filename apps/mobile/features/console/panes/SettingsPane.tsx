import { useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Button } from "../../design/components/Button";
import { Card, Row } from "../../design/components/Card";
import { Dot } from "../../design/components/Dot";
import { Pill } from "../../design/components/Pill";
import { Text } from "../../design/components/Text";
import { leading, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { PaneHead } from "../ConsoleShell";
import { PanelHead } from "../settings/panels/PanelHead";
import { atName } from "../format";
import { SourcesPanel } from "../settings/panels/SourcesPanel";
import { MeetingsPanel } from "../settings/panels/MeetingsPanel";
import { MeaningSearchCardView } from "../search/MeaningSearchCard";
import type { CheckoutOutcome } from "@context/shared";
import { OverviewPanel } from "../settings/panels/OverviewPanel";
import { PremiumPanel } from "../settings/panels/PremiumPanel";
import { MoreCard } from "../settings/panels/MoreCard";
import { ConnectedAppsCard } from "../settings/AccountSections";
import { DomainSection } from "../settings/panels/DomainPanel";
import { EmojiPanel } from "../settings/panels/EmojiPanel";
import { BuiltInFoldersPanel } from "../settings/panels/BuiltInFoldersPanel";
import { SettingsStorageChoice, SettingsVaultImport } from "../storage/SettingsStorageChoice";
import { ActivityPanel } from "../settings/panels/ActivityPanel";
import { SharingSection } from "../settings/panels/SharingSection";
import { EncryptionKeysBlock } from "../settings/panels/StorageTools";
import { DeleteWorkspaceCard } from "../settings/DeleteWorkspaceCard";
import { PluginsPanel } from "../settings/panels/PluginsPanel";
import { selectedContext, type ConsoleData, type ConsoleStorage } from "../types";
import type { SettingsSectionKey } from "../settings/sections";
import { ConnectForm } from "../storage/ConnectForm";
import { isSupportedProvider } from "../storage/connect";
import { StorageCard } from "../settings/panels/StorageCard";
import { storageCompany } from "../settings/panels/StorageHealth";
import { StorageMigrationCard } from "../storage/StorageMigration";
import { HANDOFF_FORM_LEDE, MOVE_FORM_WORDS, OWN_MOVE, OWN_MOVE_FORM_LEDE, TAKE_IT_WITH_YOU } from "../storage/handoff/copy";
import { LeftBehindNotice } from "../storage/handoff/LeftBehindNotice";
import { HandoffCard } from "../storage/handoff/HandoffCard";
import type { SetupAgent } from "../../agentSetup/guides";
import { downloadEverything } from "../settings/downloadEverything";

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
  onClose,
  onSelect,
  section,
  returned = null,
  onConnectAgent,
}: {
  data: ConsoleData;
  onClose: () => void;
  /**
   * Open another section, for the blocks that link to one.
   *
   * Absent on the whole-pane scroll — the landing page's console and the
   * `/settings` fallback — where every block is already on screen and a link
   * to one of them would be a link to somewhere the reader is. Overview's
   * facts render as plain facts there, which is what they were.
   */
  onSelect?: (key: SettingsSectionKey) => void;
  /**
   * Render one section rather than the whole scroll.
   *
   * Absent is the original pane — every section in order, with its own head
   * and Done button — which is what the landing page's picture of the console
   * still draws and what the redirected `/settings` route falls back to. When
   * present the overlay owns the chrome and the section list, and this renders
   * only the block it was asked for.
   */
  section?: SettingsSectionKey;
  /** What a return from Stripe said, from the route. Only Premium reads it. */
  returned?: CheckoutOutcome | null;
  onConnectAgent?: (agent: SetupAgent) => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const storage = data.storage;
  const actions = data.storageActions;
  const current = selectedContext(data);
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

  /**
   * Whether a block belongs on screen. No `section` is the original pane —
   * everything, in order — so this is the identity there; with one, it is the
   * only block drawn and the overlay is drawing the rest of the chrome.
   */
  const show = (key: SettingsSectionKey) => section === undefined || section === key;

  return (
    <View>
      {section !== undefined ? null : (
      <PaneHead
        title={`${atName(current?.slug ?? "this context")} settings`}
        description="Storage and sharing rules. They belong here, not to your account — every other workspace can point somewhere else entirely."
        trailing={
          <View style={styles.headActions}>
            {/*
              Ahead of the storage pill, because it qualifies everything below
              it. Somebody who cannot connect a bucket here, cannot change the
              allow-list here, and cannot see this context's private notes is
              being told all three by one chip and two absent controls.
            */}
            {storage ? <StatusPill storage={storage} /> : null}
            <Button
              label="Done"
              accessibilityLabel="Close settings and go back to browsing"
              onPress={onClose}
              testID="settings-close"
            />
          </View>
        }
      />
      )}

      {show("storage") ? (
      <>
      {/*
        The sentence has to name the thing the reader can actually go and do.
        A provider this build no longer supports has no key to revoke that we
        can name, so it gets the unsupported notice below instead.
      */}
      <PanelHead section="storage" sectioned={section !== undefined} first>
        {storage?.managed === true
          ? "Where your notes are kept. Context runs this bucket for you; take every file with you, free, any time."
          : unsupported
          ? "Where your notes are kept. This kind of storage is no longer supported, and your files are untouched."
          : `Where your notes are kept. Plain files in storage you own. Remove our key at ${
              (storage && storageCompany(storage)) ?? "your provider"
            } and we lose access right away.`}
      </PanelHead>

      {storage === null || storage === undefined ? (
        // `undefined` is the binding still in flight, which is what the
        // spinner is for; `data.loading` is the workspace list and lands
        // first. See `ConsoleData.storage`.
        data.loading || storage === undefined ? (
          <Card>
            <View style={styles.loadingRow}>
              <ActivityIndicator color={colors.text2} size="small" />
              <Text variant="rowSub">Loading…</Text>
            </View>
          </Card>
        ) : actions ? (
          <SettingsStorageChoice
            workspaceId={actions.workspaceId}
            contextName={current == null ? "this context" : `@${current.slug}`}
            connect={actions.connect}
          />
        ) : (
          <Card>
            <Text variant="rowTitle">No storage connected</Text>
            <Text variant="rowSub" style={styles.rowSub}>
              {data.demo
                ? "Context stores nothing of its own. Point it at an S3-compatible bucket you own, and every note stays there."
                : "Only an owner of this context can connect storage to it."}
            </Text>
          </Card>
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
            words={{ title: TAKE_IT_WITH_YOU.move, ...MOVE_FORM_WORDS }}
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
          <Card testID="storage-unsupported">
            <Text variant="rowTitle">This storage isn&apos;t supported any more</Text>
            <Text variant="rowSub" style={styles.rowSub}>
              {actions
                ? "Your notes are still in the storage you connected. Connect a bucket you own below to keep this context's notes on storage Context can run."
                : "Your notes are still in the storage you connected. Only an owner of this context can connect storage to it."}
            </Text>
          </Card>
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
        <>
          <StorageCard
            storage={storage}
            actions={actions}
            demo={data.demo}
            onRebind={() => setRebinding(true)}
          />
          {/*
            Taking everything, under the card rather than inside its details:
            the exit is never a connection detail (non-negotiable #1). Storage
            we run has the same button in `HandoffCard`, beside the move, so
            it is drawn once there rather than twice here.
          */}
          {data.demo || storage.managed === true ? null : (
            <Row style={styles.under}>
              <Button
                label="Download everything"
                accessibilityLabel="Download every note you can open here, as a .zip"
                onPress={() => data.files.download("", "folder")}
                testID="storage-download-all"
              />
            </Row>
          )}
          <HandoffCard
            storage={storage}
            owner={actions !== undefined}
            onMove={() => (storage.managed === true ? setRebinding(true) : setMoving(true))}
            onStop={actions?.cancelHandoff}
            onChooseExisting={actions?.chooseExistingFiles}
            // Own storage has its download button just above, drawn once.
            onDownload={
              data.demo || storage.managed !== true ? undefined : () => downloadEverything(data)
            }
            onSwitchBack={() => setSwitchingBack(true)}
          />
          <LeftBehindNotice
            left={storage.leftBehind}
            onDismiss={actions?.dismissLeftBehind === undefined ? undefined : () => void actions.dismissLeftBehind?.()}
          />
        </>
      )}

      {storage?.connected === true && actions && !unsupported ? (
        <SettingsVaultImport workspaceId={actions.workspaceId} />
      ) : null}

      {/*
        The one-time storage-layout update, in the section about where this
        context's files are kept — which is the only place somebody would
        think to look for it.

        Gated on nothing but the action's presence, which is the guard it has
        always had: `useFileBrowser` hands `updateStorageLayout` to an owner
        and to nobody else, so an absent function is an absent row.

        The console's *notice* takes two further conditions — a connected
        binding and nothing recorded yet, `storageMigrationWorthOffering` —
        and this row deliberately takes neither. The asymmetry is the
        difference between the two surfaces rather than an oversight in one of
        them: an offer that appears in front of somebody has to earn the
        interruption, while a row they went looking for should still be here
        when a probe is mid-flight, and should still be here to *answer* them
        once the migration has run. Neither condition decides who may run it.

        So the row stays and its words change: `storageMigrationRow` turns the
        binding's recorded state into what somebody who came looking wants to
        know, and drops the button for the states where pressing it would do
        nothing.
      */}
      {data.files.updateStorageLayout !== undefined ? (
        <View style={styles.migration}>
          <StorageMigrationCard
            run={data.files.updateStorageLayout}
            state={data.storage?.layoutState}
            workspaceId={data.files.contextId}
          />
        </View>
      ) : null}

      {/*
        Search by meaning, under the bucket its index is built from. An index
        is a disposable derivative of the files (CLAUDE.md #3), which is why it
        sits under them. Fast search has no block here any more: it is on for
        every workspace (decided by the owner, 2026-10-20), so there is nothing
        to decide, and its progress shows where a person reads the files.
      */}
      {data.meaningSearch === undefined || data.demo ? null : (
        <>
          <Text variant="noteTitle" style={styles.searchHead}>
            Search
          </Text>
          <MeaningSearchCardView
            status={data.meaningSearch.status}
            demo={false}
            onSet={data.meaningSearch.set}
          />
        </>
      )}
      <EncryptionKeysBlock action={data.advanced.keyExport} demo={data.demo} />

      </>
      ) : null}

      {show("workspace") ? (
      <>
      {/*
        What this workspace is, and the one lever that acts on the whole of
        it. "Advanced" used to follow, holding folder moves, the audit trail,
        key export and deletion; since the settings cleanup (2026-09-29) the
        trail is its own Activity section, moves and keys sit with Storage,
        and deletion is here under a heading that says what it is.
      */}
      <PanelHead section="workspace" sectioned={section !== undefined}>
        Name and picture.
      </PanelHead>
      <OverviewPanel data={data} onSelect={onSelect} />
      {/*
        Taking a copy is its own row, not an action of the Delete group (Urkel's
        settings audit S-B7, 2026-12-04): beside Delete it read as the group's
        action, and where deletion is refused it was the group's only button.
        Drawn whether or not deletion is offered: the exit is never gated
        (non-negotiable #1).
      */}
      {data.demo ? null : (
        <Row style={styles.under}>
          <Button
            label="Download everything"
            accessibilityLabel="Download every note in this workspace, as a .zip"
            onPress={() => downloadEverything(data)}
            testID="workspace-download-all"
          />
        </Row>
      )}
      {data.advanced.deletion === undefined || data.demo ? null : (
        <>
          <Text variant="eyebrow" style={styles.danger}>
            Delete workspace
          </Text>
          <DeleteWorkspaceCard
            deletion={data.advanced.deletion}
            people={data.members.loading ? undefined : data.members.members.length}
          />
        </>
      )}
      </>
      ) : null}

      {show("activity") ? (
        <ActivityPanel
          view={data.advanced.audit}
          members={data.members?.members}
          sectioned={section !== undefined}
        />
      ) : null}

      {show("premium") ? (
      <>
      {/* The plan's own line and heading are drawn by the panel, which knows the plan. */}
      <PremiumPanel data={data} section={section} returned={returned} onSelect={onSelect} />
      </>
      ) : null}

      {show("sharing") ? (
        <SharingSection data={data} sectioned={section !== undefined} onSelect={onSelect} />
      ) : null}

      {show("website") ? (
      <DomainSection sectioned={section !== undefined} workspaceId={data.files.contextId ?? null}
        handle={current?.slug.replace(/^@/, "") ?? ""} demo={data.demo} />
      ) : null}

      {show("emoji") ? <EmojiPanel sectioned={section !== undefined} /> : null}

      {show("folders") ? <BuiltInFoldersPanel files={data.files} sectioned={section !== undefined} /> : null}

      {show("integrations") ? (
      <>
      <PanelHead section="integrations" sectioned={section !== undefined}>
        Apps and mail that add to your notes.
      </PanelHead>

      {/* Mail and calendar first, above the AI connections (Dev2, 2026-10-20). */}
      <SourcesPanel data={data} />

      {/* Connectors belong to one personal workspace, acted in as its owner (`docs/decisions/connectors.md`). */}

      <ConnectedAppsCard data={data} onConnectAgent={onConnectAgent} />

      <MoreCard onSelect={onSelect} />
      </>
      ) : null}


      {show("meetings") ? <MeetingsPanel data={data} sectioned={section !== undefined} /> : null}

      {show("plugins") ? (
      <>
      <PanelHead section="plugins" sectioned={section !== undefined}>
        {/*
          It said "the Obsidian plugins already in this context's bucket", which
          named one of the two places they live and was the top of a screen
          where every other sentence named the same one. A person whose plugins
          were all installed through Context read that and concluded Context
          ignores its own folder — and the panel, which showed nothing until a
          scan was pressed, gave them no reason to think otherwise.
        */}
        The plugins in this context — the ones Context installed, and any your Obsidian vault
        syncs here. Context reads <Text variant="mono">.obsidian/</Text> and never writes to
        it, so nothing on this screen changes your vault.
      </PanelHead>
      <PluginsPanel
        view={data.plugins}
        contextPlugins={data.contextPlugins}
        installs={data.pluginInstalls}
        grants={data.pluginGrants}
        browse={data.pluginBrowse}
        runtime={data.pluginRuntime}
      />
      </>
      ) : null}
    </View>
  );
}

/**
 * A label and its value, on one row.
 *
 * The shape the settings redesign is built on: what a thing is on the left,
 * what it currently is on the right, and no control unless there is something
 * to change. It replaces a column of full-width fields where every value had
 * the same visual weight as every other.
 */
/**
 * Exported because the overlay draws it, not the pane.
 *
 * Sectioning skips `PaneHead`, and this pill is the one thing in it that
 * qualifies everything below — "you cannot connect a bucket here" is said by
 * this chip and two absent controls. The overlay carries it in its header
 * instead, which is also the only place a phone can see it: the top bar's
 * storage chip is pointer-only.
 */
export function StatusPill({
  storage,
  testID,
}: {
  storage: ConsoleStorage;
  testID?: string;
}) {
  if (storage.managed !== true && !isSupportedProvider(storage.provider)) {
    return (
      <Pill tone="warn" leading={<Dot tone="warn" />} testID={testID}>
        Not supported
      </Pill>
    );
  }
  if (storage.connected) {
    return (
      <Pill tone="ok" leading={<Dot tone="ok" />} testID={testID}>
        Connected
      </Pill>
    );
  }
  const broken = storage.status === "error";
  return (
    <Pill tone="warn" leading={<Dot tone={broken ? "crit" : "warn"} />} testID={testID}>
      {broken ? "Not working" : "Not verified"}
    </Pill>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  /** A re-homed pane's row: what it is on the left, the way in on the right. */
  sectionRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  sectionRowText: { flexGrow: 1, flexShrink: 1, minWidth: 0 },

  headActions: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  danger: { marginTop: space.x6, marginBottom: 10, color: colors.critText },
  under: { marginTop: 12, gap: 9, flexWrap: "wrap" },
  searchHead: { marginTop: 32, marginBottom: 10 },
  rowSub: { marginTop: 2 },
  afterNotice: { marginTop: 12 },
  detailsToggle: { marginTop: 10, alignSelf: "flex-start" },
  failure: { marginTop: 15 },
  notice: { marginTop: 15 },
  /** The same 24pt gap the vault importer above it takes from the card. */
  migration: { marginTop: 24 },
  noticeBody: { flex: 1, minWidth: 0 },
  okText: { color: colors.okText },
  warnText: { color: colors.warnText },
  actions: { marginTop: 17, gap: 9, flexWrap: "wrap" },
  readOnly: { marginTop: 12, lineHeight: leading(12.5, 1.6) },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: 11 },
});
