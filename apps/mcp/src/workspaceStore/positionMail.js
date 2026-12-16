// The index owns no message text. The note remains the source for the thread
// and its ACL. Never move a position thread into an occupant's personal queue.
import folders from "../../../../packages/shared/src/botFolders.cjs";
const { cardOwner } = folders;
const all = (cursor) => cursor.toArray();
export function preparePositions(sql) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS ws_position_mail (position TEXT NOT NULL,note_id TEXT NOT NULL,thread TEXT NOT NULL,principal TEXT,sender TEXT NOT NULL,at INTEGER NOT NULL,pending INTEGER NOT NULL,PRIMARY KEY(position,note_id,thread))",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS ws_position_pending ON ws_position_mail(pending,position)",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS ws_position_note ON ws_position_mail(note_id,thread)",
  );
}
function chart(sql) {
  const row = all(
    sql.exec("SELECT version,record FROM ws_decisions WHERE id='chart'"),
  )[0];
  return {
    version: row?.version,
    seats: JSON.parse(row?.record ?? "{}").mailSeats ?? [],
  };
}
// A seat answers to its permanent ID and to the slug it had before numbering.
const seatOf = (seats, id) => seats.find((s) => s.id === id) ?? seats.find((s) => s.aliases?.includes(id));
const namesOf = (seat) => [seat.id, ...(seat.aliases ?? [])];
function owner(bots, seat) {
  if (seat?.kind !== "bot" || !seat.actor) return null;
  const card = bots?.cardOfMail(seat.actor);
  return (card && cardOwner(card)) || null;
}
function visible(row, seat, bots) {
  return seat && (!row.principal || owner(bots, seat) === row.principal);
}

// Only explicit addresses create an entry. Subsequent replies stay in that
// thread. Repeated saves cannot reopen a later answer.
export function indexPositionLine(sql, bots, noteId, line) {
  const position = line.to?.startsWith("role:") ? line.to.slice(5) : null;
  if (!position && !line.replyTo) return null;
  const entries = all(
    sql.exec(
      "SELECT * FROM ws_position_mail WHERE note_id=? AND thread=?",
      noteId,
      line.thread,
    ),
  );
  if (!position && !entries.length) return null;
  const { seats } = chart(sql);
  const at = Date.parse(line.at);
  const silent = ["close", "ack", "topic"].includes(line.mailKind);
  const addressed = position && seatOf(seats, position);
  for (const row of entries) {
    const seat = seatOf(seats, row.position);
    if (row.at >= at || !visible(row, seat, bots)) continue;
    if (
      line.mailKind === "close" ||
      (!silent && seat.kind === "bot" && seat.actor === line.from)
    ) {
      sql.exec(
        "UPDATE ws_position_mail SET pending=0,at=? WHERE position=? AND note_id=? AND thread=?",
        at,
        row.position,
        noteId,
        line.thread,
      );
    }
  }
  if (!addressed || silent) return null;
  const principal = owner(bots, addressed);
  if (addressed.kind === "bot" && addressed.actor && !principal) return null;
  const existing = entries.find((r) => namesOf(addressed).includes(r.position));
  if (existing && (existing.at >= at || !visible(existing, addressed, bots)))
    return null;
  sql.exec(
    "INSERT INTO ws_position_mail(position,note_id,thread,principal,sender,at,pending) VALUES (?,?,?,?,?,?,1) ON CONFLICT(position,note_id,thread) DO UPDATE SET sender=excluded.sender,at=excluded.at,pending=1,principal=COALESCE(ws_position_mail.principal,excluded.principal)",
    existing?.position ?? addressed.id,
    noteId,
    line.thread,
    principal,
    line.from,
    at,
  );
  return addressed.kind === "bot" ? addressed.actor : null;
}

export function positionAsks(sql, bots, sees, name) {
  if (
    !bots ||
    !all(sql.exec("SELECT 1 FROM ws_position_mail WHERE pending=1 LIMIT 1"))
      .length
  )
    return [];
  const out = [];
  for (const seat of chart(sql).seats) {
    if (
      seat.kind !== "bot" ||
      !seat.actor ||
      (name && seat.actor !== name) ||
      !seat.path ||
      !sees(seat.path)
    )
      continue;
    const principal = owner(bots, seat);
    if (!principal) continue;
    for (const row of namesOf(seat).flatMap((id) =>
      all(sql.exec("SELECT * FROM ws_position_mail WHERE pending=1 AND position=?", id)),
    )) {
      if (row.principal && row.principal !== principal) continue;
      out.push({
        ...row,
        assigned: Math.max(row.at, seat.since ?? 0),
        bot: seat.actor,
        kind: "mail",
        addressed: "one",
        ask: 1,
        thread_key: row.thread,
        note_key: row.note_id,
      });
    }
  }
  return out;
}

export function positionHistory(
  store,
  { position, chartVersion, offset = 0 },
  sees,
) {
  const { sql, rows } = store;
  preparePositions(sql);
  const current = chart(sql);
  const seat = seatOf(current.seats, position);
  if (
    !seat?.actor ||
    !seat.path ||
    !sees(seat.path) ||
    current.version !== chartVersion ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    return { served: false };
  const threads = [];
  const order = (a, b) => b.at - a.at || a.note_id.localeCompare(b.note_id) || a.thread.localeCompare(b.thread);
  const mailRows = namesOf(seat)
    .flatMap((id) => all(sql.exec("SELECT * FROM ws_position_mail WHERE position=?", id)))
    .sort(order);
  for (const row of mailRows) {
    if (!visible(row, seat, store.areaRoutines?.bots)) continue;
    const path = rows.byNoteId(row.note_id)?.path;
    if (!path || !sees(path)) continue;
    if (offset-- > 0) continue;
    if (threads.length === 50) return { served: true, threads, more: true };
    threads.push({
      path,
      thread: row.thread,
      from: row.sender,
      at: row.at,
      open: !!row.pending,
    });
  }
  return { served: true, threads, more: false };
}
