/**
 * @jest-environment jsdom
 */

/** A tab whose session another tab ended drops its opened pages, once, and a visitor's page load drops nothing. */

import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mockForget = jest.fn(async () => {});
jest.mock("../features/offline/forget", () => ({ forgetOpenedPages: () => mockForget() }));

import { useForgetPagesSignedOut } from "../features/offline/useForgetPagesSignedOut";

test("only going from signed in to signed out drops them", async () => {
  const Probe = (auth: { isLoading: boolean; isAuthenticated: boolean }) => (useForgetPagesSignedOut(auth), null);
  const root = createRoot(document.createElement("div"));
  const at = (isLoading: boolean, isAuthenticated: boolean) => act(async () => root.render(createElement(Probe, { isLoading, isAuthenticated })));
  await at(true, false);
  await at(false, false);
  expect(mockForget).not.toHaveBeenCalled();
  await at(false, true);
  await at(true, false);
  expect(mockForget).not.toHaveBeenCalled();
  await at(false, false);
  expect(mockForget).toHaveBeenCalledTimes(1);
  await at(true, false);
  await at(false, false);
  expect(mockForget).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});
