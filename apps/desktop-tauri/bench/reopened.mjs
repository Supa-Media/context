/** Of 255. The console's light ground is 253 and its dark one 16. */
const DARK = 80;
const LIGHT = 200;
/** How long after the window is listed its first light picture may take, in ms. */
const SOON = 150;
/** The window can be in a picture a moment before the system lists it, in ms. */
const EARLY = 100;

/**
 * Whether a window that came back at `shown` was ever dark, from pictures of the
 * middle of the screen, `[ms, 0 to 255]`, on a black desktop.
 */
export function judge(shown, middles) {
  if (!(shown > 0)) return { took: null, problems: ["the window never came back"] };
  const after = middles.filter(([at]) => at >= shown - EARLY);
  const light = after.find(([, middle]) => middle >= LIGHT);
  const took = light ? Math.max(0, Math.round(light[0] - shown)) : null;
  if (!after.length) return { took, problems: ["no picture after the window came back"] };
  const last = after.at(-1)[1];
  if (last < LIGHT) return { took, problems: [`the page did not end light (${last} of 255), so there is nothing to compare with`] };
  const problems = [];
  // What was there before the first light picture is counted by the time below.
  const dark = after.filter(([at, middle]) => middle < DARK && at >= shown);
  if (dark.length) problems.push(`${dark.length} dark pictures, the last ${Math.round(dark.at(-1)[0] - shown)} ms after the window came back`);
  // A picture is sent only when the screen changes, and a black window on a
  // black desktop changes little, so the time counts too.
  if (took > SOON) problems.push(`the window was not light until ${took} ms after it came back`);
  return { took, problems };
}
