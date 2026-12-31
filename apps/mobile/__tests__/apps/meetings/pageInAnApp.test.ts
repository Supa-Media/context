/**
 * @jest-environment jsdom
 */

/**
 * A meeting's page while it records in an app, where the notes and the words have a scroller each. Dev2's iPhone, Dec 31:
 * the words had scrolled their own heading away, so there were lines with nothing saying what they were (SUPA-543).
 *
 * SABOTAGE, each applied, run and reverted: the heading inside the scroller, and going to the last line whatever is being
 * read, each fail their own.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

/** The words' own scroller, as the page left it: what it was told, and where it was sent. */
const mockBox: { props: Record<string, (event?: unknown) => void>; ends: number } = { props: {}, ends: 0 };
jest.mock("react-native", () => {
  const native = jest.requireActual<typeof import("react-native")>("react-native");
  const { createElement, useImperativeHandle } = jest.requireActual<typeof import("react")>("react");
  native.Platform.OS = "ios" as never;
  const ScrollView = ({ ref, children, testID, ...props }: { ref?: never; children?: never; testID?: string }) => {
    useImperativeHandle(ref, () => ({ scrollToEnd: () => void mockBox.ends++ }));
    if (testID === "meeting-transcript-scroll") mockBox.props = props as never;
    return createElement(native.View, { testID }, children);
  };
  return { ...native, ScrollView };
});

import { createElement as h } from "react";
import { MeetingPage } from "@context/meetings/screens";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { hearSound, hearWords } from "../../../features/meetings/screensHost";
import { close, draw } from "./draw";
import { device, ID, NOW, record } from "./madeUp";

const nothing = () => {};
const open = () => draw({ screen: "", widths: [], draw: page, states: [] }, { name: "", device: device([record({ state: "recording" })]), press: ["meeting-transcript-toggle"], says: [] }, "phone");
const page = () =>
  h(MeetingPage, {
    app: meetingsApp, id: ID, wide: false, leading: null, typing: false, onDoneTyping: nothing, hear: hearSound, hearWords, browser: null, onMacApp: nothing,
    onNote: nothing, onGone: nothing, onRecordAgain: nothing, onCopy: async () => true,
  });
const at = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

beforeEach(() => {
  mockBox.ends = 0;
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

test("the words scroll under their heading, which stays", async () => {
  await open();
  const scroller = at("meeting-transcript-scroll");
  expect(scroller.textContent).toContain("Line 1 of what was said.");
  expect(scroller.contains(at("meeting-transcript-toggle"))).toBe(false);
  expect(at("meeting-transcript-toggle").textContent).toContain("Transcript");
});

test("the words follow what is said, and stay put for somebody who went back to read", async () => {
  await open();
  const { onScroll, onContentSizeChange } = mockBox.props;
  const scrolledTo = (y: number) => onScroll!({ nativeEvent: { contentOffset: { y }, contentSize: { height: 1000 }, layoutMeasurement: { height: 300 } } });
  onContentSizeChange!();
  expect(mockBox.ends).toBe(1);
  scrolledTo(100);
  onContentSizeChange!();
  expect(mockBox.ends).toBe(1);
  scrolledTo(690);
  onContentSizeChange!();
  expect(mockBox.ends).toBe(2);
});
