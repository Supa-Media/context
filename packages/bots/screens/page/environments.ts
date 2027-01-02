/**
 * The Bots page's environments (`projects/bot-runner/environments-brief.md`, SUPA-208, and its mocks): each is a
 * note beside the bot cards, `<bots>/environments/<name>.md`, read with `botEnvironment.cjs`. Here: the list's words
 * (its network, repos and secrets in one line, which bots use it), the editor's form and its checks, and the note the
 * editor writes. A name is shown as words ("Web app") and kept as its file name (`web-app`), which a card's
 * `environment:` line names.
 */

import { environmentPathOf, environmentRef, hostOf, parseEnvironment, repoOf, secretShaped, validName, validVariableKey } from "@context/shared/src/botEnvironment.cjs";
import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import type { ListNote } from "@context/bots/host/folder";

export type Network = "none" | "allowlist" | "full";
export const NETWORKS: readonly Network[] = ["none", "allowlist", "full"];

/** Fix 9: plain words for each network choice, and what each lets the bot reach. */
export const NETWORK_LABEL: Readonly<Record<Network, string>> = { none: "None", allowlist: "Only these hosts", full: "Any host" };
export const NETWORK_HELP: Readonly<Record<Network, string>> = {
  none: "No internet. Context and its model still work.",
  allowlist: "Only these hosts, plus Context and its model.",
  full: "Any host on the internet.",
};
const NETWORK_SUMMARY: Readonly<Record<Network, string>> = { none: "No network", allowlist: "Only these hosts", full: "Any host" };

export interface EnvironmentSummary {
  readonly name: string;
  readonly path: string;
  readonly network: Network;
  readonly hosts: readonly string[];
  readonly repos: readonly string[];
}

/**
 * The environment a link names (`?environment=web-app`, `bot_run`'s secret-link), or null: one valid file name, never
 * a list. Only the name rides in a link; the value is pasted on the form it opens.
 */
export function environmentFromQuery(raw: unknown): string | null {
  return typeof raw === "string" && validName(raw) ? raw : null;
}

/** The folder a card's environments live in: beside its bot folders. */
export function environmentFolderOf(cardPath: string): string | null {
  const path = environmentPathOf(cardPath, "x");
  return path === null ? null : path.slice(0, -"/x.md".length);
}

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : typeof value === "string" && value.trim() !== "" ? [value] : []);

/** The environments in `folder`, from their front matter alone: the ones most bot cards name first, then by name. */
export function environmentsIn(folder: string | null, notes: readonly ListNote[]): EnvironmentSummary[] {
  if (folder === null) return [];
  const found: EnvironmentSummary[] = [];
  for (const note of notes) {
    if (!note.path.startsWith(`${folder}/`) || !isNotePath(note.path)) continue;
    const name = note.path.slice(folder.length + 1, -3);
    if (!validName(name)) continue;
    const props = (note.properties ?? {}) as Record<string, unknown>;
    const raw = typeof props.network === "string" ? props.network.trim().toLowerCase() : "";
    const network = (NETWORKS as readonly string[]).includes(raw) ? (raw as Network) : "allowlist";
    found.push({ name, path: note.path, network, hosts: listOf(props.hosts), repos: listOf(props.repos) });
  }
  // The most used first, as the mocks list them (Web app, used by 2 bots, above Research); then by name.
  const uses = (name: string) => notes.filter((note) => note.path.endsWith("/about.md") && (note.properties as Record<string, unknown> | undefined)?.environment === name).length;
  return found.sort((a, b) => uses(b.name) - uses(a.name) || a.name.localeCompare(b.name));
}

/** "web-app" → "Web app", and another person's "ada/web-app" → "@ada's Web app". */
export function titleOf(named: string): string {
  const { owner = null, name = named } = environmentRef(named) ?? {};
  const words = name.replace(/-/g, " ");
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  return owner === null ? title : `@${owner}'s ${title}`;
}

/** In a sentence: "the Web app environment", "@ada's Web app environment". */
export const theEnvironment = (named: string): string => `${environmentRef(named)?.owner == null ? "the " : ""}${titleOf(named)} environment`;

/** Said wherever a login is saved for an environment (docs/decisions/app-and-console/workspace-environments.md). */
export const EVERYONES_LOGINS = "Any bot in this workspace can use logins saved here, and that work counts toward your plans.";

