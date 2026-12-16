import { applyD1Migrations, createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import worker from "../src/index";
import { assistantEventResponse, assistantStreamCompletion } from "../src/ai/assistantStream";
import { observeD1Invocation } from "../src/observability/d1Metrics";

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});
afterEach(() => vi.restoreAllMocks());

function captureCost() {
  const spy = vi.spyOn(console, "log").mockImplementation(() => {});
  return () => spy.mock.calls.map(([entry]) => typeof entry === "string" && entry.startsWith('{"event":"d1_request_cost"')
    ? JSON.parse(entry) : null).filter(Boolean);
}

it("logs pre-cache policy and background writes when a static public response is cached", async () => {
  const cost = captureCost();
  const url = "https://d1-meter.test/llms.txt?private_key=test-value";
  const firstCtx = createExecutionContext();
  await (await worker.fetch(new Request(url), env, firstCtx)).text();
  await waitOnExecutionContext(firstCtx);
  expect(cost()).toEqual([]);

  // Search crawlers are allowed on sitemap pages, but not llms.txt.
  const sitemap = "https://d1-meter.test/sitemap.xml?private_key=test-value";
  const warmCtx = createExecutionContext();
  await (await worker.fetch(new Request(sitemap), env, warmCtx)).text();
  await waitOnExecutionContext(warmCtx);

  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(sitemap, {
    headers: { "User-Agent": "Googlebot/2.1", "CF-Connecting-IP": "192.0.2.23" },
  }), env, ctx);
  expect(response.status).toBe(200);
  expect(response.headers.get("X-Prism-Cache")).toBe("HIT");
  expect(response.headers.get("X-D1-Accounting-Scope")).toBe("before-response");
  await response.text();
  await waitOnExecutionContext(ctx);
  const events = cost().filter(e => e.cache === "HIT");
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ route: "/sitemap.xml", queries: 2, calls: 2, rowsWritten: 2, complete: true });
  expect(JSON.stringify(events)).not.toMatch(/192\.0\.2\.23|Googlebot|private_key|test-value/);
});

it("separates binding calls from SQL statements and marks missing rows incomplete", async () => {
  const cost = captureCost();
  const ctx = createExecutionContext();
  const measured = observeD1Invocation(env.DB, ctx, { kind: "scheduled" });
  measured.ctx.waitUntil(measured.db.batch([
    measured.db.prepare("SELECT id FROM admin_settings"),
    measured.db.prepare("SELECT id FROM admin_settings"),
  ]));
  measured.finish();
  await waitOnExecutionContext(ctx);
  expect(cost()).toEqual([expect.objectContaining({ kind: "scheduled", queries: 2, calls: 1, rowsRead: 2, complete: true })]);

  const nested = observeD1Invocation(env.DB, createExecutionContext(), { kind: "http", path: "/api/shops/sensitive-id" });
  await expect(nested.db.prepare("SELECT * FROM meter_test_missing_table").all()).rejects.toThrow();
  expect(await nested.db.prepare("SELECT 1 AS one").raw({ columnNames: true })).toEqual([["one"], [1]]);
  expect(await nested.db.withSession().prepare("SELECT id FROM admin_settings").first("id")).toBe(1);
  nested.finish(503);
  expect(cost()[1]).toMatchObject({ route: "/api/shops/*", status: 503, queries: 1, calls: 3, failedCalls: 1, unmetered: 1, complete: false });
  expect(JSON.stringify(cost())).not.toMatch(/sensitive-id|meter_test_missing_table|admin_settings/);
});

it("waits for late D1 work without blocking or consuming SSE frames", async () => {
  const cost = captureCost();
  const ctx = createExecutionContext();
  const measured = observeD1Invocation(env.DB, ctx, { kind: "http", path: "/api/ai" });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const response = assistantEventResponse(new AbortController().signal, async progress => {
    progress.phase("model");
    await gate;
    await measured.db.prepare("SELECT id FROM admin_settings").first();
    progress.delta("正常");
    return { ok: true };
  });
  const completion = assistantStreamCompletion(response);
  expect(completion).toBeDefined();
  measured.finish(200, null, completion);
  const reader = response.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain("event: phase");
  expect(cost()).toEqual([]);
  release();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain("正常");
  expect(new TextDecoder().decode((await reader.read()).value)).toContain("event: done");
  expect((await reader.read()).done).toBe(true);
  await waitOnExecutionContext(ctx);
  expect(cost()).toEqual([expect.objectContaining({ route: "/api/ai", queries: 1, calls: 1, rowsRead: 1 })]);
});

it("keeps public settings data minimal, uses one D1 call and returns no secrets", async () => {
  const cost = captureCost();
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request("https://d1-meter.test/api/public-settings"), env, ctx);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("X-D1-Queries")).toBe("1");
  expect(await response.json()).toEqual({ favoritesEnabled: true, submissionsEnabled: true, openStoreTypes: ["ldxp", "catfk"] });
  await waitOnExecutionContext(ctx);
  expect(cost()).toEqual([expect.objectContaining({ route: "/api/public-settings", calls: 1, rowsWritten: 0 })]);
});

it("records DB work that was already in flight when the client canceled SSE", async () => {
  const cost = captureCost();
  const ctx = createExecutionContext();
  const measured = observeD1Invocation(env.DB, ctx, { kind: "http", path: "/api/ai" });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let canceled = false;
  const response = assistantEventResponse(new AbortController().signal, async progress => {
    progress.phase("catalog");
    const alreadyInFlight = measured.db.prepare("SELECT id FROM admin_settings").first();
    await gate;
    await alreadyInFlight;
    canceled = progress.signal.aborted;
    return {};
  });
  measured.finish(200, null, assistantStreamCompletion(response));
  const reader = response.body!.getReader();
  expect((await reader.read()).done).toBe(false);
  await reader.cancel();
  expect(cost()).toEqual([]);
  release();
  await waitOnExecutionContext(ctx);
  expect(canceled).toBe(true);
  expect(cost()).toEqual([expect.objectContaining({ route: "/api/ai", queries: 1, rowsRead: 1, complete: true })]);
});
