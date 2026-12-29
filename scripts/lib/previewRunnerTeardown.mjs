/**
 * Teardown for SUPA-432 route 2's preview runner (brief section 8, T4).
 *
 * Deletes the pull request's runner Worker, its stand-in Worker, any Durable Object namespace or storage left
 * behind, and any fallback container application or image. Then lists everything again and returns every leftover
 * so the caller fails the run if anything remains.
 *
 * The no-container route is the only route used. Container cleanup is present for the route 2a fallback so a failed
 * experiment cannot leave a container behind, never to claim the container intercept was tested.
 */
import { standinName, runnerName, validPr } from "./previewRunnerTrust.mjs";

export const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";

export function cloudflareApi(token, { fetchImpl = fetch } = {}) {
  return {
    async request(method, path) {
      const response = await fetchImpl(`${CLOUDFLARE_API}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      });
      if (response.status === 404) return null;
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.success === false) {
        const message = body.errors?.map((entry) => entry.message).join("; ") || `HTTP ${response.status}`;
        throw new Error(`${method} ${path.split("?")[0]} failed: ${message}`);
      }
      return body.result ?? null;
    },
  };
}

const asList = (result, keys = []) => {
  if (Array.isArray(result)) return result;
  for (const key of keys) if (Array.isArray(result?.[key])) return result[key];
  return [];
};

async function listNamespaces(api, account) {
  return asList(await api.request("GET", `/accounts/${account}/workers/durable_objects/namespaces?per_page=1000`), ["namespaces"]);
}

async function listScripts(api, account) {
  return asList(await api.request("GET", `/accounts/${account}/workers/scripts`), ["scripts"]).map((entry) => (typeof entry === "string" ? { id: entry } : entry));
}

async function listContainerApps(api, account) {
  const result = await api.request("GET", `/accounts/${account}/workers/containers/applications?per_page=100`);
  return asList(result, ["applications", "apps"]);
}

async function listContainerImages(api, account) {
  const result = await api.request("GET", `/accounts/${account}/workers/containers/images?per_page=100`);
  return asList(result, ["images"]);
}

/** Delete one preview runner and standin, including any leftover Durable Object storage and fallback container. */
export async function deleteRunnerPreview({ env, pr, api, log = console.log }) {
  const prText = validPr(pr);
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const runner = runnerName(prText);
  const standin = standinName(prText);
  const names = [runner, standin];
  const deleted = { workers: [], namespaces: [], containers: [], images: [] };

  // Runner first: it binds the stand-in.
  for (const name of names) {
    try {
      await api.request("DELETE", `/accounts/${account}/workers/scripts/${encodeURIComponent(name)}?force=true`);
      deleted.workers.push(name);
      log(`deleted preview runner Worker ${name}`);
    } catch (error) {
      log(`::warning::could not delete Worker ${name}: ${error.message}`);
    }
  }

  // Deleting a script normally removes its Durable Object namespaces, but never assume it did. Remove any
  // namespace still bound to these scripts, then check for storage left behind.
  for (const namespace of await listNamespaces(api, account)) {
    if (!names.includes(namespace?.script)) continue;
    const id = namespace.id ?? namespace.namespace_id ?? namespace.class;
    try {
      await api.request("DELETE", `/accounts/${account}/workers/durable_objects/namespaces/${encodeURIComponent(id)}`);
      deleted.namespaces.push(`${namespace.script}.${namespace.class ?? id}`);
      log(`deleted Durable Object namespace ${namespace.script}.${namespace.class ?? id}`);
    } catch (error) {
      log(`::warning::could not delete Durable Object namespace ${namespace.script}.${namespace.class ?? id}: ${error.message}`);
    }
  }

  // No-container route leaves none of these. If route 2a was ever tried, delete its application and image too.
  for (const app of await listContainerApps(api, account)) {
    const name = app?.name ?? app?.id;
    if (!names.includes(name)) continue;
    const id = app?.id ?? app?.name;
    try {
      await api.request("DELETE", `/accounts/${account}/workers/containers/applications/${encodeURIComponent(id)}`);
      deleted.containers.push(name);
      log(`deleted fallback container application ${name}`);
    } catch (error) {
      log(`::warning::could not delete container application ${name}: ${error.message}`);
    }
  }
  for (const image of await listContainerImages(api, account)) {
    const name = image?.name ?? image?.tag ?? image?.id;
    if (!names.includes(name) && !image?.name?.includes(`-pr${prText}`)) continue;
    const id = image?.id ?? image?.name ?? name;
    try {
      await api.request("DELETE", `/accounts/${account}/workers/containers/images/${encodeURIComponent(id)}`);
      deleted.images.push(name);
      log(`deleted fallback container image ${name}`);
    } catch (error) {
      log(`::warning::could not delete container image ${name}: ${error.message}`);
    }
  }

  const left = [];
  for (const script of await listScripts(api, account)) {
    if (names.includes(script.id)) left.push(`Worker ${script.id}`);
  }
  for (const namespace of await listNamespaces(api, account)) {
    if (names.includes(namespace?.script)) left.push(`Durable Object namespace ${namespace.script}.${namespace.class ?? namespace.id}`);
  }
  for (const app of await listContainerApps(api, account)) {
    const name = app?.name ?? app?.id;
    if (names.includes(name)) left.push(`container application ${name}`);
  }
  for (const image of await listContainerImages(api, account)) {
    const name = image?.name ?? image?.tag ?? image?.id;
    if (names.includes(name) || image?.name?.includes(`-pr${prText}`)) left.push(`container image ${name}`);
  }
  if (left.length === 0) log(`pull request #${prText}: preview runner, stand-in, Durable Object storage and container are gone.`);
  for (const line of left) log(`::error::pull request #${prText} left ${line}`);
  return { leftovers: left, deleted };
}

/** The workers `preview-cleanup.yml` can also delete in verifyGone; names for one pull request. */
export function runnerWorkerNames(pr) {
  return [runnerName(pr), standinName(pr)];
}
