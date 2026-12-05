/**
 * Connect a source (board 02): the board's **Apps**, for an owner, each connected once: GitHub by installing
 * Context's read-only GitHub App (`GithubConnect.tsx`, boards 02b and 02c, on the web only), Stripe and Cloudflare
 * with a read-only key, PostHog with a personal API key and its project, Shopify by approving Context's read-only
 * Shopify app on Shopify's page (`ShopifyConnect.tsx`, on the web) or with the store's own app's client ID and secret;
 * and its "Your own" ways, **Send from your code** and **Fetch from a URL**.
 *
 * - An app's form takes the key (and, for a Cloudflare token reaching several accounts, the account ID), makes the
 *   app's folder (`about.md` saying `source: stripe` or `source: cloudflare`, and its empty sheet) unless one is there, and
 *   hands the key to the gateway, which checks it with the app and keeps it sealed. It is never written to a file.
 *
 * - Send from your code makes the source's folder in the data folder (`about.md` saying `source: push`, and one
 *   dataset sheet with the columns named here), then the sheet's own key flow makes a key, shown once.
 * - Fetch from a URL makes the folder (`about.md` saying `source: url` with the address and the dataset, and the
 *   dataset's empty sheet), then the caller arms the sync, which runs it at once, and opens the source's page.
 *
 * Each way's form is the same small language: the way's own row on top, two or three fields, a line saying what
 * is made, and the dialog's own buttons.
 */

import { DialogActions } from "../../../design/components/Dialog";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { TextField } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { pointerType, radii } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { Shell } from "../DialogShell";
import { APP_DATASETS, appSourceFiles, pushSourceFiles, urlSourceFiles, type AppSourceFiles, type ConnectApp, type PushSourceFiles, type UrlSourceFiles } from "./dataWrites";
import { ChevronGlyph, LockGlyph, SourceMark } from "./Marks";
import type { DataSource } from "./sources";
import { GithubForm, GithubRepos, type GithubFlow } from "./GithubConnect";
import { ShopifyForm } from "./ShopifyConnect";
import type { ShopifyFlow } from "./shopifySync";

type Way = "push" | "url" | ConnectApp | "github" | "github-repos";

const APP_TILES: Readonly<Record<ConnectApp, { title: string; line: string }>> = {
  stripe: { title: "Stripe", line: "Revenue" },
  cloudflare: { title: "Cloudflare", line: "AI spend" },
  shopify: { title: "Shopify", line: "Orders, traffic" },
  posthog: { title: "PostHog", line: "Events, users" },
};

const APP_FORMS: Readonly<Record<ConnectApp, { line: string; field: string; placeholder: string; hint: string }>> = {
  stripe: {
    line: "A restricted key that reads your balance. Context only reads, every hour, and never shows the key again.",
    field: "Restricted key",
    placeholder: "rk_live_…",
    hint: "In Stripe: Developers → API keys → Create restricted key, with Balance transactions: Read and nothing else. A secret key (sk_) is refused.",
  },
  cloudflare: {
    line: "An API token that reads analytics. Context only reads, every hour, and never shows the token again.",
    field: "API token",
    placeholder: "Paste the token",
    hint: "In Cloudflare: My Profile → API Tokens → Create Token, with Account Analytics: Read and nothing else.",
  },
  shopify: {
    line: "An app you make in your store's Dev Dashboard, with read scopes only. Context reads every hour and never shows the secret again.",
    field: "Client secret",
    placeholder: "shpss_…",
    hint: "In Shopify: Settings → Apps → Develop apps → Build apps in Dev Dashboard. Give it read_orders, read_all_orders, read_customers and read_reports, install it on this store, then copy the client ID and secret from its Settings. An app that can write is refused.",
  },
  posthog: {
    line: "Your own personal API key, read-only. Context reads every hour, on PostHog's US or EU cloud, and never shows the key again.",
    field: "Personal API key",
    placeholder: "phx_…",
    hint: "In PostHog: Settings → Personal API keys → Create. Pick this one project, and give it Query Read (and Insight Read to read saved insights). Nothing that writes. The project key (phc_) from your website snippet won't work.",
  },
};

/** What an app's secret is called in a sentence. */
const SECRET_WORD: Readonly<Record<ConnectApp, string>> = { stripe: "key", cloudflare: "token", shopify: "secret", posthog: "key" };

/** Apps whose first run reads a long history behind Connect (the gateway's `firstRunBehind`). */
const FIRST_RUN_BEHIND: ReadonlySet<ConnectApp> = new Set<ConnectApp>(["shopify", "posthog"]);

