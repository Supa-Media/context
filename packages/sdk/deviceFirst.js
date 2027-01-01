/** The device can preview a page only until the server settles. */
export function deviceFirst({ device, server, show, drop, refused, signal }) {
  let settled = false;

  async function readServer() {
    try {
      return await server();
    } catch (error) {
      try {
        if (refused(error)) Promise.resolve(drop()).catch(() => {});
      } catch {
        // A failing callback must leave the caller's server error intact.
      }
      throw error;
    } finally {
      settled = true;
    }
  }

  async function preview() {
    const page = await device();
    if (page != null && !settled && !signal?.aborted) await show(page);
  }

  const answer = readServer();
  // A missed preview leaves the server read alone.
  preview().catch(() => {});
  return answer;
}
