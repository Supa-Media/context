/**
 * One environment, edited in the Bots page's side panel, or as the page on a phone with Back (the bot runner mocks,
 * screens 8 to 11; `projects/bot-runner/environments-brief.md`): its name, what its runs may reach on the network,
 * its network secrets (`EnvironmentSecrets.tsx`), the setup script, plain variables and the repositories its runs
 * get. Saving writes the environment's note (`environments.ts` `noteOf`), which the runner reads at the next run.
 *
 * A mistake is said under its field, Save stays pressable, and pressing it again moves to the first field wrong.
 */

import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View, type TextInput as NativeField } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { pointerType, radii, space } from "../../../../design/tokens";
import { fonts } from "../../../../design/tokens/typography";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { useMailIO } from "../../../mailPage/useMailIO";
import { EMPTY_FORM, FIELD_ORDER, NETWORKS, NETWORK_HELP, NETWORK_LABEL, checkForm, formOf, nameOf, noteOf, titleOf, type EnvironmentForm, type EnvironmentSummary, type FormErrors, type FormField, type Network } from "./environments";
import { EnvironmentSecrets } from "./EnvironmentSecrets";
import { EnvironmentAccounts } from "./EnvironmentAccounts";
import { NEXT_RUN } from "./EnvironmentEditor";
import { Ways } from "./RunParts";
import type { BotRunIO } from "./useBotRunIO";

const VARIABLES_HELP = "Bots can read these. Put API keys in Network secrets.";
const UNREAD = "Its note couldn't be read, so nothing is saved. Close it and open it again.";

/** Reads a note with its version and writes it back; a write with no version makes a new note. */
export interface EnvironmentNotes {
  read(path: string): Promise<{ text: string; etag?: string } | null>;
  write(path: string, text: string, expectedEtag?: string): Promise<unknown>;
}

export interface EnvironmentPanelProps {
  /** The environment's file name, or null for a new one. */
  name: string | null;
  /** The folder its note goes in, beside the bot cards. */
  folder: string;
  environments: readonly EnvironmentSummary[];
  notes: EnvironmentNotes;
  run?: BotRunIO;
  /** One of the reader's Cloudflare bots, for the gateway's secrets check. */
  bot: string | null;
  width: number;
  compact: boolean;
  /** Drawn as the page on a phone: Back to the list in place of Close. */
  back?: string;
  /** Opened from a secret link: its Network secrets show the Add secret form. */
  addSecret?: boolean;
  onClose: () => void;
  onSaved: (name: string) => void;
}

