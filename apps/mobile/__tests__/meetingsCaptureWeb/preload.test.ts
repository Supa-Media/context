/** @jest-environment jsdom */
import { expect, jest, test } from "@jest/globals";
import { PCM_PROCESSOR, preloadSpeechAssets, scheduleSpeechPreload } from "../../features/meetings/capture/audioWeb/preload";

test("preload defers on constrained connections and downloads only missing assets in idle time", async () => {
  const connection = { saveData: true, effectiveType: "4g" };
  Object.assign(navigator, { serviceWorker: { controller: {} }, connection });
  const download = jest.fn(async (_url: string, _options: RequestInit) => ({
    ok: true, headers: { get: () => null },
  }));
  const idle = jest.fn<(run: () => Promise<void>) => void>();
  Object.assign(window, {
    fetch: download, requestIdleCallback: idle,
    caches: { match: async (url: string) => url === PCM_PROCESSOR },
  });
  await preloadSpeechAssets();
  connection.saveData = false;
  connection.effectiveType = "2g";
  await preloadSpeechAssets();
  connection.effectiveType = "4g";
  scheduleSpeechPreload();
  scheduleSpeechPreload();
  expect(idle).toHaveBeenCalledTimes(1);
  expect(download).not.toHaveBeenCalled();
  const [run] = idle.mock.calls[0]!;
  await run();
  expect(new Set(download.mock.calls.map(([url]) => url)).size).toBe(13);
  for (const [url, options] of download.mock.calls) {
    expect(url).toMatch(/^\/assets\/speech-v1\//);
    expect(options).toEqual({ priority: "low" });
  }
});
