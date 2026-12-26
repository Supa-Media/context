import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { CopyField } from "../../design/components/CopyField";
import { Text } from "../../design/components/Text";
import { useThemedStyles, type Colors } from "../../design/theme";
import { SETUP_AGENTS, type SetupAgent } from "../../agentSetup/guides";
import { logoFor } from "../settings/rows/appLogos";
import { RowButton, RowButtons, RowControls, RowDetail, RowNote, SettingsRow } from "../settings/rows/SettingsRow";
import { openProviderLink } from "./open";
import {
  CLIENT_PROVIDERS,
  connectedCountsByProvider,
  CUSTOMIZATION_INSTRUCTION,
  fieldsCaption,
  type ClientProvider,
} from "./providers";

/**
 * What happens after the URL is in — the same for every client on the list,
 * because the endpoint carries no token and authority is decided afterwards,
 * over OAuth. Kept inside the details panel rather than on every row: somebody
 * who has just pasted a URL with no key in it reasonably wonders what stops
 * anyone else pasting it, and that is a question they ask once.
 */
const AFTER_SENTENCE =
  "Once it is added, the client sends you back here to sign in and you choose what it may see. It then appears in your list of apps, and you can revoke it on its own.";

/**
 * "Connect a client" — one line per AI tool, collapsed.
 *
 * The endpoint alone was never enough: it is the same URL for everyone, so
 * nobody has to *find* it — what they have to find is the settings screen in
 * their client that takes it, and every client hides that somewhere different.
 * This is the missing half.
 *
 * ## Why it is one line and not three
 *
 * It was a name, a full sentence of caveat, and two buttons, times nine — a
 * screen you scroll rather than scan, on a card whose entire job is "find your
 * client and press the button". The caveats are all still here, one press away
 * under Details, which is where somebody who has hit the caveat goes looking.
 * What survives on the row is the only thing that answers the question the
 * person actually arrived with: which of these am I already connected to, and
 * where do I press for the one I am not.
 *
 * ## The mark is the app's own
 *
 * The apps whose mark we carry (`rows/appLogos.ts`) wear it, as every settings
 * row does (the settings board, 2026-12-22); the rest get the plain drawn icon
 * and never a monogram: five of the nine clients begin with C.
 *
 * ## Connected is a heuristic, and it degrades in the right direction
 *
 * A tick comes from matching a grant's registered name against the row (see
 * `providerIdForClientName`). The name belongs to the client, not to us, so a
 * miss is possible — and a miss leaves the row looking unconnected while the
 * grant still appears, in full, under Connected clients below. The opposite
 * failure is the one that would matter: a row that claims a connection nobody
 * made is a person concluding their tool is set up when it is not.
 *
 * ## Hooks are a second, separate panel
 *
 * Connecting a client lets an agent *choose* to save what it learned. A hook
 * saves the session whether it chose to or not, which is a different promise
 * and a different install — so it is its own button, on the rows that have one,
 * and absent on the rows that do not rather than present and inert.
 *
 * ## Connecting a second account is the same button
 *
 * People have a work ChatGPT and a personal one, two Claude accounts, a client
 * on two machines. Each connection is its own grant, revocable on its own, so
 * there is nothing to disable once one exists — the button just says what
 * pressing it does now, and the count says how many there already are.
 *
 * ## Claude and ChatGPT go to the guide instead
 *
 * Those two have the full screen setup (`AgentSetupOverlay`, `?connect=`),
 * which walks the same form one step at a time and stays with the person
 * until the agent has signed in and written something. Where the guide can
 * open, their rows hand off to it: the button opens the guide rather than the
 * client, and there is no Details panel, because a second copy of the same
 * fields beside a guide that already has them is two answers to one question.
 * Where it cannot — the demo and the pinned read-only context —
 * `onConnectAgent` is absent and the rows are what they were. A shared
 * workspace owner can use the guide: its checks distinguish their grants and
 * activity from their teammates'.
 */
type Panel = { id: string; section: "details" | "hook" } | null;

export function ConnectClients({
  endpoint,
  clients = [],
  onConnectAgent,
}: {
  endpoint: string;
  clients?: readonly { name: string }[];
  /** Opens the full screen setup for Claude or ChatGPT. See above. */
  onConnectAgent?: (agent: SetupAgent) => void;
}) {
  const [panel, setPanel] = useState<Panel>(null);
  const counts = connectedCountsByProvider(clients);

  return (
    <View>
      {CLIENT_PROVIDERS.map((provider) => (
        <ProviderRow
          key={provider.id}
          provider={provider}
          endpoint={endpoint}
          connected={counts[provider.id] || 0}
          onGuide={guideFor(provider.id, onConnectAgent)}
          panel={panel?.id === provider.id ? panel.section : null}
          onToggle={(section) =>
            setPanel(
              panel?.id === provider.id && panel.section === section
                ? null
                : { id: provider.id, section },
            )
          }
        />
      ))}
    </View>
  );
}

