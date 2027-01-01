/**
 * The name this device files a local workspace's unsent typing under.
 *
 * A workspace hosted on this Mac still needs the console's safety net: words
 * whose save failed are kept and tried again. But the queue of every *other*
 * workspace is emptied to the cloud by a background pass that knows nothing but
 * the id each queue is filed under (`drainAll.ts`), and it runs before the list
 * of workspaces has loaded. So the id itself says where the words belong, and
 * that pass skips it.
 */
const THIS_MAC = "this-mac.";

export const onThisMac = (workspaceId: string): string => `${THIS_MAC}${workspaceId}`;

/** Whether a queue is a local workspace's: only the Mac app's own notes may take it. */
/** The workspace a queue is for, whichever way it is filed. */
export const workspaceOf = (queueId: string): string => (belongsOnThisMac(queueId) ? queueId.slice(THIS_MAC.length) : queueId);

export const belongsOnThisMac = (queueId: string): boolean => queueId.startsWith(THIS_MAC);
