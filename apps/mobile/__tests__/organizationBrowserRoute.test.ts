import { expect, jest, test } from "@jest/globals";
import { organizationFromQuery, organizationRouteFor } from "../features/console/files/organizationRoute";
import type { ConsoleContext } from "../features/console/types";

const context: ConsoleContext = {
  id: "team-id", slug: "team", displayName: "Team", kind: "shared", role: "member", status: "ok",
};
const route = { kind: "context", view: "browse", slug: "team" } as const;
const data = { contexts: [context], selectedContextId: context.id, demo: false };

test("the root entry opens its own route without using or changing a stored folder path", () => {
  const router = { push: jest.fn(), setParams: jest.fn() };
  const closed = organizationRouteFor(router, route, data, organizationFromQuery(undefined));
  expect(closed?.open).toBe(false);
  closed?.openFolder();
  expect(router.push).toHaveBeenCalledWith("/console/@team?organization=1");

  const opened = organizationRouteFor(router, route, data, organizationFromQuery("1"));
  expect(opened?.open).toBe(true);
  opened?.closeFolder();
  expect(router.setParams).toHaveBeenCalledWith({ organization: undefined });
});

test("direct URL cannot open Organization for a different, demo, personal or visitor workspace", () => {
  const router = { push: jest.fn(), setParams: jest.fn() };
  expect(organizationRouteFor(router, { ...route, slug: "different" }, data, true)).toBeUndefined();
  expect(organizationRouteFor(router, route, { ...data, demo: true }, true)).toBeUndefined();
  expect(organizationRouteFor(router, route, { ...data, contexts: [{ ...context, kind: "personal" }] }, true)).toBeUndefined();
  expect(organizationRouteFor(router, route, { ...data, contexts: [{ ...context, role: "visitor" }] }, true)).toBeUndefined();
  expect(organizationFromQuery("Organization")).toBe(false);
});
