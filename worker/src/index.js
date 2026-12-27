import catalogue from "./catalogue.generated.js";

const ORIGIN = "https://bestdori.com/assets/jp/characters/resourceset";
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const FILENAMES = { normal: "card_normal.png", after: "card_after_training.png" };
const TYPES = new Set(["all", "normal", "after"]);
const NO_STORE = "no-store, max-age=0";
const COMMON_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "X-Image-Id, X-Image-Type, X-Image-Cache",
  "X-Content-Type-Options": "nosniff",
};

function randomInteger(length) {
  const limit = Math.floor(2 ** 32 / length) * length;
  const value = new Uint32Array(1);
  do { crypto.getRandomValues(value); } while (value[0] >= limit);
  return value[0] % length;
}

function json(value, status = 200, extra = {}) {
  return new Response(JSON.stringify(value), { status, headers: {
    ...COMMON_HEADERS, "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": NO_STORE, "Cloudflare-CDN-Cache-Control": "no-store", ...extra,
  } });
}

function boundedNumber(value, fallback, min, max) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? Math.floor(parsed) : fallback;
}

function isPng(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 24 || !PNG.every((byte, index) => bytes[index] === byte)) return false;
  const view = new DataView(buffer);
  return view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452
    && view.getUint32(16) > 0 && view.getUint32(20) > 0;
}

function imagePath(image) {
  return `/images/${image.resource}/${image.type}.png`;
}

function imageInfo(image, origin) {
  return { id: image.resource, type: image.type, url: origin + imagePath(image) };
}

export function createWorker(options = {}) {
  const list = options.catalogue ?? catalogue;
  const fetchOrigin = options.fetch ?? ((...args) => fetch(...args));
  const choose = options.randomInteger ?? randomInteger;
  const flags = new Map(list.records);
  const pools = { normal: [], after: [], all: [], pairs: [] };
  for (const [resource, value] of list.records) {
    for (const [type, mask] of [["normal", 1], ["after", 2]]) {
      if (value & mask) {
        const image = { resource, type };
        pools[type].push(image);
        pools.all.push(image);
      }
    }
    if (value === 3) pools.pairs.push(resource);
  }

  async function loadImage(image, requestOrigin, env, ctx) {
    const cache = options.cache ?? globalThis.caches?.default;
    const key = new Request(`${requestOrigin}${imagePath(image)}?catalogue=${list.version}`);
    if (cache) {
      const hit = await cache.match(key);
      if (hit) return { response: hit, cache: "HIT" };
    }
    const timeout = boundedNumber(env.UPSTREAM_TIMEOUT_MS, 10000, 1000, 30000);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let body;
    try {
      const upstream = await fetchOrigin(`${ORIGIN}/${image.resource}_rip/${FILENAMES[image.type]}`, {
        method: "GET", redirect: "manual", signal: controller.signal,
        headers: { Accept: "image/png", "Accept-Encoding": "identity" },
      });
      if (upstream.status !== 200) {
        await upstream.body?.cancel();
        throw new Error(`Origin returned HTTP ${upstream.status}`);
      }
      if (Number(upstream.headers.get("Content-Length")) > 12 * 1024 * 1024) {
        await upstream.body?.cancel();
        throw new Error("Origin image exceeds the size limit");
      }
      body = await upstream.arrayBuffer();
      if (body.byteLength > 12 * 1024 * 1024 || !isPng(body)) {
        throw new Error(`Invalid origin PNG (${upstream.headers.get("Content-Type") ?? "unknown type"})`);
      }
    } catch (error) {
      console.warn("Image origin failure:", image.resource, image.type, error.message);
      throw error;
    } finally {
      clearTimeout(timer);
    }
    const ttl = boundedNumber(env.CACHE_TTL_SECONDS, 86400, 60, 2592000);
    const response = new Response(body, { headers: {
      ...COMMON_HEADERS, "Content-Type": "image/png", "Content-Length": String(body.byteLength),
      "Cache-Control": `public, max-age=${ttl}`,
      "X-Image-Id": image.resource, "X-Image-Type": image.type,
    } });
    if (cache) {
      const write = cache.put(key, response.clone()).catch((error) => {
        console.warn("Image cache write failed:", error.message);
      });
      ctx.waitUntil(write);
    }
    return { response, cache: "MISS" };
  }

  function imageResponse(loaded, random, head) {
    const headers = new Headers(loaded.response.headers);
    headers.set("X-Image-Cache", loaded.cache);
    if (random) {
      headers.set("Cache-Control", NO_STORE);
      headers.set("Cloudflare-CDN-Cache-Control", "no-store");
      headers.set("Pragma", "no-cache");
    }
    if (head) loaded.response.body?.cancel();
    return new Response(head ? null : loaded.response.body, { headers });
  }

  return {
    async fetch(request, env = {}, ctx = { waitUntil() {} }) {
      const url = new URL(request.url);
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
        ...COMMON_HEADERS, "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type", "Cache-Control": NO_STORE,
      } });
      if (!["GET", "HEAD"].includes(request.method)) {
        return json({ error: "Method not allowed" }, 405, { Allow: "GET, HEAD, OPTIONS" });
      }
      const head = request.method === "HEAD";
      let response;
      if (url.pathname === "/stats") {
        response = json({ ...list.counts, catalogue: list.version, checkedAt: list.checkedAt });
      } else if (url.pathname === "/pair") {
        const resource = pools.pairs[choose(pools.pairs.length)];
        response = json({ id: resource, normal: imageInfo({ resource, type: "normal" }, url.origin).url,
          after: imageInfo({ resource, type: "after" }, url.origin).url });
      } else if (["/", "/random", "/normal", "/after", "/random.json"].includes(url.pathname)) {
        const type = url.pathname === "/normal" ? "normal" : url.pathname === "/after" ? "after"
          : url.searchParams.get("type") ?? "all";
        if (!TYPES.has(type)) response = json({ error: "type must be all, normal or after" }, 400);
        else if (url.pathname === "/random.json") {
          const image = pools[type][choose(pools[type].length)];
          response = json(imageInfo(image, url.origin));
        } else {
          const pool = pools[type];
          const tried = new Set();
          for (let attempt = 0; attempt < Math.min(3, pool.length); attempt++) {
            let index = choose(pool.length);
            while (tried.has(index)) index = (index + 1) % pool.length;
            tried.add(index);
            try {
              response = imageResponse(await loadImage(pool[index], url.origin, env, ctx), true, head);
              break;
            } catch {
              // A previously verified source can become unavailable; try a different image.
            }
          }
          response ??= json({ error: "Image source temporarily unavailable; please retry" }, 502);
        }
      } else {
        const match = /^\/images\/([A-Za-z0-9_]+)\/(normal|after)\.png$/.exec(url.pathname);
        const mask = match?.[2] === "normal" ? 1 : 2;
        if (!match || !((flags.get(match[1]) ?? 0) & mask)) {
          response = json({ error: "Image not found" }, 404);
        } else {
          try {
            response = imageResponse(await loadImage({ resource: match[1], type: match[2] },
              url.origin, env, ctx), false, head);
          } catch {
            response = json({ error: "This image is temporarily unavailable" }, 502);
          }
        }
      }
      if (head && response.body) return new Response(null, { status: response.status, headers: response.headers });
      return response;
    },
  };
}

export default createWorker();
