import { createContext, useContext, useState } from "react";
import { useConvex } from "convex/react";
import { Platform, StyleSheet, View } from "react-native";
import { FormError, TextField } from "../../../design/components/Input";
import { Menu } from "../../../design/components/Menu";
import { useMenuAnchor } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import type { MenuItem } from "../../files/menu";
import { space } from "../../../design/tokens";
import { useCopy } from "../../../design/useCopy";
import { RowButton, RowButtons, RowDetail, RowNote, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { settingsSectionLabel } from "../sections";
import { useArming } from "../../useArming";
import {
  cleanDomainInput,
  describeDomainFailure,
  domainPill,
  domainShapeProblem,
  domainUrl,
  wwwPill,
  wwwSentence,
  type DomainView,
} from "../../domain/domain";
import type { DomainActions, DomainPanelView, HomepageChoice } from "../../domain/useDomain";
import { useDomain } from "../../domain/useDomain";
import { ForwardingStep } from "./DomainHelp";
import { chosenHostname, initialChoice, LookupResult, useDomainLookup } from "./DomainLookup";
import { CheckLine, DomainSetup } from "./DomainSetup";
import { LiveWebsiteRows, WebsiteRows, WebsiteViewOverride } from "./WebsiteCard";
import { consoleOrigin } from "../../files/shareOrigin";

/**
 * A fixed view in place of the subscription, for the browser fixture that
 * draws every state (`features/e2e/DomainFixture.tsx`). Nothing in the app
 * provides it.
 */
export const DomainViewOverride = createContext<DomainPanelView | null>(null);

/** What the landing page's console shows: a live domain, read-only. */
/** No client to ask: say the section couldn't load rather than invent a state. */
const UNREADABLE_DOMAIN_VIEW: DomainPanelView = { settings: undefined, failed: true, homepageChoices: [] };

const DEMO_DOMAIN_VIEW: DomainPanelView = {
  failed: false,
  homepageChoices: [],
  settings: {
    available: true,
    paying: true,
    canManage: false,
    domain: {
      id: "demo",
      hostname: "docs.acme.com",
      apex: false,
      status: "active",
      stage: "live",
      ownershipVerified: true,
      routingVerified: true,
      httpsReady: true,
      problem: null,
      homeSlug: null,
      checkedAt: null,
      checkingSince: 0,
      records: [],
      oneClick: null,
      www: null,
      zone: null,
      dnsHost: null,
      hints: [],
      forwarding: null,
      stepsSent: null,
    },
  },
};

/** The whole section as `SettingsPane` mounts it: heading, then the panel. */
export function DomainSection({
  workspaceId,
  handle,
  demo,
}: {
  workspaceId: string | null;
  handle: string;
  demo: boolean;
}) {
  /*
    `useConvex` returns `undefined` with no provider in the tree: the landing
    page's demo console and the render tests. The subscribing half only mounts
    when there is a client to subscribe with, as the Premium panel does.
  */
  const client = useConvex();
  const override = useContext(DomainViewOverride);
  const websiteOverride = useContext(WebsiteViewOverride);
  const fixed = override ?? (demo ? DEMO_DOMAIN_VIEW : client === undefined ? UNREADABLE_DOMAIN_VIEW : null);
  const rows = fixed !== null ? <DomainPanel view={fixed} handle={handle} /> : <LiveDomainPanel workspaceId={workspaceId} handle={handle} />;
  return (
    <SettingsPage title={settingsSectionLabel("website")}>
      <SettingsGroup>
        {/* The demo and the domain-only fixture have no website to show. */}
        {websiteOverride !== null ? (
          <WebsiteRows view={websiteOverride} origin={consoleOrigin()} domain={rows} />
        ) : fixed === null ? (
          <LiveWebsiteRows workspaceId={workspaceId} domain={rows} />
        ) : (
          rows
        )}
      </SettingsGroup>
    </SettingsPage>
  );
}

function LiveDomainPanel({
  workspaceId,
  handle,
}: {
  workspaceId: string | null;
  handle: string;
}) {
  const view = useDomain(workspaceId);
  return <DomainPanel view={view} handle={handle} />;
}

/**
 * Settings › Website: the address a workspace's published links open at.
 *
 * One card whatever the state, built only from components the other panels
 * already use, and following their rules: controls are absent — never
 * disabled — for anybody who is not an owner; a status is `ok`, `warn` or
 * `neutral`; nothing spins, because the settings query is a subscription and
 * the card changes in place when the checker finds something.
 */
export function DomainPanel({
  view,
  handle,
}: {
  view: DomainPanelView;
  /** The workspace's own handle, for the "Links … open at context.lc/@…" line. */
  handle: string;
}) {
  const { settings, actions } = view;
  const domain = settings?.domain ?? null;
  // Being set up is the state with something to do in it, so it opens itself.
  const [asked, setAsked] = useState<boolean | null>(null);
  const open = asked ?? domain?.status === "pending";

  if (view.failed) {
    return <FormError headline="Couldn't load this workspace's domain." next="Reload the page to try again." />;
  }
  if (settings === undefined) return <SettingsRow icon="home" title="Custom domain" value="Loading" />;
  if (!settings.available) {
    return <SettingsRow icon="home" title="Custom domain" value="Not set up on this deployment" testID="domain-unavailable" />;
  }
  const owner = actions !== undefined;
  const connectable = domain === null && settings.paying && owner;
  const value =
    domain !== null
      ? `${domain.hostname} · ${domainPill(domain).label}`
      : !settings.paying && Platform.OS === "web"
        ? "Comes with Premium"
        : `None · opens at context.lc/@${handle}`;
  return (
    <>
      <SettingsRow
        icon="home"
        title="Custom domain"
        value={value}
        valueTestID="domain-pill"
        control={
          domain === null && !connectable ? null : (
            <RowButton
              label={open ? "Close" : domain === null ? "Add" : owner ? "Change" : "View"}
              expanded={open}
              accessibilityLabel={open ? "Close your domain" : domain === null ? "Add a custom domain" : `${owner ? "Change" : "View"} ${domain.hostname}`}
              onPress={() => setAsked(!open)}
              testID="domain-open"
            />
          )
        }
      />
      {!open ? null : domain !== null ? (
        <DomainRows domain={domain} actions={actions} view={view} />
      ) : connectable ? (
        <RowDetail>
          <ConnectForm actions={actions} />
        </RowDetail>
      ) : null}
    </>
  );
}

function ConnectForm({ actions }: { actions: DomainActions }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | undefined>();
  const cleaned = cleanDomainInput(value);
  const found = useDomainLookup(actions, cleaned);
  // Which address to connect, once the lookup has answered for this spelling.
  const [picked, setPicked] = useState<{ for: string; value: string } | null>(null);
  const [part, setPart] = useState("");
  const choice =
    found === null ? null : picked !== null && picked.for === found.hostname ? picked.value : initialChoice(found);
  const target = chosenHostname(found, cleaned, choice, part);

  async function connect() {
    if (busy || target === "") return;
    const shape = domainShapeProblem(target);
    if (shape !== null) {
      setFieldError(shape);
      return;
    }
    setBusy(true);
    setFormError(undefined);
    try {
      await actions.connect(target);
    } catch (error) {
      const failure = describeDomainFailure(error);
      setFieldError(failure.field);
      setFormError(failure.form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View testID="domain-connect" style={styles.form}>
      <TextField
        label="Domain"
        placeholder="docs.acme.com"
        value={value}
        onChangeText={(next) => {
          setValue(next);
          setFieldError(undefined);
          setFormError(undefined);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        keyboardType="url"
        inputMode="url"
        returnKeyType="go"
        onSubmitEditing={() => void connect()}
        error={fieldError}
        hint={
          fieldError === undefined && found === null
            ? "A domain you own, like mayaokafor.com. We look it up as you type."
            : undefined
        }
        testID="domain-input"
      />
      {found !== null ? (
        <LookupResult
          found={found}
          choice={choice}
          onChoose={(next) => setPicked({ for: found.hostname, value: next })}
          part={part}
          onPart={setPart}
          chosen={target}
        />
      ) : null}
      <RowButtons>
        <RowButton
          label={busy ? "Connecting" : target !== "" && target !== cleaned ? `Connect ${target}` : "Connect"}
          disabled={busy || target === ""}
          onPress={() => void connect()}
          testID="domain-connect-button"
        />
      </RowButtons>
      {formError !== undefined ? <FormError headline={formError} /> : null}
    </View>
  );
}

/** Everything about one domain, under its row. */
function DomainRows({ domain, actions, view }: { domain: DomainView; actions?: DomainActions; view: DomainPanelView }) {
  const copy = useCopy(domainUrl(domain.hostname));
  const www = domain.www;
  return (
    <View testID="domain-card">
      {domain.status === "active" ? (
        <>
          <SettingsRow
            nested
            title="Address"
            value={domain.hostname}
            control={<RowButton label={copy.label} accessibilityLabel="Copy your domain's address" onPress={copy.copy} testID="domain-copy" />}
          />
          {actions !== undefined ? <HomepageRow domain={domain} choices={view.homepageChoices} actions={actions} /> : null}
          {www !== null && (actions !== undefined || www.live) ? (
            <SettingsRow nested title={www.hostname} value={`${wwwPill(www).label} · ${wwwSentence(domain)}`} wrap testID="domain-www" />
          ) : null}
          {/* Live is not the end of checking: a `www.` can still be on its
              way, and a live domain can lose its records. */}
          {actions !== undefined ? (
            <RowDetail>
              <ForwardingStep domain={domain} />
              <CheckLine domain={domain} actions={actions} />
            </RowDetail>
          ) : null}
        </>
      ) : null}

      {domain.status === "pending" ? (
        actions !== undefined ? (
          <RowDetail>
            <DomainSetup domain={domain} actions={actions} />
          </RowDetail>
        ) : (
          <SettingsRow nested title="Being set up by an owner" />
        )
      ) : null}

      {domain.status === "suspended" ? (
        <RowDetail>
          <RowNote>
            {`${domain.hostname} isn't serving right now. Your links still work at context.lc, and nothing has been deleted.`}
          </RowNote>
        </RowDetail>
      ) : null}

      {domain.status === "removing" ? <SettingsRow nested title="Removing it now" value="Notes and links aren't affected" /> : null}
      {actions !== undefined && domain.status !== "removing" ? <RemoveRow domain={domain} actions={actions} /> : null}
    </View>
  );
}

function HomepageRow({
  domain,
  choices,
  actions,
}: {
  domain: DomainView;
  choices: HomepageChoice[];
  actions: DomainActions;
}) {
  const [open, setOpen] = useState(false);
  const homepage = useMenuAnchor();
  const [anchor, setAnchor] = useState<Anchor | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | undefined>();
  const current = choices.find((choice) => choice.slug === domain.homeSlug);

  async function choose(slug: string | null) {
    setOpen(false);
    setSaving(true);
    setFailure(undefined);
    try {
      await actions.setHomepage(slug);
    } catch (error) {
      setFailure(describeDomainFailure(error).form);
    } finally {
      setSaving(false);
    }
  }

  const items: MenuItem<string>[] = [
    {
      id: "",
      label: "None",
      detail: "Shows “Nothing here yet”",
      checked: domain.homeSlug === null,
    },
    ...choices.map(
      (choice): MenuItem<string> => ({
        id: choice.slug,
        label: `/${choice.slug}`,
        detail: choice.title,
        checked: choice.slug === domain.homeSlug,
      }),
    ),
  ];

  const summary = saving
    ? "Saving"
    : domain.homeSlug === null
      ? "None yet"
      : `/${domain.homeSlug}${current !== undefined ? ` · ${current.title}` : ""}`;

  return (
    <>
      <SettingsRow
        nested
        title="Homepage"
        value={summary}
        control={
          // Measurement only: the menu opens from this button's own rect.
          <View ref={homepage.ref} collapsable={false}>
            <RowButton
              label="Change"
              accessibilityLabel="Change the homepage"
              onPress={() => {
                homepage.measure(setAnchor);
                setOpen(true);
              }}
              testID="domain-homepage"
            />
          </View>
        }
      />
      {failure !== undefined ? <FormError headline={failure} /> : null}
      {open ? (
        <Menu<string>
          title="Homepage"
          titleDetail={
            choices.length === 0 ? "Give a note shared with anyone a short name, and it appears here." : undefined
          }
          items={items}
          {...(anchor === undefined ? {} : { anchor })}
          onSelect={(id) => void choose(id === "" ? null : id)}
          onDismiss={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function RemoveRow({ domain, actions }: { domain: DomainView; actions: DomainActions }) {
  const [failure, setFailure] = useState<string | undefined>();
  const removal = useArming(async () => {
    try {
      await actions.remove();
    } catch (error) {
      setFailure(describeDomainFailure(error).form);
    }
  });
  const idle = removal.stage === "idle";
  return (
    <>
      <SettingsRow
        nested
        title="Remove this domain"
        control={
          <RowButton
            tone="danger"
            confirm={!idle}
            label={idle ? "Remove" : "Confirm"}
            disabled={removal.stage === "working"}
            accessibilityLabel={idle ? `Remove ${domain.hostname}` : `Confirm removing ${domain.hostname}`}
            testID="domain-remove"
            onPress={removal.press}
          />
        }
      />
      {removal.stage === "armed" ? (
        <RowDetail>
          <RowNote>
            {`Removing stops serving ${domain.hostname}. No notes or links are deleted, and every link keeps working at context.lc. Delete the DNS records at your provider too.`}
          </RowNote>
        </RowDetail>
      ) : null}
      {failure !== undefined ? <FormError headline={failure} /> : null}
    </>
  );
}

const styles = StyleSheet.create({ form: { gap: space.x3 } });
