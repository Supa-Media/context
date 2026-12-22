/**
 * Connect a source (board 02): the board's **Apps**, for an owner, each connected once: GitHub by installing
 * Context's read-only GitHub App (`GithubConnect.tsx`, boards 02b and 02c, on the web only), Stripe and Cloudflare
 * with a read-only key, PostHog with a personal API key and its project, Shopify by approving Context's read-only
 * Shopify app on Shopify's page (`ShopifyConnect.tsx`, on the web) or with the store's own app's client ID and secret;
 * and its "Your own" ways, **Send from your code** and **Fetch from a link**.
 *
 * - An app's form takes the key (and, for a Cloudflare token reaching several accounts, the account ID), makes the
 *   app's folder (`about.md` saying `source: stripe` or `source: cloudflare`, and its empty sheet) unless one is there, and
 *   hands the key to the gateway, which checks it with the app and keeps it sealed. It is never written to a file.
 *
 * - Send from your code makes the source's folder in the data folder (`about.md` saying `source: push`, and one
 *   dataset sheet with the columns named here), then the sheet's own key flow makes a key, shown once.
 * - Fetch from a link makes the folder (`about.md` saying `source: url` with the address and the dataset, and the
 *   dataset's empty sheet), then the caller arms the sync, which runs it at once, and opens the source's page.
 *
 * It is a page over the console (`features/flow/Flow.tsx`): a row for each app and each way, and each one's form
 * is the row that says what it can do, one to three boxes, and the page's own two buttons.
 */

import { useState } from "react";
import { FlowField, FlowGroup, FlowModal, FlowNote, type FlowBar } from "../../../flow/Flow";
import { RowButton, SettingsRow } from "../../settings/rows/SettingsRow";
import { Foot, Problem } from "./connectParts";
import { appSourceFiles, pushSourceFiles, urlSourceFiles, type AppSourceFiles, type ConnectApp, type PushSourceFiles, type UrlSourceFiles } from "./dataWrites";
import type { DataSource } from "./sources";
import { GithubForm, GithubRepos, type GithubFlow } from "./GithubConnect";
import { ShopifyForm } from "./ShopifyConnect";
import type { ShopifyFlow } from "./shopifySync";

type Way = "push" | "url" | ConnectApp | "github" | "github-repos";

const APPS: Readonly<Record<ConnectApp | "github", { title: string; line: string }>> = {
  stripe: { title: "Stripe", line: "Revenue" },
  cloudflare: { title: "Cloudflare", line: "AI spend" },
  shopify: { title: "Shopify", line: "Orders and visits" },
  posthog: { title: "PostHog", line: "Events and people" },
  github: { title: "GitHub", line: "Pull requests and deploys" },
};

const APP_FORMS: Readonly<Record<ConnectApp, { field: string; placeholder: string; hint: string }>> = {
  stripe: {
    field: "Restricted key",
    placeholder: "rk_live_…",
    hint: "In Stripe: Developers › API keys › Create restricted key › Balance transactions: Read",
  },
  cloudflare: {
    field: "API token",
    placeholder: "Paste the token",
    hint: "In Cloudflare: My Profile › API Tokens › Create Token › Account Analytics: Read",
  },
  shopify: {
    field: "Client secret",
    placeholder: "shpss_…",
    hint: "In Shopify: Settings › Apps › Develop apps › Dev Dashboard. Scopes: read_orders, read_all_orders, read_customers, read_reports",
  },
  posthog: {
    field: "Personal API key",
    placeholder: "phx_…",
    hint: "In PostHog: Settings › Personal API keys › Create, for this project: Query Read, Insight Read (optional)",
  },
};

/** What an app's secret is called in a sentence. */
const SECRET_WORD: Readonly<Record<ConnectApp, string>> = { stripe: "key", cloudflare: "token", shopify: "secret", posthog: "key" };

const WAYS: Readonly<Record<"push" | "url", { title: string; line: string; icon: "key" | "globe" }>> = {
  push: { title: "Send from your code", line: "A key and one web request", icon: "key" },
  url: { title: "Fetch from a link", line: "JSON or CSV, every hour", icon: "globe" },
};

