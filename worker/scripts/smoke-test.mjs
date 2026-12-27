import assert from "node:assert/strict";
import catalogue from "../src/catalogue.generated.js";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:8787").origin;
const checks = [];
const masks = new Map(catalogue.records);

async function get(path) {
  return fetch(origin + path, { signal: AbortSignal.timeout(45000) });
}

const stats = await get("/stats");
assert.equal(stats.status, 200);
assert.deepEqual((await stats.json()).all, 3890);
checks.push({ check: "catalogue", result: "passed" });

for (const type of ["normal", "after", "all"]) {
  const response = await get(`/random.json?type=${type}`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  const value = await response.json();
  assert.equal(new URL(value.url).origin, origin);
  if (type !== "all") assert.equal(value.type, type);
  assert.ok(masks.get(value.id) & (value.type === "normal" ? 1 : 2));
  checks.push({ check: `random JSON ${type}`, result: "passed", id: value.id });
}

const pair = await (await get("/pair")).json();
assert.equal(masks.get(pair.id), 3);
assert.equal(pair.normal, `${origin}/images/${pair.id}/normal.png`);
assert.equal(pair.after, `${origin}/images/${pair.id}/after.png`);
checks.push({ check: "paired images", result: "passed", id: pair.id });

async function checkImage(path, random) {
  const response = await get(path);
  if (response.status !== 200) {
    assert.fail(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
  assert.equal(response.headers.get("Content-Type"), "image/png");
  assert.match(response.headers.get("Cache-Control"), random ? /no-store/ : /public/);
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(bytes.length > 24);
  assert.equal(Number(response.headers.get("Content-Length")), bytes.length);
  checks.push({ check: path, result: "passed", bytes: bytes.length,
    id: response.headers.get("X-Image-Id"), cache: response.headers.get("X-Image-Cache") });
  return response;
}

await checkImage("/images/res004083/normal.png", false);
await new Promise((resolve) => setTimeout(resolve, 150));
const cached = await checkImage("/images/res004083/normal.png?ignored=1", false);
assert.equal(cached.headers.get("X-Image-Cache"), "HIT");
await checkImage("/images/res004083/after.png", false);
await checkImage("/normal", true);
await checkImage("/after", true);
assert.equal((await get("/images/unknown/normal.png")).status, 404);
checks.push({ check: "unknown resource", result: "passed" });
console.log(JSON.stringify({ origin, checkedAt: new Date().toISOString(), checks }, null, 2));
