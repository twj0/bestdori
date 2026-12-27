import assert from "node:assert/strict";
import test from "node:test";
import { createWorker } from "../src/index.js";
import catalogue from "../src/catalogue.generated.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5X8AAAAASUVORK5CYII=", "base64");
const fixture = {
  version: "test", checkedAt: {}, counts: { normal: 2, after: 2, all: 4, pairs: 1, resources: 3 },
  records: [["res001003", 3], ["res002003", 1], ["res003003", 2]],
};

class MemoryCache {
  entries = new Map();
  async match(key) { return this.entries.get(key.url)?.clone(); }
  async put(key, response) { this.entries.set(key.url, response.clone()); }
}

function harness(overrides = {}) {
  const pending = [];
  const calls = [];
  const cache = new MemoryCache();
  const worker = createWorker({ catalogue: fixture, cache, randomInteger: () => 0,
    fetch: async (url, options) => {
      calls.push({ url, options });
      return new Response(png, { headers: { "Content-Type": "image/png" } });
    }, ...overrides });
  return { cache, calls, async request(path = "/", options = {}, env = {}) {
    const response = await worker.fetch(new Request(`https://img.example.com${path}`, options), env,
      { waitUntil(promise) { pending.push(promise); } });
    await Promise.all(pending.splice(0));
    return response;
  } };
}

test("generated catalogue matches the verified image counts and has no duplicate resources", () => {
  assert.equal(catalogue.counts.normal, 2178);
  assert.equal(catalogue.counts.after, 1712);
  assert.equal(catalogue.counts.all, 3890);
  assert.equal(catalogue.counts.pairs, 1600);
  assert.equal(new Set(catalogue.records.map(([resource]) => resource)).size, 2290);
  assert.equal(catalogue.records.filter(([, flags]) => flags & 1).length, 2178);
  assert.equal(catalogue.records.filter(([, flags]) => flags & 2).length, 1712);
  assert.equal(catalogue.records.filter(([, flags]) => flags === 3).length, 1600);
});

test("random images change while the same source reuses cache; random responses never cache", async () => {
  const sequence = [0, 1, 0];
  const h = harness({ randomInteger: () => sequence.shift() });
  const responses = [];
  for (let i = 0; i < 3; i++) {
    const response = await h.request("/normal");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), "image/png");
    assert.match(response.headers.get("Cache-Control"), /no-store/);
    assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "no-store");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
    responses.push(response);
  }
  assert.deepEqual(responses.map((r) => r.headers.get("X-Image-Id")), ["res001003", "res002003", "res001003"]);
  assert.deepEqual(responses.map((r) => r.headers.get("X-Image-Cache")), ["MISS", "MISS", "HIT"]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.cache.entries.size, 2);
  for (const cached of h.cache.entries.values()) assert.equal(cached.headers.get("Cache-Control"), "public, max-age=86400");
});

test("fixed URLs share cache with random URLs and ignore untrusted query strings", async () => {
  const h = harness();
  await (await h.request("/normal")).arrayBuffer();
  const response = await h.request("/images/res001003/normal.png?url=https://invalid.example/");
  assert.equal(response.headers.get("X-Image-Cache"), "HIT");
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=86400");
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, "https://bestdori.com/assets/jp/characters/resourceset/res001003_rip/card_normal.png");
  assert.equal(h.calls[0].options.redirect, "manual");
});

test("HTML pretending to be PNG is rejected, not cached, and random selection retries another image", async () => {
  const calls = [];
  const h = harness({ fetch: async (url) => {
    calls.push(url);
    return url.includes("res001003")
      ? new Response("<!DOCTYPE html><html>Bestdori homepage</html>", { headers: { "Content-Type": "image/png" } })
      : new Response(png);
  } });
  const response = await h.request("/normal");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Image-Id"), "res002003");
  assert.equal(calls.length, 2);
  assert.equal(h.cache.entries.size, 1);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
});

test("unavailable fixed image returns 502 and never substitutes another resource", async () => {
  const calls = [];
  const h = harness({ fetch: async (url) => { calls.push(url); return new Response("HTML fallback"); } });
  for (let i = 0; i < 2; i++) {
    const response = await h.request("/images/res001003/normal.png");
    assert.equal(response.status, 502);
    assert.match(response.headers.get("Cache-Control"), /no-store/);
  }
  assert.equal(h.cache.entries.size, 0);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((url) => url.includes("res001003_rip/card_normal.png")));
});

test("origin redirects are rejected and never followed to an arbitrary host", async () => {
  const h = harness({ fetch: async (_, options) => {
    assert.equal(options.redirect, "manual");
    return new Response(null, { status: 302, headers: { Location: "https://invalid.example/" } });
  } });
  assert.equal((await h.request("/images/res001003/normal.png")).status, 502);
  assert.equal(h.cache.entries.size, 0);
});

test("origin errors exhaust only three distinct random choices", async () => {
  const calls = [];
  const h = harness({ fetch: async (url) => { calls.push(url); return new Response("Forbidden", { status: 403 }); } });
  const response = await h.request("/random");
  assert.equal(response.status, 502);
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls).size, 3);
  assert.equal(h.cache.entries.size, 0);
});

test("unknown resources, unavailable variants and unsupported methods do not reach origin", async () => {
  const h = harness();
  assert.equal((await h.request("/images/unknown/normal.png")).status, 404);
  assert.equal((await h.request("/images/res002003/after.png")).status, 404);
  assert.equal((await h.request("/random?type=invalid")).status, 400);
  assert.equal((await h.request("/random", { method: "POST" })).status, 405);
  assert.equal((await h.request("/not-found")).status, 404);
  assert.equal(h.calls.length, 0);
});

test("JSON endpoints use this host's stable image URLs and need no upstream requests", async () => {
  const h = harness();
  assert.deepEqual(await (await h.request("/random.json?type=after")).json(), {
    id: "res001003", type: "after", url: "https://img.example.com/images/res001003/after.png",
  });
  assert.deepEqual(await (await h.request("/pair")).json(), {
    id: "res001003", normal: "https://img.example.com/images/res001003/normal.png",
    after: "https://img.example.com/images/res001003/after.png",
  });
  assert.equal((await (await h.request("/stats")).json()).all, 4);
  assert.equal(h.calls.length, 0);
});

test("HEAD returns image headers without a body; OPTIONS supports CORS", async () => {
  const h = harness();
  const response = await h.request("/normal", { method: "HEAD" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "image/png");
  assert.equal(response.headers.get("Content-Length"), String(png.length));
  assert.equal((await response.arrayBuffer()).byteLength, 0);
  const options = await h.request("/random", { method: "OPTIONS" });
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("Access-Control-Allow-Origin"), "*");
});

test("slow origin requests are aborted rather than hanging indefinitely", async () => {
  const h = harness({ fetch: (_, options) => new Promise((_, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
  }) });
  const response = await h.request("/images/res001003/normal.png", {}, { UPSTREAM_TIMEOUT_MS: "1000" });
  assert.equal(response.status, 502);
  assert.equal(h.cache.entries.size, 0);
});
