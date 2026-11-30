import { describe, expect, it } from "vitest";
import worker from "./index";

const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const ASSETS = { fetch: async () => new Response("app") } as unknown as Fetcher;

describe("the Lab's old addresses", () => {
  it("sends /lab and /admin/lab on Context's hosts to tex.lc/lab", async () => {
    for (const address of ["https://context.lc/lab", "https://staging.context.lc/admin/lab", "https://context.lc/lab/cases"]) {
      const response = await worker.fetch(new Request(address), { ASSETS }, CTX);
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe("https://tex.lc/lab");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
  });

  it("leaves addresses that only start like it to the app", async () => {
    for (const path of ["/labs", "/laboratory", "/admin/labx"]) {
      const response = await worker.fetch(new Request(`https://context.lc${path}`), { ASSETS }, CTX);
      expect(response.headers.get("Location")).not.toBe("https://tex.lc/lab");
    }
  });
});
