/** The files messages carry, at the gateway's `/files/attachment` beside its mail (`apps/mcp/src/live/attachmentRoute.js`). */

import { onPhone, type FilesPort } from "../data/attachments";

/** A big file on a slow line takes a while; past this it has stopped. */
const TIMEOUT_MS = 90_000;
const NO_ANSWER = "Didn’t upload. Check your connection.";

export function liveFiles({ url, token, fetchImpl = (...asked) => globalThis.fetch(...asked) }: { url: string; token: (refresh: false | { rejected: string }) => Promise<string>; fetchImpl?: typeof fetch }): FilesPort {
  const send = async (type: string, body: Blob | string): Promise<Response | null> => {
    const once = async (bearer: string) => {
      const abort = new AbortController();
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
      return answer.status === 401 ? await once(await token({ rejected: bearer })) : answer;
    } catch {
      return null;
    }
  };
  /** What was opened, for as long as the page is: a file's name is made from its bytes, so it never changes. */
  const opened = new Map<string, Promise<Blob | null>>();
  return {
    store: async (file, type) => {
      // React Native sends the file at `uri` itself, so a photo is never read into the app to be sent.
      const answer = await send(type, onPhone(file) ? ({ uri: file.uri } as unknown as Blob) : file);
      const said = (await answer?.json().catch(() => null)) as { leaf?: unknown; problem?: unknown } | null | undefined;
      if (answer?.status === 200 && typeof said?.leaf === "string") return { ok: true, leaf: said.leaf };
      return { ok: false, problem: typeof said?.problem === "string" ? said.problem : NO_ANSWER };
    },
    read: (note, leaf) => {
      const key = `${note}\n${leaf}`;
      const had = opened.get(key);
      if (had !== undefined) return had;
      const asked = send("application/json", JSON.stringify({ note, leaf })).then(async (answer) => (answer?.status === 200 ? await answer.blob() : null)).catch(() => null);
      opened.set(key, asked);
      void asked.then((blob) => {
        if (blob === null) opened.delete(key);
        else if (opened.size > 40) opened.delete(opened.keys().next().value!);
      });
      return asked;
    },
  };
}
