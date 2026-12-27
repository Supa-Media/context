/** An `area:` line as compared: no `@`, no slashes at either end, any case (the app's `areaKey`). */
export const areaKey = (value) => String(value ?? "").trim().replace(/^@+/, "").replace(/^\/+|\/+$/g, "").toLowerCase();
