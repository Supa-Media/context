/**
 * How long each part of one request took, for a page that must feel instant (Agent Mail, SUPA-292): the time since
 * the last lap, under a fixed name. `timed` puts them on the answer as `Server-Timing`, where the browser's network
 * panel and the page's timing check read them. Names and milliseconds only: never an id, a path or a count, and not
 * exposed to scripts of another origin (no `Access-Control-Expose-Headers`, no `Timing-Allow-Origin`).
 */
export function startLaps(clock = Date.now) {
  let last = clock();
  const parts = {};
  let surface = null;
  return {
    /** Which part of the page asked: one of a route's own fixed names, never anything a caller sent. */
    of(name) {
      surface = name;
    },
    surface: () => surface,
    lap(name) {
      const now = clock();
      parts[name] = (parts[name] ?? 0) + now - last;
      last = now;
    },
    parts: () => ({ ...parts }),
  };
}

/** `response` with its laps on it. */
export function timed(response, laps) {
  const header = Object.entries(laps.parts()).map(([name, ms]) => `${name};dur=${ms}`).join(", ");
  if (header === "") return response;
  const out = new Response(response.body, response);
  out.headers.set("Server-Timing", header);
  return out;
}
