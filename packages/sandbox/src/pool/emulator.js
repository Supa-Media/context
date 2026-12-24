/**
 * Keep the externally advertised OAuth origin bound to the service binding.
 * A caller controls the path and query, which are copied as URL components.
 */
export function emulatorRequest(props, request) {
  const { tenant, origin } = props ?? {};
  if (typeof tenant !== "string" || !/^pr[1-9][0-9]{0,6}$/.test(tenant) ||
      typeof origin !== "string" || !(request instanceof Request) ||
      request.headers.has("x-preview-purge")) return null;

  const allowedOrigin = new RegExp(
    `^https://context-emulators-${tenant}\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.workers\\.dev$`,
  );
  if (!allowedOrigin.test(origin)) return null;

  const incoming = new URL(request.url);
  const target = new URL(origin);
  if (target.origin !== origin) return null;
  target.pathname = incoming.pathname;
  target.search = incoming.search;
  const forwarded = new Request(target, request);
  for (const header of ["host", "forwarded", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port"]) {
    forwarded.headers.delete(header);
  }
  return forwarded;
}
