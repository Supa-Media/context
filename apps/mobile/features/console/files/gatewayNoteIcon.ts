import { gatewayOriginFrom } from "../../meetings/gateway";
import { liveFiles } from "../agentMail/live/liveFiles";
import { dataUrlFor } from "./imageBytes";

type Token = Parameters<typeof liveFiles>[0]["token"];

/** What a workspace's notes name, pictures and files, read through the note. `null` with no gateway to ask. */
export function noteFiles(endpoint: string, token: Token, onRefused?: () => void) {
  const origin = gatewayOriginFrom(endpoint);
  return origin === null ? null : liveFiles({ url: `${origin}/files/attachment`, token, onRefused });
}

// The gateway that holds the live note checks the reader's access and that
// the saved text names this picture. Never put either name in a public URL.
export function gatewayNoteIcon(endpoint: string, token: Token) {
  if (gatewayOriginFrom(endpoint) === null) return undefined;
  return async (note: string, leaf: string) => {
    const picture = await noteFiles(endpoint, token)?.read(note, leaf);
    if (!picture || !/^image\/(png|jpeg|webp|gif)$/i.test(picture.type)) return null;
    return dataUrlFor(await picture.arrayBuffer(), picture.type);
  };
}
