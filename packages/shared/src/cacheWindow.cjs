// Settled computer requests and measured box replies use the same rolling stop rule.
// Five calls to warm up, then ten input-bearing answers in settlement order.
function cacheFloor(setting) {
  if (typeof setting !== "number" && !(typeof setting === "string" && /^[0-9]{1,3}$/.test(setting))) return null;
  const floor = Number(setting);
  if (!Number.isInteger(floor) || floor < 1 || floor > 100) return null;
  return floor;
}

function nextWindow(previous, tokens, setting) {
  const floor = cacheFloor(setting);
  if (!floor) return null;
  const fresh = tokens.fresh + tokens.cacheWrite;
  const total = fresh + tokens.cacheRead;
  if (!total) return null;
  const calls = (previous?.calls ?? 0) + 1;
  const recent = [...(previous?.recent ?? []).slice(-9), [tokens.cacheRead, total]];
  const cacheWindow = { calls, recent };
  if (calls < 15) return { cacheWindow };
  let read = 0, input = 0, misses = 0;
  for (const [cached, size] of recent) {
    read += cached;
    input += size;
    if (cached * 100 < floor * size) misses++;
  }
  if (input - read < 250000 || misses < 5 || read * 100 >= floor * input) return { cacheWindow };
  return { cacheWindow, cacheStop: { calls, percent: Math.floor(read * 100 / input) } };
}

module.exports = { cacheFloor, nextWindow };
