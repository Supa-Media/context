import { toFileError } from "../browser";
import { baseName, moveTargetFor, parentPath } from "../paths";

/** Names tried before a move gives up and says so. */
const ATTEMPTS = 20;

/**
 * Move to `to`, or to the next free name beside it when the bucket says that
 * one is taken: by a folder this device has not listed, or by something that
 * landed there since. Answers where it went. Nothing is ever overwritten.
 */
export async function moveToFreeName(to: string, move: (to: string) => Promise<unknown>): Promise<string> {
  const taken = new Set<string>();
  for (;;) {
    const at = moveTargetFor(to, parentPath(to), taken);
    try {
      await move(at);
      return at;
    } catch (error) {
      if (toFileError(error).code !== "DESTINATION_EXISTS" || taken.size + 1 >= ATTEMPTS) throw error;
      taken.add(baseName(at));
    }
  }
}