const WAYS: Readonly<Record<"push" | "url", { title: string; line: string; kind: "push" | "fetch" }>> = {
  push: { title: "Send from your code", line: "A key and one web request. You name the columns; rows land in a new dataset.", kind: "push" },
  url: { title: "Fetch from a URL", line: "Context reads JSON or CSV from an address every hour, into a dataset.", kind: "fetch" },
};

export function ConnectSourceDialog({
  dataFolder,
  taken,
  sheet,
  onMake,
  onMakeUrl,
  onConnectApp,
  sources,
  start,
  github,
  shopify,
  onClose,
}: {
  dataFolder: string;
  /** Every path under the data folder now, so a new source never lands on one. */
  taken: ReadonlySet<string>;
  /** A phone's sheet on the bottom of the glass. */
  sheet: boolean;
  /** Write the push source's two files; resolves to null once written, or to why not. */
  onMake: (files: PushSourceFiles) => Promise<string | null>;
  /** Write the url source's two files and arm its sync; absent where it can't be armed, and the way is not offered. */
  onMakeUrl?: (files: UrlSourceFiles) => Promise<string | null>;
  /** An owner's Connect of an app with its key; absent for anyone else, and the Apps are not drawn. */
  onConnectApp?: (files: AppSourceFiles) => Promise<string | null>;
  /** The workspace's sources now, so an app already connected says so and is connected again in place. */
  sources?: readonly DataSource[];
  /** Open straight on one app's form: a source page's Connect again, or GitHub's Repositories…. */
  start?: ConnectApp | "github" | "github-repos";
  /** An owner's GitHub install, on the web: absent elsewhere, and its tile is not drawn. */
  github?: GithubFlow;
  /** An owner's one-click Shopify approval, on the web: absent elsewhere, and Shopify's form asks for the store's own app. */
  shopify?: ShopifyFlow;
  onClose: () => void;
}) {
  const [way, setWay] = useState<Way | null>(start ?? (onMakeUrl === undefined && onConnectApp === undefined ? "push" : null));
  // Set once GitHub connected in this dialog: its first sync is still running, and the picker says so.
  const [firstRun, setFirstRun] = useState(false);
  const existing = (app: ConnectApp | "github") => sources?.find((source) => source.kind === app) ?? null;
  // Set once the owner chose the store's own app over the one-click, or this deployment has no Shopify app yet.
  const [ownApp, setOwnApp] = useState<{ store: string; made: string | null; why: "asked" | "no-app" } | null>(null);
  if ((way === "github" || way === "github-repos") && github !== undefined) {
    return (
      <Shell title="GitHub" onClose={onClose} sheet={sheet} closable>
        {way === "github" ? (
          <GithubForm
            flow={github}
            onConnected={() => {
              setFirstRun(true);
              setWay("github-repos");
            }}
            onClose={onClose}
          />
        ) : (
          <GithubRepos flow={github} firstRun={firstRun} onClose={onClose} />
        )}
      </Shell>
    );
  }
  return (
    <Shell title="Connect a source" onClose={onClose} sheet={sheet} closable={way === null}>
      {way === null || way === "github" || way === "github-repos" ? (
        <Choose onPick={setWay} apps={onConnectApp !== undefined} github={github !== undefined} url={onMakeUrl !== undefined} connected={(app) => existing(app) !== null} />
      ) : way === "push" ? (
        <PushForm dataFolder={dataFolder} taken={taken} onMake={onMake} onClose={onClose} />
      ) : way === "url" ? (
        <UrlForm dataFolder={dataFolder} taken={taken} onMake={onMakeUrl!} onClose={onClose} />
      ) : way === "shopify" && shopify !== undefined && ownApp === null ? (
        <ShopifyForm
          flow={shopify}
          folder={existing("shopify")?.folder ?? `${dataFolder}/shopify`}
          onConnected={onClose}
          onOwnApp={(store, made, why) => setOwnApp({ store, made, why })}
          onClose={onClose}
        />
      ) : (
        <AppForm
          {...(ownApp === null ? {} : { store: ownApp.store, ...(ownApp.made === null ? {} : { made: ownApp.made }), ...(ownApp.why === "no-app" ? { noApp: true } : {}) })}
          app={way as ConnectApp} dataFolder={dataFolder} taken={taken} existing={existing(way as ConnectApp)} onMake={onConnectApp!} onClose={onClose} />
      )}
    </Shell>
  );
}