/** The press that opens the guide, for a row that has one. */
function guideFor(
  id: string,
  onConnectAgent: ((agent: SetupAgent) => void) | undefined,
): (() => void) | undefined {
  const agent = SETUP_AGENTS.find((candidate) => candidate === id);
  if (agent === undefined || onConnectAgent === undefined) return undefined;
  return () => onConnectAgent(agent);
}

function ProviderRow({
  provider,
  endpoint,
  connected,
  onGuide,
  panel,
  onToggle,
}: {
  provider: ClientProvider;
  endpoint: string;
  connected: number;
  onGuide?: () => void;
  panel: "details" | "hook" | null;
  onToggle: (section: "details" | "hook") => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const link = provider.link(endpoint);
  const fields = provider.fields(endpoint);
  const logo = logoFor(provider.name);

  return (
    <View testID={`provider-${provider.id}`}>
      <SettingsRow
        {...(logo === undefined ? { icon: "grid" as const } : { logo })}
        title={provider.name}
        value={connected ? (connected > 1 ? `${connected} connected` : "Connected") : null}
        {...(connected ? { tone: "ok" as const } : {})}
        valueTestID={`provider-${provider.id}-connected`}
        control={
          <RowControls>
            {provider.hook ? (
              <RowButton
                label={panel === "hook" ? "Close" : "Plugin"}
                expanded={panel === "hook"}
                accessibilityLabel={
                  panel === "hook"
                    ? `Hide how to save ${provider.name} sessions automatically`
                    : `Show how to save ${provider.name} sessions automatically`
                }
                onPress={() => onToggle("hook")}
                testID={`provider-${provider.id}-hook-toggle`}
              />
            ) : null}
            {onGuide ? (
              <RowButton
                label={connected ? "Add another" : "Connect"}
                accessibilityLabel={`${connected ? "Connect another" : "Connect"} ${provider.name}, step by step`}
                onPress={onGuide}
                testID={`provider-${provider.id}-open`}
              />
            ) : (
              <RowButton
                label={panel === "details" ? "Close" : connected ? "Add another" : "Connect"}
                expanded={panel === "details"}
                accessibilityLabel={panel === "details" ? `Hide how to connect ${provider.name}` : `Show how to connect ${provider.name}`}
                onPress={() => onToggle("details")}
                testID={`provider-${provider.id}-toggle`}
              />
            )}
          </RowControls>
        }
      />

      {panel === "hook" && provider.hook ? (
        <RowDetail testID={`provider-${provider.id}-hook`}>
          <RowNote>{provider.hook.note}</RowNote>
          <Text variant="foot" style={styles.caption}>
            Run this in your terminal.
          </Text>
          <View style={styles.field}>
            <Text variant="eyebrow">Install with one command</Text>
            <CopyField
              value={provider.hook.command(endpoint)}
              label={`Copy the hook install command for ${provider.name}`}
              testID={`provider-${provider.id}-hook-command`}
            />
          </View>
        </RowDetail>
      ) : null}

      {panel === "details" && !onGuide ? (
        <RowDetail testID={`provider-${provider.id}-details`}>
          {/*
            The caveat that used to sit on the row. It is the only place a plan
            requirement or an admin switch is written, so it leads the panel
            rather than trailing the fields somebody has already pasted.
          */}
          <RowNote>{provider.note}</RowNote>

          <Text variant="foot" style={styles.caption}>
            {fieldsCaption(provider, link.kind)}
          </Text>

          {fields.map((field) => (
            <View key={field.id} style={styles.field}>
              <Text variant="eyebrow">
                {field.label}
                {field.optional ? (
                  <Text variant="eyebrow" style={styles.optional}>
                    {"  optional"}
                  </Text>
                ) : null}
              </Text>
              <CopyField
                value={field.value}
                label={`Copy the ${field.label.toLowerCase()} for ${provider.name}`}
                testID={`provider-${provider.id}-${field.id}`}
              />
            </View>
          ))}

          {/*
            The connector grant makes `orient` reachable; it does not make this
            client call it. This is the sentence that does — pasted somewhere
            the client re-reads before every answer rather than a tool it might
            skim, so it survives after the fields above are forgotten.
          */}
          <View style={styles.field}>
            <Text variant="eyebrow">Make it permanent</Text>
            <CopyField
              value={CUSTOMIZATION_INSTRUCTION}
              label={`Copy the customization instruction for ${provider.name}`}
              testID={`provider-${provider.id}-customization`}
            />
            <Text variant="foot" style={styles.caption}>
              {provider.customization.hint}
            </Text>
          </View>

          <RowNote>{AFTER_SENTENCE}</RowNote>
          <RowButtons>
            <RowButton
              label={`Open ${provider.shortName ?? provider.name}`}
              accessibilityLabel={
                connected ? `Connect another ${provider.name}, opens ${provider.name}` : `${link.label}, opens ${provider.name}`
              }
              onPress={() => openProviderLink(link.href)}
              testID={`provider-${provider.id}-open`}
            />
          </RowButtons>
        </RowDetail>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  caption: { color: colors.text2 },
  field: { gap: 6 },
  optional: { color: colors.muted },
});
