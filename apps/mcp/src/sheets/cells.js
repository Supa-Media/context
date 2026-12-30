/** Read a parsed sheet's cell by its column name, whatever the name's letter case. */

/** The column `name` names in `names`, or undefined. */
export const columnNamed = (names, name) => names.find((each) => each.trim().toLowerCase() === name);

/** The trimmed text of `row`'s `name` cell, or an empty string where there is none. */
export const cellText = (row, name) => String(row?.[columnNamed(Object.keys(row ?? {}), name)] ?? "").trim();
