/** Offline summary for the SUPA-228 routing rehearsal. Timestamps are epoch ms. */
export function routingMetrics(rows, now) {
  if (!Array.isArray(rows) || !Number.isFinite(now)) throw new TypeError("Expected rows and an observation time");
  let oldestUnresumedMs = null;
  const asks = new Map();
  let overdueUnresolvedCount = 0;
  let clearedNeverResumedCount = 0;
  let oldestWaitAgeMs = null;
  const elapsed = [];
  let missingDataCount = 0;
  const validTime = (value) => Number.isFinite(value);

  for (const row of rows) {
    const actor = typeof row?.actor === "string" && row.actor.trim() ? row.actor : null;
    const askedAt = validTime(row?.askedAt) ? row.askedAt : null;
    if (actor !== null && askedAt !== null) {
      const key = JSON.stringify([actor, askedAt]);
      asks.set(key, (asks.get(key) ?? 0) + 1);
    } else missingDataCount++;
    if (row?.clearedAt == null && row?.dueAt != null && validTime(row.dueAt) && row.dueAt < now) {
      overdueUnresolvedCount++;
      if (askedAt === null) continue;
      const age = Math.max(0, now - askedAt);
      oldestWaitAgeMs = oldestWaitAgeMs === null ? age : Math.max(oldestWaitAgeMs, age);
    }
    if (
      validTime(row?.clearedAt) &&
      row.clearedAt <= now &&
      !(validTime(row.resumedAt) && row.resumedAt >= row.clearedAt && row.resumedAt <= now)
    ) {
      clearedNeverResumedCount++;
      oldestUnresumedMs = Math.max(oldestUnresumedMs ?? 0, now - row.clearedAt);
    }
    if (
      validTime(row?.clearedAt) &&
      validTime(row?.resumedAt) &&
      row.resumedAt >= row.clearedAt &&
      row.resumedAt <= now
    )
      elapsed.push(row.resumedAt - row.clearedAt);
  }
  elapsed.sort((a, b) => a - b);
  const middle = elapsed.length >> 1;
  const medianElapsedMs =
    elapsed.length === 0 ? null : elapsed.length % 2 ? elapsed[middle] : (elapsed[middle - 1] + elapsed[middle]) / 2;
  return {
    rowCount: rows.length,
    oldestUnresumedMs,
    asks: [...asks].map(([key, count]) => {
      const [actor, askedAt] = JSON.parse(key);
      return { actor, askedAt, count };
    }),
    missingDataCount,
    overdueUnresolvedCount,
    medianClearanceToResumeMs: medianElapsedMs,
    clearedNeverResumedCount,
    oldestWaitAgeMs,
  };
}
