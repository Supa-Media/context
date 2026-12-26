// Durable local record for later backup replay. Call append in the same
// transaction as the mutation it records.
export function backupJournal(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS ws_backup_journal (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    mutation_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    UNIQUE (workspace_id, mutation_id)
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS ws_backup_cursor (
    workspace_id TEXT PRIMARY KEY,
    sequence INTEGER NOT NULL
  )`);
  // Fencing generation per workspace. Every replay drain takes the next value
  // before its first bucket call, so an older drain that outlives a restart
  // can no longer advance the cursor or write unchecked.
  sql.exec(`CREATE TABLE IF NOT EXISTS ws_backup_lease (
    workspace_id TEXT PRIMARY KEY,
    generation INTEGER NOT NULL
  )`);

  function pending(workspaceId) {
    return sql.exec(`SELECT sequence, mutation_id, payload FROM ws_backup_journal
      WHERE workspace_id = ? AND sequence > COALESCE(
        (SELECT sequence FROM ws_backup_cursor WHERE workspace_id = ?), 0)
      ORDER BY sequence`, workspaceId, workspaceId).toArray().map(row => ({
      sequence: row.sequence, mutationId: row.mutation_id, payload: JSON.parse(row.payload),
    }));
  }

  function currentGeneration(workspaceId) {
    const row = sql.exec('SELECT generation FROM ws_backup_lease WHERE workspace_id = ?', workspaceId).toArray()[0];
    return row ? row.generation : 0;
  }

  return {
    append(workspaceId, mutationId, payload) {
      if (!workspaceId || !mutationId) throw new Error('workspace and mutation IDs are required');
      const encoded = JSON.stringify(payload);
      if (encoded === undefined) throw new Error('payload must be JSON serializable');
      const existing = sql.exec(`SELECT sequence, payload FROM ws_backup_journal
        WHERE workspace_id = ? AND mutation_id = ?`, workspaceId, mutationId).toArray()[0];
      if (existing) {
        if (existing.payload !== encoded) throw new Error('mutation ID conflict');
        return existing.sequence;
      }
      sql.exec('INSERT INTO ws_backup_journal (workspace_id, mutation_id, payload) VALUES (?, ?, ?)', workspaceId, mutationId, encoded);
      return sql.exec('SELECT sequence FROM ws_backup_journal WHERE workspace_id = ? AND mutation_id = ?', workspaceId, mutationId).toArray()[0].sequence;
    },
    pending,
    /** Takes the next fencing generation above `floor` (the bucket record's) for `workspaceId`. */
    acquire(workspaceId, floor = 0) {
      if (!workspaceId) throw new Error('workspace ID is required');
      if (!Number.isSafeInteger(floor) || floor < 0) throw new Error('floor must be a non-negative integer');
      const row = sql.exec('SELECT generation FROM ws_backup_lease WHERE workspace_id = ?', workspaceId).toArray()[0];
      // `floor` is the generation the bucket's fence record already holds, so a journal
      // whose own lease was lost still takes a generation above every writer's.
      const generation = Math.max(row ? row.generation : 0, floor) + 1;
      sql.exec(`INSERT INTO ws_backup_lease (workspace_id, generation) VALUES (?, ?)
        ON CONFLICT (workspace_id) DO UPDATE SET generation = excluded.generation`, workspaceId, generation);
      return generation;
    },
    /** The generation a drain must still hold to write; anything else is fenced. */
    current: currentGeneration,
    advance(workspaceId, sequence, generation) {
      if (generation !== undefined && generation !== currentGeneration(workspaceId)) throw new Error('fenced: stale replay generation');
      const next = pending(workspaceId)[0];
      if (!next || next.sequence !== sequence) throw new Error('cursor must advance to the next entry');
      sql.exec(`INSERT INTO ws_backup_cursor (workspace_id, sequence) VALUES (?, ?)
        ON CONFLICT (workspace_id) DO UPDATE SET sequence = excluded.sequence`, workspaceId, sequence);
    },
  };
}
