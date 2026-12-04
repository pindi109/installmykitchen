/**
 * Long-running background job: generates hero images for every page missing
 * one, in priority order. Updates hero-manifest.json and alt-tags.json after
 * EVERY successful image (so progress is always saved/resumable), and writes
 * a marker file every 50 completions so the orchestrating session can build+
 * deploy in batches without polling image-by-image.
 *
 * Run with: node scripts/generate-missing-heroes.mjs > /tmp/hero-gen.log 2>&1 &
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const FAL_KEY = process.env.FAL_KEY;
if (!FAL_KEY) { console.error("[FATAL] FAL_KEY not set"); process.exit(1); }

const MANIFEST_PATH = resolve(ROOT, "public/hero-manifest.json");
const ALTTAGS_PATH = resolve(ROOT, "src/data/alt-tags.json");
const MISSING_PATH = "/tmp/wren-guide-build/missing-heroes.json";
const BATCH_MARKER_DIR = "/tmp/hero-gen-batches";
mkdirSync(BATCH_MARKER_DIR, { recursive: true });

const STYLE_BLOCK = "Wide-angle real estate and interior design magazine photography, photorealistic, sharp focus, professionally styled, natural daylight, not stock-photo cheesy, not obviously AI, no people, no text, no logos, no watermarks.";

// Distinct, tasteful colourway + finish per brand (not literal logo colours — real kitchen aesthetics)
const BRAND_LOOK = {
  wren: "soft sage green handleless slab-door kitchen with brushed brass accents",
  howdens: "charcoal grey contemporary rigid kitchen with matt black hardware",
  magnet: "warm terracotta contemporary kitchen with brushed bronze handles",
  "magnet-trade": "deep navy blue contemporary kitchen with chrome hardware",
  benchmarx: "graphite grey simple functional shaker kitchen",
  bq: "light dove-grey budget shaker kitchen with white worktop",
  wickes: "soft blue-grey shaker kitchen with brushed nickel handles",
  ikea: "white and pale birch wood modern flat-pack style kitchen",
  "diy-kitchens": "deep forest green modern slab kitchen with gold accents",
  kutchenhaus: "matte black premium German handleless kitchen",
  symphony: "warm taupe contemporary kitchen with wood accents",
  masterclass: "cream hand-painted shaker kitchen, premium British style",
  nolte: "dove grey precision German handleless kitchen",
};

const STYLE_LOOK = {
  shaker: "classic shaker kitchen with recessed-panel door fronts, sage green cabinets, brass handles",
  handleless: "sleek matte slab handleless kitchen in dark navy with integrated J-pull channels",
  modern: "clean-lined modern kitchen, pared-back monochrome white and grey palette, minimal hardware",
  traditional: "traditional British kitchen with raised panel doors, cream cabinetry, ornate brass hardware",
  contemporary: "contemporary kitchen blending warm wood tones with soft-line cabinetry in a muted taupe colour",
  german: "precision-engineered German kitchen, handleless grey slab doors, integrated lighting",
  painted: "factory-sprayed painted kitchen in a muted heritage blue-green colour, shaker doors",
  "solid-wood": "solid wood kitchen with real oak timber door fronts, natural warm wood tones",
  "in-frame": "in-frame kitchen with doors set within a solid timber face-frame, painted sage green",
  luxury: "luxury kitchen with marble worktops, dark navy cabinetry and brass details, premium finish",
};

function titleCase(s) {
  return s.split("-").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

function buildPrompt(slug) {
  const parts = slug.split("/");
  const route = parts[0];
  const rest = parts.slice(1).join("/");

  if (route === "installer") {
    const [brand, ...locParts] = rest.split("-");
    // brand slugs can have dashes (magnet-trade, diy-kitchens) — match longest known brand prefix
    const brandKeys = Object.keys(BRAND_LOOK).sort((a, b) => b.length - a.length);
    const matchedBrand = brandKeys.find(b => rest.startsWith(b + "-")) || brand;
    const look = BRAND_LOOK[matchedBrand] || "modern British kitchen";
    return { prompt: `A finished, styled ${look}, in a real British home kitchen extension with natural light. ${STYLE_BLOCK}`, alt: `${titleCase(matchedBrand)} kitchen installation — finished result` };
  }

  if (route === "styles") {
    const styleKeys = Object.keys(STYLE_LOOK).sort((a, b) => b.length - a.length);
    const matchedStyle = styleKeys.find(s => rest.startsWith(s + "-")) || rest.split("-")[0];
    const look = STYLE_LOOK[matchedStyle] || "modern British kitchen";
    return { prompt: `A finished, styled ${look}, in a real British home kitchen extension with natural light. ${STYLE_BLOCK}`, alt: `${titleCase(matchedStyle)} style kitchen installation` };
  }

  // Generic fallback per route family — topic-appropriate finished kitchen or install-in-progress shot
  const topic = rest || route;
  const readable = titleCase(topic.replace(/^[a-z-]+-/, ""));
  return {
    prompt: `A finished, styled modern British kitchen with light grey shaker cabinets and warm wood accents, in a real home with natural daylight, relevant to the topic "${readable.replace(/-/g, " ")}". ${STYLE_BLOCK}`,
    alt: `${readable} — Install My Kitchen`,
  };
}

async function generateImage(prompt) {
  const res = await fetch("https://fal.run/fal-ai/nano-banana-pro", {
    method: "POST",
    headers: { "Authorization": `Key ${FAL_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, aspect_ratio: "21:9", resolution: "2K", num_images: 1, output_format: "png" }),
  });
  if (!res.ok) throw new Error(`fal ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const img = data?.images?.[0];
  if (!img?.url) throw new Error("no image in response");
  const dl = await fetch(img.url);
  return Buffer.from(await dl.arrayBuffer());
}

function loadJson(path) { return JSON.parse(readFileSync(path, "utf-8")); }
function saveJson(path, obj) { writeFileSync(path, JSON.stringify(obj, null, 2)); }

const CONCURRENCY = Number(process.env.HERO_GEN_CONCURRENCY || 8);

async function processSlug(slug, manifest, altTags, counters, total) {
  if (manifest[slug]) return; // already done in a prior run
  try {
    const { prompt, alt } = buildPrompt(slug);
    const buf = await generateImage(prompt);
    const outDir = resolve(ROOT, "public/assets/heroes", slug);
    mkdirSync(outDir, { recursive: true });
    const filename = `${slug.replace(/\//g, "-")}-hero.webp`;
    const outPath = resolve(outDir, filename);
    await sharp(buf).resize({ width: 1920, withoutEnlargement: true }).webp({ quality: 80 }).toFile(outPath);

    // Synchronous mutation + save — no `await` between read and write, so this
    // is safe even with concurrent callers (Node's event loop won't interleave it).
    manifest[slug] = `/assets/heroes/${slug}/${filename}`;
    altTags[slug] = alt;
    saveJson(MANIFEST_PATH, manifest);
    saveJson(ALTTAGS_PATH, altTags);

    counters.done++;
    console.log(`[${counters.done}/${total}] OK: ${slug}`);

    if (counters.done % 50 === 0) {
      writeFileSync(resolve(BATCH_MARKER_DIR, `batch-${counters.done}.done`), new Date().toISOString());
      console.log(`>>> BATCH MARKER: ${counters.done} images complete <<<`);
    }
  } catch (e) {
    counters.failed++;
    console.error(`FAILED: ${slug} — ${e.message}`);
  }
}

async function runPool(items, worker, concurrency) {
  let index = 0;
  async function runNext() {
    while (index < items.length) {
      const i = index++;
      await worker(items[i]);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, runNext));
}

async function main() {
  const missing = loadJson(MISSING_PATH);
  console.log(`Loaded ${missing.length} missing slugs — running with concurrency=${CONCURRENCY}`);

  let manifest = loadJson(MANIFEST_PATH);
  let altTags = loadJson(ALTTAGS_PATH);
  const counters = { done: 0, failed: 0 };

  await runPool(missing, (slug) => processSlug(slug, manifest, altTags, counters, missing.length), CONCURRENCY);

  writeFileSync(resolve(BATCH_MARKER_DIR, `batch-final.done`), new Date().toISOString());
  console.log(`\nDone. ${counters.done} generated, ${counters.failed} failed.`);
}

main();
