"""Compare HTTP stock reads on isolated copies of a pre-0037 SQLite snapshot.

Run from a checkout with both app and deploy/huoshan dependencies installed.
Example: python3 scripts/benchmark-stock.py /path/to/snapshot.sqlite --base 4349f40
The snapshot must contain the schema through migration 0036. Never use a live DB.
"""
import argparse
import concurrent.futures
import hashlib
import http.client
import json
import math
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "deploy/huoshan"
CASES = ["hideRecentOutOfStock=1" + suffix for suffix in (
    "", "&sort=price-asc", "&q=chatgpt", "&group=ChatGPT", "&q=plus",
    "&page=2", "&sort=updated-desc", "&q=gemini",
)] + ["hideLastSyncOutOfStock=1", "q=chatgpt"]


def prepare(root, source, migrate):
    runtime = root / "deploy/huoshan"
    runtime.mkdir(parents=True, exist_ok=True)
    (runtime / "node_modules").symlink_to(RUNTIME / "node_modules")
    (root / "public").symlink_to(ROOT / "public")
    (runtime / "server.mjs").write_bytes((RUNTIME / "server.mjs").read_bytes())
    subprocess.run([ROOT / "node_modules/.bin/esbuild", source / "deploy/huoshan/entry.ts",
                    "--bundle", "--platform=neutral", "--target=es2022",
                    "--outfile=" + str(runtime / "worker.mjs")], check=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(PATH=os.environ["PATH"], HOME=str(root), PORT=str(port), HOST="127.0.0.1",
               INGEST_SECRET=secrets.token_hex(), SERVER_CRON_SECRET=secrets.token_hex())
    command = ["node", runtime / "server.mjs"]
    subprocess.run(command, cwd=root, env=dict(env, INIT_ONLY="1"), check=True,
                   stdout=subprocess.DEVNULL, timeout=30)
    db_path, = (p for p in (root / "state/d1").rglob("*.sqlite") if p.name != "metadata.sqlite")
    with sqlite3.connect(args.snapshot.resolve().as_uri() + "?mode=ro", uri=True) as original, \
            sqlite3.connect(db_path) as copy:
        original.backup(copy)
        if copy.execute("SELECT 1 FROM sqlite_master WHERE name='product_preview_shops'").fetchone():
            raise ValueError("Snapshot already migrated. Supply a pre-0037 copy.")
        if migrate:
            copy.executescript((ROOT / "migrations/0037_stock_read_indexes.sql").read_text())
            if copy.execute("PRAGMA foreign_key_check(offers)").fetchone():
                raise ValueError("Invalid offers.shop_id foreign keys")
    original.close()
    copy.close()
    return command, env, port


def measure(root, source, migrate):
    command, env, port = prepare(root, source, migrate)
    process = subprocess.Popen(command, cwd=root, env=env, stdout=subprocess.DEVNULL)
    samples = []
    stopped = threading.Event()

    def sample():
        # Node plus direct children, including workerd. RSS may count shared pages twice.
        while not stopped.is_set():
            rows = subprocess.check_output(["ps", "-axo", "pid=,ppid=,rss="], text=True)
            samples.append(sum(int(rss) for pid, parent, rss in
                               (line.split() for line in rows.splitlines())
                               if str(process.pid) in (pid, parent)))
            stopped.wait(0.08)

    def request(i):
        start = time.perf_counter()
        client = http.client.HTTPConnection("127.0.0.1", port, timeout=90)
        try:
            client.request("GET", "/api/products?" + CASES[i % len(CASES)],
                           headers={"Host": f"cold-{i}.example.org", "User-Agent": "Mozilla/5.0"})
            response = client.getresponse()
            data = response.read()
            elapsed = time.perf_counter() - start
            if response.status != 200 or response.getheader("X-Prism-Cache") != "MISS":
                raise RuntimeError(f"Request {i} failed or hit cache: HTTP {response.status}")
            return elapsed, int(response.getheader("X-D1-Rows-Read")), int(response.getheader("X-D1-Queries")), data
        finally:
            client.close()

    sampler = threading.Thread(target=sample)
    try:
        for _ in range(200):
            if process.poll() is not None:
                raise RuntimeError("Local runtime exited during startup")
            try:
                request(-1)
                break
            except ConnectionRefusedError:
                time.sleep(0.05)
        else:
            raise TimeoutError("Local server did not start")
        sampler.start()
        start = time.perf_counter()
        with concurrent.futures.ThreadPoolExecutor(args.concurrency) as pool:
            results = list(pool.map(request, range(args.requests)))
        duration = time.perf_counter() - start
    finally:
        stopped.set()
        if sampler.ident:
            sampler.join()
        process.terminate()
        process.wait(timeout=30)
    latencies = sorted(item[0] for item in results)
    metrics = dict(rps=round(len(results) / duration, 2),
                   p95_ms=round(latencies[math.ceil(len(results) * .95) - 1] * 1000),
                   peak_rss_mib=round(max(samples) / 1024, 1),
                   queries=sum(item[2] for item in results),
                   rows_read=sum(item[1] for item in results))
    # Ignore object property order, but preserve all array ordering and values.
    digests = [hashlib.sha256(json.dumps(json.loads(data), sort_keys=True).encode()).digest()
               for _, _, _, data in results]
    return metrics, digests


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--base", default="4349f40")
    parser.add_argument("--requests", type=int, default=40)
    parser.add_argument("--concurrency", type=int, default=8)
    args = parser.parse_args()
    if args.requests < 1 or args.concurrency < 1:
        parser.error("Requests and concurrency must be positive")
    output = ROOT / "output"
    output.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="stock-bench-", dir=output) as folder:
        temp = Path(folder)
        with subprocess.Popen(["git", "archive", args.base, "src", "public", "deploy/huoshan"],
                              cwd=ROOT, stdout=subprocess.PIPE) as archive:
            subprocess.run(["tar", "-xf", "-", "-C", temp], stdin=archive.stdout, check=True)
            if archive.wait():
                raise RuntimeError("Could not extract baseline")
        before, old = measure(temp / "before", temp, False)
        after, new = measure(temp / "after", ROOT, True)
        mismatches = [i for i, values in enumerate(zip(old, new)) if values[0] != values[1]]
        print(json.dumps(dict(before=before, after=after, mismatches=mismatches), indent=2))
        if mismatches:
            raise SystemExit("Responses differ. Check data, stock cutoff and ordering.")
