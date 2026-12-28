/**
 * The names one column of an index holds, each once, for a list that is one bot's: whose a name is only the code can say
 * (a card's mail name, a seat's holder), so the names are judged first and only the rows under the bot's own are read
 * (SUPA-476). It steps from one name to the next, so it costs a few rows a name however many rows each has.
 *
 * `table`, `column`, `index` and `where` are the caller's own words, never a value from outside. `index` starts with
 * `column`, and `where` is its condition.
 */
export function namesOnce(sql, { table, column, index, where }) {
  const next = (after) => `(SELECT ${column} FROM ${table} INDEXED BY ${index} WHERE ${where} AND ${column} ${after} ORDER BY ${column} LIMIT 1)`;
  const found = sql.exec(
    `SELECT name FROM (WITH RECURSIVE names(name) AS (SELECT ${next("IS NOT NULL")} UNION ALL SELECT ${next("> names.name")} FROM names WHERE names.name IS NOT NULL) SELECT name FROM names) WHERE name IS NOT NULL`,
  );
  return found.toArray().map((row) => row.name);
}
