import { liveFiles } from "../agentMail/live/liveFiles";
import { dataUrlFor } from "./imageBytes";
import { noteReadUrl } from "./gatewayNoteRead";

// The gateway that holds the live note checks the reader's access and that
// the saved text names this picture. Never put either name in a public URL.
export function gatewayNoteIcon(endpoint: string, token: Parameters<typeof liveFiles>[0]["token"]) {
  const read = noteReadUrl(endpoint, null);
  if (!read) return undefined;
  const url = new URL("/files/attachment", read).href;
  return async (note: string, leaf: string) => {
    const picture = await liveFiles({ url, token }).read(note, leaf);
    if (!picture || !/^image\/(png|jpeg|webp|gif)$/i.test(picture.type)) return null;
    return dataUrlFor(await picture.arrayBuffer(), picture.type);
  };
}
