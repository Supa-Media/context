/**
 * @jest-environment jsdom
 *
 * IN A SPLIT WEB BUILD THE API DIRECTORY COMES WHEN A VAULT FORM OPENS, NOT WITH THE FIRST SCREEN.
 *
 *  1. Until it is here the hand-picked APIs are suggested alone.
 *  2. An open form fetches it and draws itself again with the rest.
 *
 * SABOTAGE: start `directory` full, or drop `known = null`, or drop `arrived()`, and one of these fails.
 */
import { afterAll, expect, jest, test } from "@jest/globals";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
process.env.EXPO_PUBLIC_CODE_SPLIT = "1";
afterAll(() => {
  delete process.env.EXPO_PUBLIC_CODE_SPLIT;
});

const hosts = (one: { suggestApiHosts: (typed: string) => { host: string }[] }, typed: string) =>
  one.suggestApiHosts(typed).map((api) => api.host);

test("an open form gets the hand-picked APIs first, then the whole directory", async () => {
  jest.resetModules();
  const { act, createElement } = require("react") as typeof import("react");
  const { createRoot } = require("react-dom/client") as typeof import("react-dom/client");
  const suggest = require("../features/vault/apiHostSuggest") as typeof import("../features/vault/apiHostSuggest");
  const { useApiDirectory } = require("../features/vault/useApiDirectory") as typeof import("../features/vault/useApiDirectory");

  const drawn: string[][] = [];
  function Form() {
    useApiDirectory(() => suggest.loadApiDirectory(async () => require("../features/vault/apiHosts.generated")));
    drawn.push(hosts(suggest, "acmedns"));
    return null;
  }
  expect(hosts(suggest, "stripe")[0]).toBe("api.stripe.com");
  expect(suggest.apiDirectoryHere()).toBe(false);

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Form)));
  expect(drawn[0]).toEqual([]);
  expect(drawn[drawn.length - 1]).toEqual(["acmedns.googleapis.com"]);
  expect(suggest.knownApiCount()).toBeGreaterThanOrEqual(1000);
  act(() => root.unmount());
});
