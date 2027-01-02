/** @jest-environment jsdom */
/**
 * The console built without the Organization app (`features/console/appDoors/noOrganization.tsx`): nothing of it opens, no
 * button is drawn and nobody can hold or give a seat. The whole build, with the package really gone, is
 * `.github/workflows/without-app.yml`.
 */
import { afterEach, expect, jest, test } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, type ComponentType, type PropsWithChildren } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const features = join(__dirname, "../features/console");
const doors = join(features, "appDoors/organization");
type Plain = Record<string, unknown>;
const plain = () => jest.requireActual<Plain>(join(features, "appDoors/noOrganization"));
const call = (name: string, ...given: unknown[]) => (plain()[name] as (...given: unknown[]) => unknown)(...given);

afterEach(() => document.body.replaceChildren());

/** What `hook` answers on a page. */
async function asked<T>(hook: () => T): Promise<T> {
  let answer: { it: T } | null = null;
  const Page = () => ((answer = { it: hook() }), null);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(Page)));
  act(() => root.unmount());
  return answer!.it;
}

test("every value a door names has a plain version, and it imports nothing of the app", () => {
  const named = readdirSync(doors).flatMap((file) =>
    [...readFileSync(join(doors, file), "utf8").matchAll(/^export \{([^}]*)\}/gm)].flatMap(([, names]) => names!.split(",").map((name) => name.trim().split(" as ").at(-1)!).filter((name) => name !== "" && !name.startsWith("type "))),
  );
  expect(named).toEqual(expect.arrayContaining(["OrgViews", "OrgApp", "useOrgAppSlot", "organizationVisible", "useSeatIO", "useConsoleOrgRoute"]));
  expect(named.filter((name) => plain()[name] === undefined)).toEqual([]);
  expect(readFileSync(join(features, "appDoors/noOrganization.tsx"), "utf8")).not.toMatch(/packages\/organization|@context\/organization|appDoors\/organization|\.\/organization\//);
});

test("no address opens it, and the settings show no Organization page to anybody", async () => {
  expect(call("orgFromQuery", "1")).toBe(false);
  for (const role of ["owner", "editor", "member"]) expect(call("organizationVisible", { kind: "shared", role }, false)).toBe(false);
  expect(await asked(() => call("useOrgAt", "/org/somewhere"))).toBeNull();
  expect(await asked(() => call("useOrgRoute"))).toBeUndefined();
  expect(await asked(() => call("useOrgAppSlot", false, { onSelect: () => {} }))).toBeNull();
  const push = jest.fn();
  const router = { push, replace: push, navigate: push, back: push, setParams: push };
  expect(await asked(() => call("useConsoleOrgRoute", router, true, { available: true, workspaceId: "w1", selectedPath: null, slug: "somewhere" }))).toBeUndefined();
  expect(push).not.toHaveBeenCalled();
});

test("nobody can read or give a seat", async () => {
  expect(await asked(() => call("useSeatIO", "w1"))).toBeUndefined();
  expect(() => call("forgetOrgDrafts")).not.toThrow();
  expect(() => call("forgetOrgDrafts", "w1")).not.toThrow();
});

test("the pages around it are drawn, and its own pieces draw nothing", async () => {
  const at = async (name: string, props: object, child?: string) => {
    const box = document.body.appendChild(document.createElement("div"));
    const root = createRoot(box);
    await act(async () => root.render(createElement(plain()[name] as ComponentType<PropsWithChildren<object>>, props, child)));
    const said = box.innerHTML;
    act(() => root.unmount());
    return said;
  };
  expect(await at("OrgRouteProvider", { value: undefined }, "the page")).toBe("the page");
  for (const name of ["OrgViews", "OrgApp", "OrganizationSettings", "DelegateBar", "PanelOwnerRows", "PanelRules", "SeatDialog", "HolderFace"]) expect([name, await at(name, {})]).toEqual([name, ""]);
});
