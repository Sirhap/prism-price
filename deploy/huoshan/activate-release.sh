#!/usr/bin/env bash
set -euo pipefail

base=/opt/ldxp-cf-demo
unit=ldxp-cf-demo.service
node=/usr/local/bin/node
name="${1:?Missing release name}"
predecessor="${2:?Missing predecessor}"
[[ "$name" =~ ^[0-9]{8}-[0-9]{6}-[a-f0-9]{12}$ ]]
[[ "$predecessor" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]]
release="$base/releases/$name"
previous="$base/releases/$predecessor"
cd "$base/backups/$name"
export LC_ALL=C
umask 077

# The uploader locks before creating the bundle so pruning cannot race an upload.
if [[ ! /proc/self/fd/9 -ef "$base/.stock-release.lock" ]]; then
  exec 9>"$base/.stock-release.lock"
fi
flock -n 9
if [[ "$(readlink -f "$base/current")" != "$previous" ]]; then
  echo "Current release changed. Expected $previous." >&2
  exit 1
fi

mkdir -m 0755 "$release"
# Keep the release readable by the service user and keep the uploaded release bundle private.
(umask 022; tar --no-same-owner --no-same-permissions --no-overwrite-dir -xzf release.tar.gz -C "$release")
for file in package.json package-lock.json; do
  if ! cmp -s "$previous/deploy/huoshan/$file" "$release/deploy/huoshan/$file"; then
    echo "Runtime $file changed. Install and verify the new production dependencies before switching releases." >&2
    exit 1
  fi
done
dependencies="$(readlink -e "$previous/deploy/huoshan/node_modules")"
test -d "$dependencies/miniflare"
ln -s "$dependencies" "$release/deploy/huoshan/node_modules"

# Keep the previous admin fingerprinted assets available for browsers with cached HTML.
for asset in "$previous"/public/admin/admin.*.js "$previous"/public/admin/admin.*.css; do
  [[ -f "$asset" && "${asset##*/}" =~ ^admin\.[a-f0-9]{12}\.(js|css)$ ]] || continue
  destination="$release/public/admin/${asset##*/}"
  [[ -e "$destination" ]] || cp -p "$asset" "$destination"
done
for file in deploy/huoshan/worker.mjs deploy/huoshan/server.mjs public/index.html public/admin/index.html; do
  runuser -u ldxp -- test -r "$release/$file"
done
"$node" --check "$release/deploy/huoshan/worker.mjs"

python3 - <<'PY'
import sqlite3
from contextlib import closing
from pathlib import Path

state = Path("/var/lib/ldxp-cf-demo/d1")
files = [path for path in state.rglob("*.sqlite") if path.name != "metadata.sqlite"]
if len(files) != 1:
    raise SystemExit(f"Expected one production database, found {len(files)}")
with closing(sqlite3.connect(files[0].as_uri() + "?mode=ro", uri=True, timeout=15)) as source:
    if source.execute("PRAGMA quick_check(1)").fetchall() != [("ok",)]:
        raise SystemExit("Production SQLite quick check failed")
print("SQLite read-only check passed", flush=True)
PY

switch_to() {
  ln -s "$1" "$base/.next-$name" && mv -Tf "$base/.next-$name" "$base/current"
}

rollback() {
  local status=$?
  trap - EXIT
  if (( status != 0 )) && [[ "$(readlink -f "$base/current")" == "$release" ]]; then
    echo 'Release verification failed. Restoring previous application.' >&2
    if switch_to "$previous" && systemctl restart "$unit" &&
      "$node" "$previous/deploy/huoshan/wait-ready.mjs" && systemctl is-active "$unit"; then
      echo "Restored $previous" >&2
    else
      echo "Automatic rollback failed. Inspect $unit and $base/current immediately." >&2
    fi
  fi
  exit "$status"
}

trap rollback EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
test "$(readlink -f "$base/current")" = "$previous"
switch_to "$release"
systemctl restart "$unit"
"$node" "$release/deploy/huoshan/wait-ready.mjs"
systemctl is-active "$unit"