export function EnvironmentPanel({ name, folder, environments, notes, run, bot, width, compact, back, addSecret = false, onClose, onSaved }: EnvironmentPanelProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const isNew = name === null;
  const [form, setForm] = useState<EnvironmentForm>(isNew ? EMPTY_FORM : { ...EMPTY_FORM, title: titleOf(name), network: "allowlist" });
  const [etag, setEtag] = useState<string | undefined>(undefined);
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A saved environment is written back only once its note was read: saving the form unread would replace its hosts,
  // setup, variables and repositories with the empty boxes.
  const [loaded, setLoaded] = useState(isNew);
  const [repo, setRepo] = useState<string | null>(null);
  const fields = { name: useRef<NativeField>(null), hosts: useRef<NativeField>(null), variables: useRef<NativeField>(null), repos: useRef<NativeField>(null) } satisfies Record<FormField, unknown>;
  const put = (patch: Partial<EnvironmentForm>) => setForm((was) => ({ ...was, ...patch }));

  // Read once per environment: the page hands in a new reader on each of its renders, and reading again would put the
  // note's words back over what is being typed.
  const reader = useRef(notes);
  reader.current = notes;
  useEffect(() => {
    if (name === null) return;
    let live = true;
    reader.current
      .read(`${folder}/${name}.md`)
      .then((found) => {
        if (!live) return;
        if (found === null) return setProblem(UNREAD);
        const read = formOf(name, found.text);
        if (read === null) setProblem("Its note has a mistake. Saving writes it again from what is here.");
        else setForm(read);
        setEtag(found.etag);
        setLoaded(true);
      })
      .catch(() => {
        if (live) setProblem(UNREAD);
      });
    return () => {
      live = false;
    };
  }, [name, folder]);

  const save = async () => {
    if (!loaded) return setProblem(UNREAD);
    const taken = environments.map((each) => each.name).filter((each) => each !== name);
    const found = checkForm(form, taken);
    setErrors(found);
    const first = FIELD_ORDER.find((field) => found[field] !== undefined);
    if (first !== undefined) {
      if (first === "repos" && repo === null) setRepo("");
      return fields[first].current?.focus();
    }
    const file = name ?? nameOf(form.title)!;
    setBusy(true);
    try {
      await notes.write(`${folder}/${file}.md`, noteOf(form), isNew ? undefined : etag);
      setProblem(null);
      onSaved(file);
    } catch {
      setProblem("That didn't save. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const addRepo = () => {
    if (repo === null || repo.trim() === "") return setRepo(null);
    put({ repos: [...form.repos.filter((each) => each !== repo.trim()), repo.trim()] });
    setRepo(null);
  };
  const title = isNew ? "New environment" : titleOf(name);

  return (
    <View style={[styles.panel, { width: "100%", maxWidth: width }]} testID="env-panel">
      {back === undefined ? (
        <View style={styles.head}>
          <Text variant="tree" style={styles.title} numberOfLines={1}>{title}</Text>
          <Pressable onPress={onClose} accessibilityLabel="Close" style={styles.iconButton} testID="env-panel-close">
            <Icon name="close" size={16} color={colors.muted} />
          </Pressable>
        </View>
      ) : (
        <View>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={`Back to ${back}`} style={styles.back} testID="env-panel-back">
            <Icon name="chevronLeft" size={20} color={colors.text} />
            <Text variant="tree" style={styles.strong}>{back}</Text>
          </Pressable>
          <Text variant="tree" style={styles.pageTitle} numberOfLines={1}>{title}</Text>
        </View>
      )}

      <TextField ref={fields.name} label="Name" value={form.title} onChangeText={(text) => put({ title: text })} editable={isNew} autoFocus={isNew} placeholder="Web app" {...(errors.name === undefined ? {} : { error: errors.name })} testID="env-name" />

      <View style={styles.block}>
        <Text variant="eyebrow">Network access</Text>
        <Ways<Network> label="Network access" options={NETWORKS.map((each) => ({ id: each, label: NETWORK_LABEL[each] }))} value={form.network} onPick={(network) => put({ network })} testID="env-network" />
        <Text variant="treeMeta" style={styles.muted}>{NETWORK_HELP[form.network]}</Text>
        {form.network === "allowlist" ? (
          <View style={styles.field}>
            {/* A box inside Network access: its name is read in the regular weight, under the section's. */}
            <Text variant="treeMeta" style={styles.muted}>Allowed hosts</Text>
            <TextField ref={fields.hosts} label="Allowed hosts" labelHidden multiline value={form.hosts} onChangeText={(hosts) => put({ hosts })} autoCapitalize="none" autoCorrect={false} placeholder="registry.npmjs.org" style={styles.mono} hint="One host per line." {...(errors.hosts === undefined ? {} : { error: errors.hosts })} testID="env-hosts" />
          </View>
        ) : null}
      </View>

      <View style={styles.block}>
        <Text variant="eyebrow">Network secrets</Text>
        <EnvironmentSecrets {...(run === undefined ? {} : { io: run })} bot={bot} environment={name ?? nameOf(form.title)} saved={!isNew} compact={compact} startAdding={addSecret && !isNew} />
      </View>

      <View style={styles.block}>
        <Text variant="eyebrow">Model accounts</Text>
        {run === undefined ? <Text variant="treeMeta" style={styles.muted}>Account sign-ins are unavailable here.</Text> : <EnvironmentAccounts io={run} bot={bot} environment={name} />}
      </View>

      <TextField label="Setup script" multiline value={form.setup} onChangeText={(setup) => put({ setup })} autoCapitalize="none" autoCorrect={false} placeholder="pnpm install" style={[styles.mono, styles.tall]} hint="Runs before the bot starts, when its workspace is new or the script changed." testID="env-setup" />

      <View style={styles.field}>
        <TextField ref={fields.variables} label="Variables" multiline value={form.variables} onChangeText={(variables) => put({ variables })} autoCapitalize="none" autoCorrect={false} placeholder="KEY=value" style={styles.mono} {...(errors.variables === undefined ? { hint: VARIABLES_HELP } : { error: errors.variables })} testID="env-variables" />
        {/* The field draws its error in the hint's place; where secrets go still has to be said beside the mistake. */}
        {errors.variables === undefined ? null : <Text variant="treeMeta" style={styles.muted} testID="env-variables-help">{VARIABLES_HELP}</Text>}
      </View>

      <View style={styles.block}>
        <Text variant="eyebrow">Repositories</Text>
        {form.repos.map((each) => (
          <View key={each} style={styles.listRow} testID={`env-repo-${each}`}>
            <Text variant="tree" style={[styles.grow, styles.mono]} numberOfLines={1}>{each}</Text>
            <TextLink label="Remove" accessibilityLabel={`Remove ${each}`} onPress={() => put({ repos: form.repos.filter((kept) => kept !== each) })} testID={`env-repo-remove-${each}`} />
          </View>
        ))}
        {repo === null ? (
          <TextLink label="+ Add repository" onPress={() => setRepo("")} style={styles.addWord} testID="env-repo-open" />
        ) : (
          <TextField ref={fields.repos} label="Repository" labelHidden size="md" value={repo} onChangeText={setRepo} onSubmitEditing={addRepo} onBlur={addRepo} autoFocus autoCapitalize="none" autoCorrect={false} placeholder="owner/repo" style={styles.mono} testID="env-repo-field" />
        )}
        {errors.repos === undefined ? null : <Text variant="treeMeta" role="alert" style={styles.problem}>{errors.repos}</Text>}
      </View>

      {problem === null ? null : <Text variant="treeMeta" role="alert" style={styles.problem}>{problem}</Text>}
      <View style={styles.foot}>
        <Text variant="treeMeta" style={styles.grow}>{NEXT_RUN}</Text>
        <Button label="Cancel" kind="quiet" size="sm" onPress={onClose} testID="env-cancel" />
        <Button label={busy ? "Saving…" : isNew ? "Create" : "Save"} kind="primary" size="sm" disabled={busy} onPress={() => void save()} testID="env-save" />
      </View>
    </View>
  );
}

/** Writes through the workspace's notes where the page names it; elsewhere (a fixture) through what the page hands in. */
export function AnyEnvironmentPanel({ workspaceId, fallback, ...props }: Omit<EnvironmentPanelProps, "notes"> & { workspaceId?: string; fallback: EnvironmentNotes }) {
  return workspaceId === undefined || workspaceId === "" ? <EnvironmentPanel key={props.name ?? ""} {...props} notes={fallback} /> : <LiveEnvironmentPanel key={props.name ?? ""} {...props} workspaceId={workspaceId} />;
}

function LiveEnvironmentPanel({ workspaceId, ...props }: Omit<EnvironmentPanelProps, "notes"> & { workspaceId: string }) {
  const io = useMailIO(workspaceId);
  return <EnvironmentPanel {...props} notes={io} />;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { gap: space.x5 },
    head: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    title: { flexGrow: 1, flexShrink: 1, fontSize: pointerType.lede, fontWeight: "600", color: colors.text },
    pageTitle: { fontSize: pointerType.h3, fontWeight: "600", paddingVertical: space.x1, color: colors.text },
    strong: { color: colors.text },
    field: { gap: space.x1 },
    back: { flexDirection: "row", alignItems: "center", gap: space.x1, minHeight: 44, alignSelf: "flex-start" },
    iconButton: { padding: space.x1, borderRadius: radii.sm },
    block: { gap: space.x2 },
    listRow: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 40, borderBottomWidth: 1, borderBottomColor: colors.line },
    grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    mono: { fontFamily: fonts.mono },
    tall: { minHeight: 84 },
    addWord: { alignSelf: "flex-start", paddingVertical: space.x2 },
    muted: { color: colors.muted },
    problem: { color: colors.critText },
    foot: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingTop: space.x3, borderTopWidth: 1, borderTopColor: colors.line },
  });
