/** A note kept on somebody's computer, typed in from here: how its controller reaches it and what this device keeps. */
import type { KeyValueStore } from "../../offline/memory";
import type { NotesDoor } from "../files/device/notesDoor";
import type { CollaborationTransport } from "./durable";

export function doorTransport(together: NonNullable<NotesDoor["together"]>, workspaceId: string): CollaborationTransport {
  // The door signs in for itself, where it has to.
  return { mint: async () => "", request: (_token, asked) => together(workspaceId, asked) };
}

/** Whether a controller's record holds words that computer doesn't have yet. */
function waits(value: string): boolean {
  try {
    const { pending, recovery } = JSON.parse(value) as { pending?: unknown[]; recovery?: unknown };
    return recovery !== undefined || !Array.isArray(pending) || pending.length > 0;
  } catch {
    return true;
  }
}

/** `store`, keeping words on this device only until they are on that computer: no copy of its notes stays here. */
export const unsentOnly = (store: KeyValueStore): KeyValueStore =>
  Object.assign(Object.create(store) as KeyValueStore, {
    set: (key: string, value: string) => (waits(value) ? store.set(key, value) : store.remove(key)),
  });