# IPv6 egress to the Cloudflare edge is unreachable on this host and the IPv4
# path can be throttled, so pin IPv4, retry stalls, and bound the wait.
fetch=(curl --noproxy '*' --silent --show-error --retry 3 --retry-delay 2 --retry-all-errors --max-time 45 -4 -A Mozilla/5.0)
for endpoint in http://127.0.0.1:8787 https://parity.sirhao.top; do
  "${fetch[@]}" --fail "$endpoint/?lang=zh&release=$name" -o home.html
  "${fetch[@]}" --fail "$endpoint/admin/?release=$name" -o admin.html
  for asset in $(grep -Eo '/admin/admin\.[a-f0-9]{12}\.(js|css)' "$release/public/admin/index.html"); do
    grep -Fq "$asset" admin.html
    # Byte comparison runs against the local origin: the public path is the same
    # release behind Cloudflare/OpenResty and is often too slow to pull assets.
    if [[ "$endpoint" == http://127.0.0.1:8787 ]]; then
      "${fetch[@]}" --fail "$endpoint$asset" -o asset.check
      cmp asset.check "$release/public$asset"
    fi
  done
  for asset in styles.css app.js phone.css phone.js i18n.js select-picker.js sponsors.js sponsor-crop.js desktop.css home-loaders.js ai-markdown.js ai-stream.js ai-assistant.js pwa-install.css pwa-install.js kun-pet.js kun-pet.webp kun-pet-mobile.png kun-pet-mobile-back.svg tools/compare.svg tools/frames.svg; do
    # Probe the URL used by the real page, including its cache-busting version.
    asset_url="$(grep -m1 -Eo "/${asset%.*}\\.${asset##*.}(\?v=[a-zA-Z0-9._-]+)?" "$release/public/index.html")"
    grep -Fq "$asset_url" home.html
    if [[ "$asset" == ai-markdown.js || "$asset" == ai-stream.js ]]; then grep -Fq "$asset_url" admin.html; fi
    if [[ "$endpoint" == http://127.0.0.1:8787 ]]; then
      "${fetch[@]}" --fail "$endpoint$asset_url" -o asset.check
      cmp asset.check "$release/public/$asset"
    fi
  done
  manifest_url="$(grep -m1 -Eo '/site\.webmanifest(\?v=[a-zA-Z0-9._-]+)?' "$release/public/index.html")"
  grep -Fq "$manifest_url" home.html
  grep -Fq '/apple-touch-icon.png' home.html
  if [[ "$endpoint" == http://127.0.0.1:8787 ]]; then
    "${fetch[@]}" --fail "$endpoint$manifest_url" -D manifest.headers -o manifest.check
    grep -Eiq '^content-type:[[:space:]]*application/manifest\+json([;[:space:]]|$)' manifest.headers
    cmp manifest.check "$release/public/site.webmanifest"
    for icon in apple-touch-icon.png icons/prism-192.png icons/prism-512.png icons/prism-maskable-512.png; do
      "${fetch[@]}" --fail "$endpoint/$icon" -D icon.headers -o asset.check
      grep -Eiq '^content-type:[[:space:]]*image/png([;[:space:]]|$)' icon.headers
      cmp asset.check "$release/public/$icon"
    done
  fi
  "${fetch[@]}" --fail "$endpoint/api/products?pageSize=1&release=$name" |
    python3 -c 'import json,sys; assert json.load(sys.stdin)["total"] > 0'
  "${fetch[@]}" --fail "$endpoint/api/sponsors" -D sponsors.headers |
    python3 -c 'import json,sys; data=json.load(sys.stdin); assert isinstance(data["enabled"], bool) and isinstance(data["ads"], list); print("Sponsors enabled={}, visible={}".format(data["enabled"], len(data["ads"])))'
  grep -Eiq '^cache-control: no-store([[:space:]]|$)' sponsors.headers
  status="$("${fetch[@]}" "$endpoint/api/control/sponsors" -o /dev/null -w '%{http_code}')"
  test "$status" = 401
  printf 'Verified %s\n' "$endpoint"
done
trap - EXIT INT TERM HUP
printf 'ACTIVE %s\n' "$(readlink -f "$base/current")"
# Cleanup is post-commit maintenance. Never roll back a healthy service if it fails.
if ! python3 -B "$release/deploy/huoshan/prune_releases.py" "$name" "$predecessor" --apply; then
  echo 'WARNING: release is live, but old releases could not be fully pruned.' >&2
fi
