/**
 * A mail note read once for a send, where the caller had to read it first: the page's route reads a thread's note to know
 * who a reply is to, and a position's conversation is read to see whether it is there. The send then made the same two
 * calls to the workspace object again.
 *
 * Kept on the store of one request, under the path it was read by, and taken once. It is never trusted to be current:
 * the save names the version that was read (`expected_etag`), and a note that has changed is read again.
 */

const READ = Symbol("mail note read ahead");

export function keepRead(store, path, read) {
  if (read && !read.isError) store[READ] = { path, read };
  return read;
}

/** For a send that ended before it took its read: the next call on this store must not be handed it. */
export function dropRead(store) {
  if (store?.[READ]) store[READ] = null;
}

/** What was read at `path`, once, or null. */
export function takeRead(store, path) {
  const held = store?.[READ] ?? null;
  if (held === null || held.path !== path) return null;
  store[READ] = null;
  return held.read;
}
