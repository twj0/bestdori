import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";

const workspaceData = new URL("../../data/bestdori/", import.meta.url);
const paths = ["normal/accessible_urls.json", "accessible_urls.json"];
const texts = await Promise.all(paths.map((path) => readFile(new URL(path, workspaceData), "utf8")));
const resources = new Map();
const counts = [];
for (let index = 0; index < texts.length; index++) {
  const urls = JSON.parse(texts[index]);
  if (!Array.isArray(urls) || urls.length === 0) throw new Error(`Empty image list: ${paths[index]}`);
  const filename = index === 0 ? "card_normal.png" : "card_after_training.png";
  const seen = new Set();
  for (const value of urls) {
    const url = new URL(value);
    const match = /^\/assets\/jp\/characters\/resourceset\/([A-Za-z0-9_]+)_rip\/([^/]+)$/.exec(url.pathname);
    if (url.origin !== "https://bestdori.com" || url.search || url.hash || !match || match[2] !== filename) {
      throw new Error(`Unexpected image URL: ${value}`);
    }
    const resource = match[1];
    if (seen.has(resource)) throw new Error(`Duplicate resource: ${resource} (${filename})`);
    seen.add(resource);
    resources.set(resource, (resources.get(resource) ?? 0) | (index === 0 ? 1 : 2));
  }
  counts.push(seen.size);
}
const records = [...resources].sort(([left], [right]) => left.localeCompare(right, "en"));
const version = createHash("sha256").update(JSON.stringify(records)).digest("hex").slice(0, 16);
const normalSummary = JSON.parse(await readFile(new URL("normal/summary.json", workspaceData), "utf8"));
const afterSummary = JSON.parse(await readFile(new URL("summary.json", workspaceData), "utf8"));
const catalogue = {
  version,
  checkedAt: { normal: normalSummary.last_checked_at, after: afterSummary.last_checked_at },
  counts: { normal: counts[0], after: counts[1], all: counts[0] + counts[1],
    pairs: records.filter(([, flags]) => flags === 3).length, resources: records.length },
  records,
};
const output = new URL("../src/catalogue.generated.js", import.meta.url);
await mkdir(new URL("../src/", import.meta.url), { recursive: true });
await writeFile(output, `// Generated from verified Bestdori image lists. Run npm run generate.\nexport default ${JSON.stringify(catalogue)};\n`);
console.log(JSON.stringify({ version, ...catalogue.counts }));
