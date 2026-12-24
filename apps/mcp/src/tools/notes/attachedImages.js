/** The images a `write_note` call attaches, checked against the note they go in. */

import { isDrawingPath } from "../../../../../packages/drawings/src/excalidraw.js";
import { isEncryptedNote } from "../../encryption.js";
import { prepareNoteImages } from "../../notes/uploadedImages.js";

export async function prepareAttachedImages(store, path, content, images, storedBody) {
  if (images === undefined) return { content, images: [] };
  if (isDrawingPath(path)) return { error: "images cannot be attached to a drawing: attach the image to a note instead, and embed the drawing there." };
  if (storedBody !== null && isEncryptedNote(storedBody)) {
    return {
      error:
        "this note is encrypted, and an attached image would be stored in the clear beside it. " +
        "Nothing was written; attach the image to a note that is not encrypted.",
    };
  }
  return prepareNoteImages(content, images, store);
}
