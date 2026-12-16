/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { handleApiRequest } from "../src/routes/api";

const origin = "http://localhost";
const token = "a".repeat(43);
const credentials = "Bearer test-ingest-secret";

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  await env.DB.prepare("INSERT INTO admin_sessions(token_hash,expires_at) VALUES(?,?)")
    .bind(btoa(String.fromCharCode(...new Uint8Array(hash))), Date.now() + 60_000).run();
});

function adminRequest(path: "session" | "ingest",
                      id: string,
                      authorized = true): Request {
  if (path === "ingest") return new Request(`${origin}/api/admin/shops/${id}`, {
    method: "DELETE", headers: authorized ? { Authorization: credentials } : {},
  });
  const headers = new Headers({ "Content-Type": "application/json", Origin: origin });
  if (authorized) headers.set("Cookie", `admin_session=${token}`);
  return new Request(`${origin}/api/control/delete-shop`, { method: "POST", headers, body: JSON.stringify({ shopId: id }) });
}

it.each(["session", "ingest"] as const)("a concurrent shop change returns 409 via %s; explicit retry succeeds", async path => {
  const id = `delete-conflict-${path}`;
  const url = `https://${id}.example/`;
  await env.DB.prepare("INSERT INTO shops(id,shop_name,shop_url,canonical_url,next_sync_at,updated_at) VALUES(?,?,?,?,?,?)")
    .bind(id, id, url, url, "2026-12-16", "2026-12-16").run();
  expect((await handleApiRequest(adminRequest(path, id, false), env)).status).toBe(401);
  const revision = () => env.DB.prepare("SELECT revision FROM admin_settings WHERE id=1").first("revision");
  const before = await revision();
  let changed = false;
  const db = new Proxy(env.DB, {
    get(target, key) {
      if (key === "batch") return async (queries: D1PreparedStatement[]) => {
        if (!changed) {
          changed = true;
          await target.prepare("UPDATE shops SET updated_at=? WHERE id=?").bind("2026-12-17", id).run();
        }
        return target.batch(queries);
      };
      const method = Reflect.get(target, key);
      return typeof method === "function" ? method.bind(target) : method;
    },
  });
  const response = await handleApiRequest(adminRequest(path, id), { ...env, DB: db });
  expect(changed).toBe(true);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "SHOP_CHANGED_RETRY" });
  expect(await env.DB.prepare("SELECT updated_at FROM shops WHERE id=?").bind(id).first("updated_at")).toBe("2026-12-17");
  expect(await revision()).toBe(before);
  const explicitRetry = await handleApiRequest(adminRequest(path, id), env);
  expect(explicitRetry.status).toBe(200);
  expect(await explicitRetry.json()).toMatchObject({ deleted: true });
  expect((await handleApiRequest(adminRequest(path, id), env)).status).toBe(404);
});