/** Board 02: the Apps an owner connects, then the "Your own" rows, each opening its form. */
function Choose({ onPick, apps, github, url, connected }: { onPick: (way: Way) => void; apps: boolean; github: boolean; url: boolean; connected: (app: ConnectApp | "github") => boolean }) {
  const styles = useThemedStyles(connectStyles);
  const colors = useColors();
  const own: Way[] = url ? ["push", "url"] : ["push"];
  return (
    <>
      <Text style={styles.lede}>Connected once for the whole workspace. Every area and metric can use it.</Text>
      {apps ? (
        <>
          <Text style={styles.section}>APPS</Text>
          <View style={styles.tiles}>
            {github ? <AppTile app="github" connected={connected("github")} onPress={() => onPick("github")} /> : null}
            {(Object.keys(APP_TILES) as ConnectApp[]).map((app) => (
              <AppTile key={app} app={app} connected={connected(app)} onPress={() => onPick(app)} />
            ))}
          </View>
        </>
      ) : null}
      <Text style={styles.section}>YOUR OWN</Text>
      <View style={styles.ways}>
        {own.map((each, index) => (
          <WayRow key={each} way={each as "push" | "url"} ruled={index > 0} onPress={() => onPick(each)} />
        ))}
      </View>
      {apps ? (
        <View style={styles.owners}>
          <LockGlyph size={12} color={colors.muted} />
          <Text style={styles.ownersText}>Only workspace owners can connect apps. You're an owner here.</Text>
        </View>
      ) : null}
    </>
  );
}

const GITHUB_TILE = { title: "GitHub", line: "Pull requests, deploys, workflow runs" };

