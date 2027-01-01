/** The device can preview a page until the server answers or refuses. A server that can't be reached leaves it free to. */
export function deviceFirst({ device, server, show, drop, refused, signal }) {
  let settled = false;

  async function readServer() {
    try {
      const page = await server();
      settled = true;
      return page;
    } catch (error) {
      try {
        if (refused(error)) {
          settled = true;
          Promise.resolve(drop()).catch(() => {});
        }
      } catch {
        // A failing callback must leave the caller's server error intact.
      }
      throw error;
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
