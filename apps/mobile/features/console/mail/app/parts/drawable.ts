/** What an image can be drawn from, for a picture a message carries. */

import { dataUrlFor } from "../../../files/imageBytes";
import { onPhone, type Held } from "../data/attachments";

/** The phone's own copy is drawn where it is. React Native's blob can't hand over its bytes, only a reader of them can. */
export async function drawable(held: Held): Promise<string> {
  if (onPhone(held)) return held.uri;
  if (typeof held.arrayBuffer === "function") return dataUrlFor(await held.arrayBuffer(), held.type);
  return await new Promise((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => failed(new Error("picture did not read"));
    reader.readAsDataURL(held);
  });
}
