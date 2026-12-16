import worker from "../../src/index";
import { configureLocalResponseStore } from "../../src/cache/responseStore";
import { runSyncBatch } from "../../src/collector/scheduler";
import { observeD1Invocation } from "../../src/observability/d1Metrics";
import { createMemoryCache } from "./memory-cache";
import { createProductStatsMemo } from "./product-stats-memo";
import { configureLocalProductStatsMemo } from "../../src/routes/productStats";
import { enableLocalCrawlerBlocklist } from "../../src/routes/crawlerAccess";

configureLocalResponseStore(createMemoryCache());
configureLocalProductStatsMemo(createProductStatsMemo());
enableLocalCrawlerBlocklist();

type ServerEnv = Env & { SERVER_CRON_SECRET: string };

/** Self-hosted cron calls await completion so systemd can track failures and overlap. */
export default {
  async fetch(request: Request, env: ServerEnv, ctx: ExecutionContext): Promise<Response> {
    if (new URL(request.url).pathname === "/__server/cron") {
      if (request.method !== "POST" ||
          request.headers.get("Authorization") !== `Bearer ${env.SERVER_CRON_SECRET}`) {
        return new Response("Not found", { status: 404 });
      }
      if (String(env.AUTO_SYNC_ENABLED).toLowerCase() !== "true") {
        return Response.json({ status: "disabled", processedCount: 0 }, { headers: { "Cache-Control": "no-store" } });
      }
      const observed = observeD1Invocation(env.DB, ctx, { kind: "self-hosted-scheduled" });
      try {
        const result = await runSyncBatch({ ...env, DB: observed.db }, "cron");
        observed.finish(200);
        return Response.json(result);
      } catch (error) {
        observed.finish(500);
        console.error("server_cron_failed", error);
        return Response.json({ error: "Scheduled sync failed" }, { status: 500 });
      }
    }
    return worker.fetch(request, env, ctx);
  },
};
