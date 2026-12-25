/**
 * Whether this object's database has a table named `name` (SUPA-399).
 *
 * `sqlite_master` has no index, so asking it by name reads the whole schema, about 1,400 rows in a busy workspace object, and
 * some calls asked dozens of times: 0.3 billion rows a day (2026-12-24). `pragma_table_info` finds the table in the
 * schema SQLite already holds in memory, and Cloudflare counts no rows for it.
 *
 * Nothing is remembered here, so a table made, dropped, or made in a transaction that rolled back is answered as it is
 * now. `test/hasTable.test.mjs` keeps the by-name lookup from coming back.
 *
 * @param {{exec: (query: string, ...binds: unknown[]) => {toArray(): object[]}}} sql
 * @param {string} name
 */
export function hasTable(sql, name) {
  const cursor = sql.exec("SELECT 1 AS hit FROM pragma_table_info(?) LIMIT 1", name);
  return typeof cursor?.toArray === "function" && cursor.toArray().length > 0;
}
