/** What Context keeps of a lifecycle sheet's last save (`src/workspaceStore/lastAsked.js`, `lastRead.js`), as Projects wrote it. */

/** Each open step's ask, `{note_id, step, bot, since, state, roles, due, step_name}`, by sheet, step and bot. */
export const askedNow = (sql) =>
  sql.exec("SELECT note_id, thread, bot, since, said FROM ws_last_asked WHERE thread LIKE 'lifecycle:%' ORDER BY note_id, thread, bot").toArray().map(({ thread, said, ...row }) => {
    const [state, roles, due, name] = JSON.parse(said);
    return { ...row, step: thread.slice("lifecycle:".length), state, roles, due, step_name: name };
  });
