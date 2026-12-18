import { describe, expect, it } from "@jest/globals";
import { CHUNK_RELOAD_WINDOW_MS, loadChunk, shouldReloadForChunk, type ChunkEnv } from "../features/app/lazyChunk";

function fakeEnv(start: number, mark: string | null = null) {
  const state = { now: start, mark, reloads: 0 };
  const env: ChunkEnv = {
    now: () => state.now,
    read: () => state.mark,
    write: (value) => {
      state.mark = value;
    },
    reload: () => {
      state.reloads += 1;
    },
  };
  return { env, state };
}

const lost = () => Promise.reject(new Error("Loading chunk 7 failed"));
const settled = async (promise: Promise<unknown>) => {
  let done = false;
  promise.then(
    () => (done = true),
    () => (done = true),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  return done;
};

describe("loadChunk", () => {
  it("passes a loaded chunk straight through and never reloads", async () => {
    const { env, state } = fakeEnv(1_000);
    await expect(loadChunk(() => Promise.resolve("editor"), env)).resolves.toBe("editor");
    expect(state.reloads).toBe(0);
    expect(state.mark).toBeNull();
  });

  it("reloads the page once, silently, on the first lost chunk", async () => {
    const { env, state } = fakeEnv(1_000);
    const pending = loadChunk(lost, env);
    expect(await settled(pending)).toBe(false);
    expect(state.reloads).toBe(1);
    expect(state.mark).toBe("1000");
  });

  it("throws to the error state on a second failure inside the window, without reloading again", async () => {
    const { env, state } = fakeEnv(1_000 + CHUNK_RELOAD_WINDOW_MS - 1, "1000");
    await expect(loadChunk(lost, env)).rejects.toThrow("Loading chunk 7 failed");
    expect(state.reloads).toBe(0);
  });

  it("reloads again once the window has passed (a later deploy)", async () => {
    const { env, state } = fakeEnv(1_000 + CHUNK_RELOAD_WINDOW_MS + 1, "1000");
    expect(await settled(loadChunk(lost, env))).toBe(false);
    expect(state.reloads).toBe(1);
  });

  it("throws, never reloads, where there is no browser to reload (native)", async () => {
    await expect(loadChunk(lost, null)).rejects.toThrow("Loading chunk 7 failed");
  });

  it("throws rather than loop when the mark cannot be written", async () => {
    const { env, state } = fakeEnv(1_000);
    env.write = () => {
      throw new Error("quota");
    };
    await expect(loadChunk(lost, env)).rejects.toThrow("Loading chunk 7 failed");
    expect(state.reloads).toBe(0);
  });
});

describe("shouldReloadForChunk", () => {
  it("reloads with no mark, a garbled mark, or a clock that went backwards", () => {
    expect(shouldReloadForChunk(null, 5)).toBe(true);
    expect(shouldReloadForChunk("x", 5)).toBe(true);
    expect(shouldReloadForChunk("10", 5)).toBe(true);
  });
  it("does not reload inside the window", () => {
    expect(shouldReloadForChunk("10", 10 + CHUNK_RELOAD_WINDOW_MS)).toBe(false);
  });
});
