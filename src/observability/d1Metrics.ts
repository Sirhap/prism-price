export interface D1Cost {
  /** Successful statements with metadata (not binding calls). */
  queries: number;
  calls: number;
  failedCalls: number;
  unmetered: number;
  rowsRead: number;
  rowsWritten: number;
  statements: Array<{ sql: string; rowsRead: number; rowsWritten: number; resultBytes: number }>;
}

/** 请求内计量 D1 返回的真实行数；不保存绑定值，不向 D1 写入计量日志。 */
export function observeD1(database: D1Database, recordStatements = false): { db: D1Database; cost: D1Cost } {
  const cost: D1Cost = { queries: 0, calls: 0, failedCalls: 0, unmetered: 0, rowsRead: 0, rowsWritten: 0, statements: [] };
  const rawStatements = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
  const sqlByStatement = new WeakMap<D1PreparedStatement, string>();
  const call = async <T>(operation: () => Promise<T>, withMeta = true): Promise<T> => {
    cost.calls += 1;
    if (!withMeta) cost.unmetered += 1;
    try { return await operation(); }
    catch (error) {
      cost.failedCalls += 1;
      throw error;
    }
  };
  const record = (result: D1Result, sql: string) => {
    const read = Number(result.meta?.rows_read);
    const written = Number(result.meta?.rows_written);
    if (!Number.isFinite(read) || !Number.isFinite(written)) cost.unmetered += 1;
    const rowsRead = Number.isFinite(read) ? read : 0;
    const rowsWritten = Number.isFinite(written) ? written : 0;
    cost.queries += 1;
    cost.rowsRead += rowsRead;
    cost.rowsWritten += rowsWritten;
    if (recordStatements) {
      const resultBytes = new TextEncoder().encode(JSON.stringify(result.results ?? [])).byteLength;
      cost.statements.push({ sql: sql.replace(/\s+/g, " ").trim(), rowsRead, rowsWritten, resultBytes });
    }
  };
  const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const proxy = new Proxy(statement, {
      get(target, key) {
        if (key === "bind") return (...values: unknown[]) => wrap(target.bind(...values), sql);
        if (key === "first") return async (column?: string) => {
          const result = await call(() => target.all<Record<string, unknown>>());
          record(result, sql);
          const row = result.results[0];
          if (!row) return null;
          if (column !== undefined && !Object.hasOwn(row, column)) throw new Error(`D1_COLUMN_NOTFOUND: ${column}`);
          return column === undefined ? row : row[column];
        };
        if (key === "all" || key === "run") return async () => {
          const result = await call(() => key === "all" ? target.all() : target.run());
          record(result, sql);
          return result;
        };
        const value = Reflect.get(target, key);
        if (key === "raw") return (...args: unknown[]) => call(async () => Reflect.apply(value, target, args), false);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    rawStatements.set(proxy, statement);
    if (recordStatements) sqlByStatement.set(proxy, sql);
    return proxy;
  };
  const binding = <T extends D1Database | D1DatabaseSession>(target: T): T => new Proxy(target, {
    get(target, key) {
      if (key === "prepare") return (sql: string) => wrap(target.prepare(sql), sql);
      if (key === "batch") return async (statements: D1PreparedStatement[]) => {
        const results = await call(() => target.batch(statements.map((statement) => rawStatements.get(statement) || statement)));
        results.forEach((result, index) => record(result, sqlByStatement.get(statements[index]) || "batch"));
        return results;
      };
      const value = Reflect.get(target, key);
      if (key === "withSession" && typeof value === "function") return (constraint?: D1SessionConstraint | D1SessionBookmark) =>
        binding((target as D1Database).withSession(constraint));
      // These APIs lack row metadata; their unknown cost must not masquerade as zero.
      if ((key === "exec" || key === "dump") && typeof value === "function") return (...args: unknown[]) =>
        call(async () => Reflect.apply(value, target, args), false);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { db: binding(database), cost };
}

const SAFE_ROUTES = new Set([
  "/", "/index.html", "/robots.txt", "/go/open-store", "/llms.txt", "/llms-full.txt",
  "/sitemap.xml", "/sitemap-shops.xml", "/sitemap-products.xml", "/api/products", "/api/shops",
  "/api/visit", "/api/public-settings", "/api/shop-favorite", "/api/ai", "/api/sponsors", "/api/sponsors/events",
  "/api/sync/logs", "/api/ingest", "/api/sync", "/api/control/ai", "/api/control/session", "/api/control/login",
  "/api/control/catalog", "/api/control/visits", "/api/control/overview", "/api/control/rank-shops",
  "/api/control/sync-runs", "/api/control/sponsors",
]);

function safeRoute(path: string): string {
  if (SAFE_ROUTES.has(path)) return path;
  if (path.startsWith("/api/control/")) return "/api/control/*";
  if (path.startsWith("/api/sponsors/")) return "/api/sponsors/*";
  if (path.startsWith("/api/shops/")) return "/api/shops/*";
  if (path.startsWith("/api/")) return "/api/*";
  if (path === "/catalog" || path.startsWith("/catalog/")) return "/catalog/*";
  return "page";
}

type D1Invocation = { kind: "http"; path: string } | { kind: "scheduled" | "self-hosted-scheduled" };

/** Request-scoped accounting. Only fixed route labels and numeric metadata are logged. */
export function observeD1Invocation(database: D1Database, context: ExecutionContext, invocation: D1Invocation) {
  const observed = observeD1(database);
  const startedAt = Date.now();
  const route = invocation.kind === "http" ? safeRoute(invocation.path) : "cron";
  const pending: Promise<void>[] = [];
  let reported = false;
  let taskErrors = 0;
  const track = (task: Promise<unknown>) => {
    pending.push(Promise.resolve(task).then(() => {}, () => { taskErrors += 1; }));
  };
  const ctx = new Proxy(context, {
    get(target, key) {
      if (key === "waitUntil") return (task: Promise<unknown>) => {
        track(task);
        target.waitUntil(task);
      };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const finish = (status?: number, cache?: string | null, stream?: Promise<void>) => {
    if (reported) return;
    reported = true;
    if (stream) track(stream);
    const publish = () => {
      const { queries, calls, failedCalls, unmetered, rowsRead, rowsWritten } = observed.cost;
      if (!calls && !taskErrors) return;
      console.log(JSON.stringify({
        event: "d1_request_cost",
        kind: invocation.kind,
        route,
        status,
        ...(cache === "HIT" || cache === "MISS" || cache === "STALE" || cache === "BYPASS" ? { cache } : {}),
        queries, calls, failedCalls, unmetered, taskErrors, rowsRead, rowsWritten,
        // Failed binding calls do not provide metadata even if their SQL attempted reads.
        complete: failedCalls === 0 && unmetered === 0 && taskErrors === 0,
        durationMs: Date.now() - startedAt,
      }));
    };
    if (!pending.length) return publish();
    context.waitUntil((async () => {
      for (let offset = 0; offset < pending.length;) {
        const end = pending.length;
        await Promise.all(pending.slice(offset, end));
        offset = end;
      }
      publish();
    })());
  };
  return { ...observed, ctx, finish };
}
