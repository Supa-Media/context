import { useState } from "react";
import { RowButton, SettingsRow } from "../console/settings/rows/SettingsRow";
import { FormError } from "../design/components/Input";
import { ViewSwitch } from "../design/components/ViewSwitch";
import { useCopy } from "../design/useCopy";
import { CopiedTick } from "../design/components/CopiedTick";
import { FlowButton, FlowGroup, FlowNote, FlowPage } from "../flow/Flow";
import {
  ENVS,
  ENV_LABEL,
  SINGLE,
  buildDotenv,
  dotenvCount,
  valueIn,
  type Env,
  type RevealedField,
} from "./vaultFields";
import type { FieldSummary, VaultLinkView } from "./vaultLink";
import { CARD_FIELD_LABELS } from "./vaultCard";

type ViewState = Extract<VaultLinkView, { kind: "view" }>;

/**
 * A `view` link: one entry's fields, values hidden until the person presses
 * Reveal. Reveal asks once; the answer is kept in the page's memory and "Hide
 * values" only covers it again. Copy writes one value, or one environment as
 * a `.env` file, to the clipboard.
 *
 * Nothing that names a value reaches an accessible name or a test id: both
 * end up in the DOM, and a click breadcrumb is built from them.
 */
export function VaultViewPage({
  view,
  onReveal,
  initialHidden = false,
}: {
  view: ViewState;
  onReveal: () => void;
  /** Previews only: revealed, then covered again. */
  initialHidden?: boolean;
}) {
  const [env, setEnv] = useState<Env>(view.env);
  const [covered, setCovered] = useState(initialHidden);
  const { entry, revealed } = view;
  // What is on screen: the revealed values, unless covered again.
  const shown = covered ? null : revealed;
  const sites = entry.sites.join(", ");
  const login = entry.type === "login";
  const perEnv = entry.fields.some((field) => field.perEnv);

  return (
    <FlowPage
      title={entry.name}
      testID="vault-link-view"
      foot={
        shown ? (
          <>
            <FlowButton label="Hide values" onPress={() => setCovered(true)} testID="vault-view-hide" />
            {entry.fields.length > 0 ? <DotenvCopy name={entry.name} fields={shown.fields} env={env} perEnv={perEnv} /> : null}
          </>
        ) : (
          <FlowButton
            kind="primary"
            label={view.busy ? "Revealing…" : "Reveal values"}
            disabled={view.busy}
            onPress={revealed !== null ? () => setCovered(false) : onReveal}
            accessibilityLabel={`Reveal the values in ${entry.name}`}
            testID="vault-view-reveal"
          />
        )
      }
    >
      <FlowGroup>
        <SettingsRow
          icon={entry.type === "card" ? "card" : "key"}
          title={view.workspace.kind === "personal" ? "In your personal vault" : `In the ${view.workspace.name} vault`}
          value={login ? "Login" : entry.type === "card" ? "Card" : null}
        />
        {sites ? <SettingsRow icon="link" title={`${entry.type === "card" ? "Pays" : "Fills"} on ${sites}`} wrap /> : null}
      </FlowGroup>

      {perEnv ? (
        <ViewSwitch
          role="tablist"
          label="Environment"
          options={ENVS.map((value) => ({ value, label: ENV_LABEL[value] }))}
          value={env}
          onChange={setEnv}
          testID="vault-view-env"
        />
      ) : null}

      <FlowGroup title="Values" testID="vault-view-values">
        {login ? (
          <>
            <ValueRow label="Username" value={shown?.username || null} set={shown === null || shown.username !== ""} testID="vault-view-username" />
            <ValueRow label="Password" value={shown?.password || null} set={shown === null || shown.password !== ""} testID="vault-view-password" />
          </>
        ) : null}
        {entry.fields.map((field, index) => (
          <ValueRow
            key={field.name}
            label={entry.type === "card" ? (CARD_FIELD_LABELS[field.name] ?? field.name) : field.name}
            env={field.perEnv ? env : undefined}
            value={shown ? revealedValue(shown.fields, field.name, env) : null}
            set={isSet(field, env)}
            testID={`vault-view-field-${index}`}
          />
        ))}
        {!login && entry.fields.length === 0 ? <SettingsRow title="Nothing in this entry yet" /> : null}
      </FlowGroup>

      {view.problem ? <FormError headline={view.problem.headline} next={view.problem.next} /> : null}
      <FlowNote>Each reveal is recorded, and nothing you reveal is saved on this device. This link works for 30 minutes.</FlowNote>
    </FlowPage>
  );
}

function isSet(field: FieldSummary, env: Env): boolean {
  return field.set.includes(field.perEnv ? env : SINGLE);
}

function revealedValue(fields: readonly RevealedField[], name: string, env: Env): string | null {
  const field = fields.find((candidate) => candidate.name === name);
  return field === undefined ? null : valueIn(field, env);
}

/**
 * One field: its name, then "Hidden", "Not set" or the value with Copy beside
 * it. The value is text only: never an accessible name, a test id or a title.
 */
function ValueRow({ label, env, value, set, testID }: { label: string; env?: Env; value: string | null; set: boolean; testID: string }) {
  const missing = !set && value === null;
  return (
    <SettingsRow
      title={label}
      value={value ?? (missing ? (env ? `Not set for ${env}` : "Not set") : "Hidden")}
      valueTestID={`${testID}-${missing ? "missing" : value === null ? "hidden" : "value"}`}
      wrap
      control={value === null ? undefined : <CopyValue value={value} name={env ? `${label} for ${env}` : label} testID={`${testID}-copy`} />}
      testID={testID}
    />
  );
}

function CopyValue({ value, name, testID }: { value: string; name: string; testID: string }) {
  const { label, copied, copy } = useCopy(value);
  return <RowButton label={label} leading={<CopiedTick on={copied} />} accessibilityLabel={`Copy ${name}`} onPress={copy} testID={testID} />;
}

function DotenvCopy({
  name,
  fields,
  env,
  perEnv,
}: {
  name: string;
  fields: readonly RevealedField[];
  env: Env;
  perEnv: boolean;
}) {
  const count = dotenvCount(fields, env);
  const idle = perEnv ? `Copy ${env} as .env` : "Copy as .env";
  const { label, copied, copy } = useCopy(buildDotenv(name, fields, env), idle);
  return (
    <FlowButton
      kind="primary"
      label={label}
      leading={<CopiedTick on={copied} primary />}
      disabled={count === 0}
      onPress={copy}
      accessibilityLabel={
        count === 0
          ? `Nothing set for ${env}`
          : `Copy ${count} ${count === 1 ? "value" : "values"}${perEnv ? ` for ${env}` : ""} as a .env file`
      }
      testID="vault-view-dotenv"
    />
  );
}