export function ConnectSourceDialog({
  dataFolder,
  taken,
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
  // Nothing to choose between: straight to the one way there is.
  const only: Way | null = onMakeUrl === undefined && onConnectApp === undefined ? "push" : null;
  const [way, setWay] = useState<Way | null>(start ?? only);
  // Set once GitHub connected in this dialog: its first sync is still running, and the picker says so.
  const [firstRun, setFirstRun] = useState(false);
  const existing = (app: ConnectApp | "github") => sources?.find((source) => source.kind === app) ?? null;
  // Set once the owner chose the store's own app over the one-click, or this deployment has no Shopify app yet.
  const [ownApp, setOwnApp] = useState<{ store: string; made: string | null; why: "asked" | "no-app" } | null>(null);
  const listed = start === undefined && only === null;
  // A form's Cancel and its way back both return to the list it was opened from, and leave where there was none.
  const leave = listed
    ? () => {
        setOwnApp(null);
        setWay(null);
      }
    : onClose;
  const shown = (way === "github" || way === "github-repos") && github === undefined ? null : way;
  const bar: FlowBar = shown === null || !listed || shown === "github-repos" ? { onClose, closeTestID: "connect-close" } : { back: { label: "Sources", onPress: leave, testID: "connect-back" } };
  const title = shown === null ? "Connect a source" : shown === "push" || shown === "url" ? WAYS[shown].title : shown === "github-repos" ? "GitHub" : APPS[shown].title;
  return (
    <FlowModal title={title} bar={bar} onRequestClose={shown === null ? onClose : leave}>
      {shown === null ? (
        <Choose onPick={setWay} apps={onConnectApp !== undefined} github={github !== undefined} url={onMakeUrl !== undefined} connected={(app) => existing(app) !== null} />
      ) : shown === "github" ? (
        <GithubForm
          flow={github!}
          onConnected={() => {
            setFirstRun(true);
            setWay("github-repos");
          }}
          onClose={leave}
        />
      ) : shown === "github-repos" ? (
        <GithubRepos flow={github!} firstRun={firstRun} onClose={onClose} />
      ) : shown === "push" ? (
        <PushForm dataFolder={dataFolder} taken={taken} onMake={onMake} onClose={leave} />
      ) : shown === "url" ? (
        <UrlForm dataFolder={dataFolder} taken={taken} onMake={onMakeUrl!} onClose={leave} />
      ) : shown === "shopify" && shopify !== undefined && ownApp === null ? (
        <ShopifyForm flow={shopify} onConnected={onClose} onOwnApp={(store, made, why) => setOwnApp({ store, made, why })} onClose={leave} />
      ) : (
        <AppForm
          {...(ownApp === null ? {} : { store: ownApp.store, ...(ownApp.made === null ? {} : { made: ownApp.made }), ...(ownApp.why === "no-app" ? { noApp: true } : {}) })}
          app={shown}
          dataFolder={dataFolder}
          taken={taken}
          existing={existing(shown)}
          onMake={onConnectApp!}
          onClose={leave}
        />
      )}
    </FlowModal>
  );
}

/** The apps an owner connects, then the "Your own" ways, each row's button opening its form. */
function Choose({ onPick, apps, github, url, connected }: { onPick: (way: Way) => void; apps: boolean; github: boolean; url: boolean; connected: (app: ConnectApp | "github") => boolean }) {
  const shown = (Object.keys(APPS) as (ConnectApp | "github")[]).filter((app) => app !== "github" || github);
  const own: ("push" | "url")[] = url ? ["push", "url"] : ["push"];
  return (
    <>
      {apps || github ? (
        <FlowGroup title="Apps">
          {shown
            .filter((app) => apps || app === "github")
            .map((app) => {
              const on = connected(app);
              return (
                <SettingsRow
                  key={app}
                  logo={app}
                  title={APPS[app].title}
                  value={on ? "Connected" : APPS[app].line}
                  testID={`connect-row-${app}`}
                  control={
                    <RowButton
                      label={on ? "Change" : "Connect"}
                      accessibilityLabel={on ? `${APPS[app].title}, connected. Connect it again` : `Connect ${APPS[app].title}`}
                      onPress={() => onPick(app)}
                      testID={`connect-app-${app}`}
                    />
                  }
                />
              );
            })}
        </FlowGroup>
      ) : null}
      <FlowGroup title="Your own">
        {own.map((each) => (
          <SettingsRow
            key={each}
            icon={WAYS[each].icon}
            title={WAYS[each].title}
            value={WAYS[each].line}
            testID={`connect-row-${each}`}
            control={<RowButton label="Set up" accessibilityLabel={`Set up ${WAYS[each].title.toLowerCase()}`} onPress={() => onPick(each)} testID={`connect-way-${each}`} />}
          />
        ))}
      </FlowGroup>
    </>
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
      <FlowGroup testID="connect-push">
        <SettingsRow icon="key" title="A key that can only add rows" value={`Makes a folder in ${dataFolder}. Its key comes next`} />
        <FlowField label="Name" value={name} onChangeText={setName} placeholder="Such as Eval CI" testID="connect-name" />
        <FlowField label="Dataset" value={dataset} onChangeText={setDataset} placeholder="Such as bench-runs" testID="connect-dataset" />
        <FlowField
          label="Columns"
          value={columns}
          onChangeText={setColumns}
          placeholder="suite, p95 ms:number, errors:number"
          hint="Separated by commas. Add :number or :date to type one"
          testID="connect-columns"
        />
        <Problem text={problem} />
      </FlowGroup>
      <Foot busy={busy} ready={ready} onMake={() => ready && void make(pushSourceFiles(dataFolder, name, dataset, columns, taken))} onClose={onClose} testID="connect-make" />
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
      <FlowGroup testID="connect-url">
        <SettingsRow icon="globe" title="Fetched every hour" value="No key or sign-in is sent" />
        <FlowField
          label="Address"
          value={address}
          onChangeText={setAddress}
          placeholder="https://status.example.com/incidents.json"
          hint="https. A JSON list of rows, or CSV"
          testID="connect-url-address"
        />
        <FlowField label="Dataset" value={dataset} onChangeText={setDataset} placeholder="Such as open-incidents" testID="connect-url-dataset" />
        <Problem text={problem} />
      </FlowGroup>
      <Foot busy={busy} ready={ready} onMake={() => ready && void make(urlSourceFiles(dataFolder, address, dataset, taken))} onClose={onClose} testID="connect-url-make" />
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
  const [account, setAccount] = useState(store);
  const [client, setClient] = useState("");
  const { busy, problem, make } = useMaking(onMake);
  const shopify = app === "shopify";
  const posthog = app === "posthog";
  const ready = key.trim() !== "" && (!(shopify || posthog) || account.trim() !== "") && !busy;
  const form = APP_FORMS[app];
  const word = SECRET_WORD[app];
  // Connecting again says what it replaces; a new source says the one thing worth knowing about handing over a key.
  const kept = existing === null ? `The ${word} is kept sealed` : `Replaces the ${word} ${existing.folder} had`;
  return (
    <>
      {noApp ? <FlowNote>One-click isn't set up here. Use your store's own app</FlowNote> : null}
      <FlowGroup testID={`connect-${app}`}>
        <SettingsRow icon="shield" title="Read-only, every hour" value={kept} />
        {shopify ? (
          <>
            <FlowField
              label="Store address"
              value={account}
              onChangeText={setAccount}
              placeholder="your-store.myshopify.com"
              hint="Settings › Domains"
              autoCapitalize="none"
              autoCorrect={false}
              testID="connect-app-account"
            />
            <FlowField label="Client ID" value={client} onChangeText={setClient} placeholder="From the app's Settings" autoCapitalize="none" autoCorrect={false} testID="connect-app-client" />
          </>
        ) : null}
        {posthog ? (
          <FlowField
            label="Project"
            value={account}
            onChangeText={setAccount}
            placeholder="https://us.posthog.com/project/12345"
            hint="Any page's address, or its ID (eu/12345 for EU)"
            autoCapitalize="none"
            autoCorrect={false}
            testID="connect-app-account"
          />
        ) : null}
        <FlowField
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
          <FlowField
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
      </FlowGroup>
      <Foot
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