function AppTile({ app, connected, onPress }: { app: ConnectApp | "github"; connected: boolean; onPress: () => void }) {
  const tile = app === "github" ? GITHUB_TILE : APP_TILES[app];
  const styles = useThemedStyles(connectStyles);
  const colors = useColors();
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${tile.title}${connected ? ", connected" : ""}`}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[styles.tile, hovered && { backgroundColor: colors.chipFill }]}
      testID={`connect-app-${app}`}
    >
      <View style={styles.tileTop}>
        <SourceMark kind={app} size={28} />
        {connected ? <Text style={styles.badge}>Connected</Text> : null}
      </View>
      <Text style={styles.wayTitle}>{tile.title}</Text>
      <Text style={styles.wayLine}>{tile.line}</Text>
    </Pressable>
  );
}

function WayRow({ way, ruled, onPress }: { way: "push" | "url"; ruled: boolean; onPress: () => void }) {
  const styles = useThemedStyles(connectStyles);
  const colors = useColors();
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={WAYS[way].title}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[styles.wayRow, ruled && styles.wayRowRule, hovered && { backgroundColor: colors.chipFill }]}
      testID={`connect-way-${way}`}
    >
      <SourceMark kind={WAYS[way].kind} size={28} />
      <View style={styles.wayText}>
        <Text style={styles.wayTitle}>{WAYS[way].title}</Text>
        <Text style={styles.wayLine}>{WAYS[way].line}</Text>
      </View>
      <ChevronGlyph size={14} color={colors.muted} />
    </Pressable>
  );
}

/** The chosen way's row, over its form. */
function WayHead({ way, line }: { way: "push" | "url" | ConnectApp; line: string }) {
  const styles = useThemedStyles(connectStyles);
  const app = way !== "push" && way !== "url";
  return (
    <View style={styles.way} testID={app ? `connect-${way}` : way === "push" ? "connect-push" : "connect-url"}>
      <SourceMark kind={app ? way : WAYS[way].kind} size={28} />
      <View style={styles.wayText}>
        <Text style={styles.wayTitle}>{app ? APP_TILES[way].title : WAYS[way].title}</Text>
        <Text style={styles.wayLine}>{line}</Text>
      </View>
    </View>
  );
}

/** The foot every form ends with: what is made, Cancel, and the way's button. */
export function Foot({ lands, busy, ready, onMake, onClose, testID, label = "Make source", busyLabel = "Making…" }: { lands: string; busy: boolean; ready: boolean; onMake: () => void; onClose: () => void; testID: string; label?: string; busyLabel?: string }) {
  const styles = useThemedStyles(connectStyles);
  const colors = useColors();
  return (
    <>
      <Text style={[styles.lands, { color: colors.muted }]}>{lands}</Text>
      <DialogActions>
        <Button label="Cancel" variant="dialog" onPress={onClose} />
        <Button label={busy ? busyLabel : label} variant="dialogPrimary" disabled={!ready} onPress={onMake} testID={testID} />
      </DialogActions>
    </>
  );
}

export function Problem({ text }: { text: string | null }): ReactNode {
  return text === null ? null : (
    <Text variant="error" testID="connect-problem">
      {text}
    </Text>
  );
}

/** Make the files, then hand them on; `busy` and the problem line, as each form shows them. */
function useMaking<T>(onMake: (files: T) => Promise<string | null>) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const make = async (files: T | string) => {
    if (typeof files === "string") {
      setProblem(files);
      return;
    }
    setBusy(true);
    setProblem(null);
    const why = await onMake(files).catch(() => "That did not work. Try again.");
    setBusy(false);
    if (why !== null) setProblem(why);
  };
  return { busy, problem, make };
}

function PushForm({ dataFolder, taken, onMake, onClose }: { dataFolder: string; taken: ReadonlySet<string>; onMake: (files: PushSourceFiles) => Promise<string | null>; onClose: () => void }) {
  const [name, setName] = useState("");
  const [dataset, setDataset] = useState("");
  const [columns, setColumns] = useState("");
  const { busy, problem, make } = useMaking(onMake);
  const ready = name.trim() !== "" && dataset.trim() !== "" && !busy;
  return (
    <>
      <WayHead way="push" line="A key lets a script or CI job add rows to one sheet. It can only add rows." />
      <TextField label="Name" value={name} onChangeText={setName} placeholder="Such as Eval CI" testID="connect-name" />
      <TextField label="Dataset" value={dataset} onChangeText={setDataset} placeholder="Such as bench-runs" testID="connect-dataset" />
      <TextField
        label="Columns"
        value={columns}
        onChangeText={setColumns}
        placeholder="suite, p95 ms:number, errors:number"
        hint="Separated by commas; add :number or :date after a name to type it. A date column is added when there is none."
        testID="connect-columns"
      />
      <Problem text={problem} />
      <Foot
        lands={`Makes a folder in ${dataFolder}/ with an about.md and the sheet. You make its key next.`}
        busy={busy}
        ready={ready}
        onMake={() => ready && void make(pushSourceFiles(dataFolder, name, dataset, columns, taken))}
        onClose={onClose}
        testID="connect-make"
      />
    </>
  );
}

function UrlForm({ dataFolder, taken, onMake, onClose }: { dataFolder: string; taken: ReadonlySet<string>; onMake: (files: UrlSourceFiles) => Promise<string | null>; onClose: () => void }) {
  const [address, setAddress] = useState("");
  const [dataset, setDataset] = useState("");
  const { busy, problem, make } = useMaking(onMake);
  const ready = address.trim() !== "" && dataset.trim() !== "" && !busy;
  return (
    <>
      <WayHead way="url" line="Context reads the address every hour and keeps what it answers. It sends no key and no sign-in." />
      <TextField
        label="Address"
        value={address}
        onChangeText={setAddress}
        placeholder="https://status.example.com/incidents.json"
        hint="https on a public name. JSON that is a list of rows, or a CSV sheet."
        testID="connect-url-address"
      />
      <TextField label="Dataset" value={dataset} onChangeText={setDataset} placeholder="Such as open-incidents" testID="connect-url-dataset" />
      <Problem text={problem} />
      <Foot
        lands={`Makes a folder in ${dataFolder}/ with an about.md and the sheet, and syncs it now.`}
        busy={busy}
        ready={ready}
        onMake={() => ready && void make(urlSourceFiles(dataFolder, address, dataset, taken))}
        onClose={onClose}
        testID="connect-url-make"
      />
    </>
  );
}

function AppForm({
  app,
  dataFolder,
  taken,
  existing,
  onMake,
  onClose,
  store = "",
  made,
  noApp = false,
}: {
  app: ConnectApp;
  /** Shopify's store address, typed already in the one-click form. */
  store?: string;
  /** The folder the one-click already made, connected into as it is (`appFolderFiles`). */
  made?: string;
  /** The one-click found no Context Shopify app on this deployment, and says so. */
  noApp?: boolean;
  dataFolder: string;
  taken: ReadonlySet<string>;
  existing: DataSource | null;
  onMake: (files: AppSourceFiles) => Promise<string | null>;
  onClose: () => void;
}) {
  const [key, setKey] = useState("");
  const shared = useThemedStyles(connectStyles);
  const [account, setAccount] = useState(store);
  const [client, setClient] = useState("");
  const { busy, problem, make } = useMaking(onMake);
  const shopify = app === "shopify";
  const posthog = app === "posthog";
  const ready = key.trim() !== "" && (!(shopify || posthog) || account.trim() !== "") && !busy;
  const form = APP_FORMS[app];
  const word = SECRET_WORD[app];
  const sheets = shopify ? "orders.csv and traffic.csv" : posthog ? "events, pageviews, people and insights sheets" : `${APP_DATASETS[app]}.csv`;
  const when = FIRST_RUN_BEHIND.has(app) ? "in the next minutes" : "now";
  const lands =
    existing === null && made !== undefined
      ? `Connects ${made}/ with this ${word}, and syncs it ${when}. The ${word} is kept sealed, never in a file.`
      : existing === null
      ? `Makes ${dataFolder}/${app}/ with an about.md and ${sheets}, and syncs it ${when}. The ${word} is kept sealed, never in a file.`
      : `Connects ${existing.folder}/ again with this ${word}, in place of the one it had, and syncs it ${when}.`;
  return (
    <>
      <WayHead way={app} line={form.line} />
      {noApp ? <Text style={shared.lede}>One-click isn't set up on this Context yet, so connect with your store's own app.</Text> : null}
      {shopify ? (
        <>
          <TextField
            label="Store address"
            value={account}
            onChangeText={setAccount}
            placeholder="your-store.myshopify.com"
            hint="Settings → Domains shows it, ending in .myshopify.com."
            autoCapitalize="none"
            autoCorrect={false}
            testID="connect-app-account"
          />
          <TextField label="Client ID" value={client} onChangeText={setClient} placeholder="From the app's Settings" autoCapitalize="none" autoCorrect={false} testID="connect-app-client" />
        </>
      ) : null}
      {posthog ? (
        <TextField
          label="Project"
          value={account}
          onChangeText={setAccount}
          placeholder="https://us.posthog.com/project/12345"
          hint="Paste any page's address from the project, or its ID from Settings → Project (eu/12345 for the EU cloud)."
          autoCapitalize="none"
          autoCorrect={false}
          testID="connect-app-account"
        />
      ) : null}
      <TextField
        label={form.field}
        value={key}
        onChangeText={setKey}
        placeholder={form.placeholder}
        hint={form.hint}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        testID="connect-app-key"
      />
      {app === "cloudflare" ? (
        <TextField
          label="Account ID"
          optional
          value={account}
          onChangeText={setAccount}
          placeholder="Only when the token reaches several accounts"
          autoCapitalize="none"
          autoCorrect={false}
          testID="connect-app-account"
        />
      ) : null}
      <Problem text={problem} />
      <Foot
        lands={lands}
        busy={busy}
        ready={ready}
        label="Connect"
        busyLabel="Connecting…"
        onMake={() => ready && void make(appSourceFiles(dataFolder, app, { key, account, client }, existing, taken, made))}
        onClose={onClose}
        testID="connect-app-make"
      />
    </>
  );
}

export const connectStyles = (colors: Colors) =>
  StyleSheet.create({
    lede: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted, marginTop: -6 },
    section: { fontSize: pointerType.label, lineHeight: 14, fontWeight: "600", letterSpacing: 0.5, color: colors.muted },
    ways: { borderWidth: 1, borderColor: colors.line, borderRadius: radii.card, backgroundColor: colors.cardSurface, overflow: "hidden" },
    wayRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, paddingVertical: 11 },
    wayRowRule: { borderTopWidth: 1, borderTopColor: colors.line },
    way: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      backgroundColor: colors.cardSurface,
    },
    wayText: { flexGrow: 1, flexShrink: 1 },
    wayTitle: { fontSize: pointerType.ui, lineHeight: 18, fontWeight: "600", color: colors.text },
    wayLine: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    foot: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 10 },
    lands: { fontSize: pointerType.meta, lineHeight: 16 },
    // Tiles wrap, two or three a row, so a name is never broken across lines on a phone.
    tiles: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    tile: {
      flexGrow: 1,
      flexBasis: 128,
      gap: 2,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      backgroundColor: colors.cardSurface,
    },
    tileTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 6 },
    badge: { fontSize: pointerType.label, lineHeight: 14, fontWeight: "600", color: colors.okText, paddingHorizontal: 6, paddingVertical: 1, borderRadius: radii.xs, borderWidth: 1, borderColor: colors.okBorder },
    owners: { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.line },
    ownersText: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted, flexShrink: 1 },
  });
