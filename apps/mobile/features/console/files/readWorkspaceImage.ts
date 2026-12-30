import { postWithGrant } from "../../offline/folderTransport";
import { noteReadUrl } from "./gatewayNoteRead";

type Picture = { bytes: ArrayBuffer; contentType: string };

/**
 * The attachment door checks both the note's visibility and the embedded leaf in one request.
 * A sound, a legacy caller without a gateway, or a missing initial grant uses the old reader.
 * A gateway denial is final even if refreshing the grant failed.
 */
export async function readWorkspaceImage(
  endpoint: string,
  token: (refresh: false | { rejected: string }) => Promise<string>,
  note: string,
  leaf: string,
  legacy: () => Promise<Picture>,
): Promise<Picture> {
  const base = noteReadUrl(endpoint, null);
  if (!base || typeof globalThis.fetch !== "function" || !/\.(png|jpe?g|webp|gif)$/i.test(leaf)) return legacy();
  let asked = false;
  const answer = await postWithGrant({
    url: new URL("/files/attachment", base).href,
    body: JSON.stringify({ note, leaf }),
    token: async (refresh) => {
      const grant = await token(refresh);
      if (!grant) throw new Error("No console grant");
      asked = true;
      return grant;
    },
    timeoutMs: 25_000,
    retainDenial: true,
    read: async (response) => {
      if (response.status !== 200) return null;
      const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (!contentType || !/^image\/(png|jpeg|webp|gif)$/.test(contentType)) return null;
      return { bytes: await response.arrayBuffer(), contentType };
    },
  });
  if (!asked) return legacy();
  if (!answer?.body) throw new Error("Image unavailable");
  return answer.body as Picture;
}
