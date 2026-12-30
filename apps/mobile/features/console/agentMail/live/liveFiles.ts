/** The files messages carry, at the gateway's `/files/attachment` beside its mail (`apps/mcp/src/live/attachmentRoute.js`). */

import { onPhone, type FilesPort } from "../data/attachments";

/** A big file on a slow line takes a while; past this it has stopped. */
const TIMEOUT_MS = 90_000;
/** Files going up at once from the phone app. Ten photos sharing a weak signal would all run out of time together. */
const AT_ONCE = 2;
const NO_ANSWER = "Didn’t upload. Check your connection.";

export function liveFiles({ url, token, onRefused, fetchImpl = (...asked) => globalThis.fetch(...asked) }: { url: string; token: (refresh: false | { rejected: string }) => Promise<string>; onRefused?: () => void; fetchImpl?: typeof fetch }): FilesPort {
  const send = async (type: string, body: Blob | string, gone?: AbortSignal): Promise<Response | null> => {
    const once = async (bearer: string) => {
      // Removed while it waited: never sent, and its place goes on to the next.
      if (gone?.aborted) throw new Error("removed");
      const abort = new AbortController();
      gone?.addEventListener("abort", () => abort.abort());
      const deadline = setTimeout(() => abort.abort(), TIMEOUT_MS);
      try {
        return await fetchImpl(url, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": type }, body, signal: abort.signal });
      } finally {
        clearTimeout(deadline);
      }
    };
    try {
      const bearer = await token(false);
      const answer = await once(bearer);
      // Refused once, asked again once with a new token, never a loop.
      if (answer.status !== 401) {
        if (answer.status === 403 || answer.status === 404) onRefused?.();
        return answer;
      }
      // Until a refresh succeeds this request has been refused, even if refreshing fails.
      let refreshed: Response | undefined;
      try {
        refreshed = await once(await token({ rejected: bearer }));
        return refreshed;
      } finally {
        if (refreshed?.status !== 200) onRefused?.();
      }
    } catch {
      return null;
    }
  };
  let going = 0;
  const waiting: (() => void)[] = [];
  /** Runs `job` when one of the places is free, so a file's time starts when it does. Null at once when the file is removed, whatever `job` is waiting on. */
  const inTurn = async <T>(job: () => Promise<T>, gone: AbortSignal): Promise<T | null> => {
    if (going < AT_ONCE) going += 1;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await Promise.race([job(), new Promise<null>((done) => (gone.aborted ? done(null) : gone.addEventListener("abort", () => done(null))))]);
    } finally {
      // The place goes straight to the next in line, or is given back.
      const next = waiting.shift();
      if (next === undefined) going -= 1;
      else next();
    }
  };
  /** What was opened, for as long as the page is: a file's name is made from its bytes, so it never changes. */
  const opened = new Map<string, Promise<Blob | null>>();
  return {
    store: async (file, type, gone = new AbortController().signal) => {
      const put = async (body: Blob, gone?: AbortSignal) => {
        const answer = await send(type, body, gone);
        return { status: answer?.status, said: (await answer?.json().catch(() => null)) as { leaf?: unknown; problem?: unknown } | null | undefined };
      };
      // React Native sends the file at `uri` itself, so a photo is never read into the app to be sent.
      const answered = onPhone(file) ? await inTurn(() => put({ uri: file.uri } as unknown as Blob, gone), gone) : await put(file);
      const said = answered?.said;
      if (answered?.status === 200 && typeof said?.leaf === "string") return { ok: true, leaf: said.leaf };
      return { ok: false, problem: typeof said?.problem === "string" ? said.problem : NO_ANSWER };
    },
    read: (note, leaf, signal) => {
      const key = `${note}\n${leaf}`;
      const had = signal ? undefined : opened.get(key);
      if (had !== undefined) return had;
      const asked = send("application/json", JSON.stringify({ note, leaf }), signal).then(async (answer) => (answer?.status === 200 ? await answer.blob() : null)).catch(() => null);
      // Export reads are independently cancelable and already deduplicated by the archive.
      if (signal) return asked;
      opened.set(key, asked);
      void asked.then((blob) => {
        if (blob === null) opened.delete(key);
        else if (opened.size > 40) opened.delete(opened.keys().next().value!);
      });
      return asked;
    },
  };
}
