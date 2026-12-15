/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const url = "http://localhost";
const manifestLink = "/site.webmanifest?v=install-1";
const touchIcon = "/apple-touch-icon.png";

interface InstallIcon {
  src: string;
  sizes: string;
  type: "image/png";
  purpose: "any" | "maskable";
}

describe("PWA install assets and public boundaries", () => {
  it("preserves the root app identity and provides real PNG sizes with a dedicated maskable icon", async () => {
    const manifestResponse = await SELF.fetch(url + manifestLink);
    expect(manifestResponse.status).toBe(200);
    expect(manifestResponse.headers.get("Content-Type")).toMatch(/^application\/manifest\+json(?:;|$)/i);
    const manifest = await manifestResponse.json<{
      id: string; start_url: string; scope: string; display: string;
      name: string; short_name: string; background_color: string; theme_color: string; icons: InstallIcon[];
    }>();
    expect(manifest).toMatchObject({ id: "/", start_url: "/", scope: "/", display: "standalone", short_name: "棱镜比价" });
    expect(manifest.name).toContain("PRISM");
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.icons).toEqual([
      { src: "/icons/prism-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/prism-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/prism-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ]);
    for (const [path, expected] of [
      ...manifest.icons.map(icon => [icon.src, Number(icon.sizes.split("x")[0])] as const),
      [touchIcon, 180] as const,
    ]) {
      const r = await SELF.fetch(url + path);
      expect(r.status).toBe(200);
      expect(r.headers.get("Content-Type")).toMatch(/^image\/png(?:;|$)/i);
      const bytes = await r.arrayBuffer();
      expect(new Uint8Array(bytes, 0, 8)).toEqual(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
      const png = new DataView(bytes);
      expect(png.getUint32(16)).toBe(expected);
      expect(png.getUint32(20)).toBe(expected);
      expect(png.getUint8(25)).toBe(2); // RGB, no plastic transparent corners under platform masks.
    }
  });

  it("shares install entry metadata with public pages without touching private/admin paths", async () => {
    for (const path of [
      "/", "/about/", "/guide/", "/guide/ai-pricing/", "/guide/integration-codes/",
      "/guide/open-store/", "/open-store-guide/", "/catalog/",
    ]) {
      const r = await SELF.fetch(url + path + "?lang=zh");
      expect(r.status, path).toBe(200);
      const html = await r.text();
      expect(html).toContain(`rel="manifest" href="${manifestLink}"`);
      expect(html).toContain(`sizes="180x180" href="${touchIcon}"`);
      expect(html).toContain("/pwa-install.css?v=install-1");
      expect(html).toContain("/pwa-install.js?v=install-1");
      if (path === "/") expect(r.headers.get("Cache-Control")).toBe("private, no-cache");
    }

    for (const path of ["/contact/", "/privacy/", "/terms/"]) {
      const html = await (await SELF.fetch(url + path + "?lang=zh")).text();
      expect(html).toContain(manifestLink);
      expect(html).not.toContain("/pwa-install.js");
    }
    const admin = await SELF.fetch(url + "/admin/");
    expect(admin.status).toBe(200);
    expect(admin.headers.get("Cache-Control")).toBe("no-store");
    const adminHtml = await admin.text();
    expect(adminHtml).not.toContain(manifestLink);
    expect(adminHtml).not.toContain("/pwa-install.js");

    const missing = await SELF.fetch(url + "/catalog/nonexistent/");
    expect(missing.status).toBe(404);
    expect(await missing.text()).not.toContain("/pwa-install.js");
  });

  it("serves the installation controller as static assets without adding a service worker", async () => {
    const css = await SELF.fetch(url + "/pwa-install.css?v=install-1");
    expect(css.status).toBe(200);
    expect(css.headers.get("Content-Type")).toContain("text/css");
    const js = await SELF.fetch(url + "/pwa-install.js?v=install-1");
    expect(js.status).toBe(200);
    expect(js.headers.get("Content-Type")).toMatch(/javascript/);
    expect(await js.text()).not.toMatch(/\.serviceWorker\s*\.\s*register\s*\(/);
    for (const path of ["/sw.js", "/service-worker.js"]) {
      expect((await SELF.fetch(url + path)).status).toBe(404);
    }
  });
});