/** "Web app" → "web-app", the note's file name; null when it can't be one. */
export function nameOf(title: string): string | null {
  const name = title.trim().toLowerCase().replace(/\s+/g, "-");
  return validName(name) ? name : null;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "Only these hosts · 2 repos · 1 secret"; the secrets left out until they are read. */
export function summaryWords(env: EnvironmentSummary, secrets?: number): string {
  return [NETWORK_SUMMARY[env.network], ...(env.repos.length === 0 ? [] : [count(env.repos.length, "repo")]), ...(secrets === undefined || secrets === 0 ? [] : [count(secrets, "secret")])].join(" · ");
}

/** "Used by Scout", "Used by 2 bots", or "No bots connected". */
export function usedWords(users: readonly string[]): string {
  if (users.length === 0) return "No bots connected";
  return users.length === 1 ? `Used by ${users[0]}` : `Used by ${users.length} bots`;
}

/** What the editor holds: the lists as the boxes show them, one per line. */
export interface EnvironmentForm {
  readonly title: string;
  readonly network: Network;
  readonly hosts: string;
  readonly setup: string;
  readonly variables: string;
  readonly repos: readonly string[];
}

export const EMPTY_FORM: EnvironmentForm = { title: "", network: "full", hosts: "", setup: "", variables: "", repos: [] };

/** The form for an environment's note, or null when the note can't be read as one. */
export function formOf(name: string, text: string): EnvironmentForm | null {
  const parsed = parseEnvironment(text, name);
  if (!("environment" in parsed)) return null;
  const env = parsed.environment;
  return {
    title: titleOf(name),
    network: env.network,
    hosts: env.hosts.join("\n"),
    setup: env.setup,
    variables: Object.entries(env.variables).map(([key, value]) => `${key}=${value}`).join("\n"),
    repos: env.repos,
  };
}

export type FormField = "name" | "hosts" | "variables" | "repos";
export type FormErrors = Partial<Record<FormField, string>>;
/** The order the editor's fields read in: the first error is focused. */
export const FIELD_ORDER: readonly FormField[] = ["name", "hosts", "variables", "repos"];

const lines = (text: string) => text.split("\n").map((line) => line.trim());

/** What is wrong with the form, field by field, in words that say the fix; empty when it can be saved. */
export function checkForm(form: EnvironmentForm, taken: readonly string[]): FormErrors {
  const errors: FormErrors = {};
  const name = nameOf(form.title);
  if (form.title.trim() === "") errors.name = "Name it, like Web app.";
  else if (name === null) errors.name = "Use letters, digits and spaces, like Web app.";
  else if (taken.includes(name)) errors.name = `You already have an environment called ${titleOf(name)}.`;
  if (form.network === "allowlist") {
    const bad = lines(form.hosts).find((line) => line !== "" && hostOf(line) === null);
    if (bad !== undefined) errors.hosts = /\s/.test(bad) ? `"${bad}" isn't a host. Remove the space.` : `"${bad}" isn't a host. Use a name like api.example.com.`;
  }
  const variableLines = form.variables.split("\n");
  for (let i = 0; i < variableLines.length; i += 1) {
    const line = variableLines[i]!.trim();
    if (line === "" || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    const key = at === -1 ? "" : line.slice(0, at).trim();
    if (at === -1 || !validVariableKey(key)) {
      errors.variables = `Line ${i + 1} needs KEY=value.`;
      break;
    }
    if (secretShaped(key, line.slice(at + 1).trim())) {
      errors.variables = `Line ${i + 1} looks like a secret. Put it in Network secrets.`;
      break;
    }
  }
  const badRepo = form.repos.find((repo) => repoOf(repo) === null);
  if (badRepo !== undefined) errors.repos = `"${badRepo}" isn't owner/repo.`;
  return errors;
}

const quoted = (value: string) => `"${value.replace(/"/g, "")}"`;

/** The environment's note, as `parseEnvironment` reads it back. */
export function noteOf(form: EnvironmentForm): string {
  const hosts = form.network === "allowlist" ? lines(form.hosts).filter((line) => line !== "") : [];
  const variables = lines(form.variables).filter((line) => line !== "");
  const out = ["---", `network: ${form.network}`];
  if (hosts.length > 0) out.push(`hosts: [${hosts.map(quoted).join(", ")}]`);
  if (form.repos.length > 0) out.push(`repos: [${form.repos.map(quoted).join(", ")}]`);
  out.push("---", "");
  if (form.setup.trim() !== "") out.push("## Setup", "", "```bash", form.setup.trim(), "```", "");
  if (variables.length > 0) out.push("## Variables", "", "```", ...variables, "```", "");
  return out.join("\n");
}
