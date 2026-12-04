/**
 * One-off PageSpeed fix (Oct 2026): the homepage requests several hero-sized
 * source images (1089-1920px wide) for UI elements that only ever render at
 * a few hundred CSS px (marquee tiles, the hero banner on mobile). Generates
 * right-sized copies alongside the originals — the originals stay untouched
 * since they're also used full-size on their own style/guide pages.
 *
 * Usage: node scripts/optimize-homepage-images.mjs
 */
import sharp from "sharp";
import { mkdirSync, existsSync } from "fs";
import { resolve, join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const PUBLIC = join(ROOT, "public");

const MARQUEE_THUMB_DIR = join(PUBLIC, "assets/marquee-thumbs");
mkdirSync(MARQUEE_THUMB_DIR, { recursive: true });

// Marquee tiles render at max 300x220 (desktop) / 220x165 (mobile).
// 480px wide covers 2x retina at the largest box with headroom.
const MARQUEE_SOURCES = [
  "assets/heroes/styles/luxury-reading/styles-luxury-reading-hero.webp",
  "assets/guides/wren-kitchen-install/stage-09-worktops.webp",
  "assets/heroes/styles/luxury-ascot/styles-luxury-ascot-hero.webp",
  "assets/heroes/styles/luxury-maidenhead/styles-luxury-maidenhead-hero.webp",
  "assets/heroes/styles/luxury-newbury/styles-luxury-newbury-hero.webp",
  "assets/heroes/styles/luxury-slough/styles-luxury-slough-hero.webp",
  "assets/guides/wren-kitchen-install/stage-12-finished.webp",
  "assets/heroes/styles/luxury-wokingham/styles-luxury-wokingham-hero.webp",
  "assets/heroes/styles/luxury-bracknell/styles-luxury-bracknell-hero.webp",
  "assets/heroes/styles/luxury-tile-hill/styles-luxury-tile-hill-hero.webp",
  "assets/heroes/styles/luxury-wyken/styles-luxury-wyken-hero.webp",
  "assets/heroes/styles/luxury-windsor/styles-luxury-windsor-hero.webp",
  "assets/heroes/styles/luxury-meriden/styles-luxury-meriden-hero.webp",
  "assets/heroes/styles/luxury-walsgrave/styles-luxury-walsgrave-hero.webp",
  "assets/heroes/styles/luxury-coundon/styles-luxury-coundon-hero.webp",
];

async function buildMarqueeThumbs() {
  for (const rel of MARQUEE_SOURCES) {
    const src = join(PUBLIC, rel);
    if (!existsSync(src)) {
      console.warn(`[skip] missing source: ${rel}`);
      continue;
    }
    const base = rel.split("/").pop().replace(/\.webp$/, "");
    const out = join(MARQUEE_THUMB_DIR, `${base}-thumb.webp`);
    await sharp(src).resize({ width: 480 }).webp({ quality: 78 }).toFile(out);
    console.log(`[marquee] ${rel} -> assets/marquee-thumbs/${base}-thumb.webp`);
  }
}

async function buildHeroHomeVariant() {
  const src = join(PUBLIC, "assets/hero-home.webp");
  const out = join(PUBLIC, "assets/hero-home-mobile.webp");
  // Mobile hero-right panel renders full-viewport-width x 260-320px tall
  // (max ~740 CSS px wide at 2x DPR on a 360-412px phone). Desktop keeps the
  // full 1536w original since it fills ~50% of a wide container there.
  await sharp(src).resize({ width: 760 }).webp({ quality: 80 }).toFile(out);
  console.log("[hero-home] generated assets/hero-home-mobile.webp (760w)");
}

async function upscaleLogo() {
  const src = join(PUBLIC, "assets/logo.png");
  const meta = await sharp(src).metadata();
  console.log(`[logo] current: ${meta.width}x${meta.height}`);
  if (meta.width >= 256) {
    console.log("[logo] already >=256px, skipping");
    return;
  }
  const buf = await sharp(src)
    .resize({ width: 256, height: 256, kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer();
  await sharp(buf).toFile(src);
  console.log("[logo] upscaled to 256x256 (kept filename/path, only callers are small 32-120px displays)");
}

await buildMarqueeThumbs();
await buildHeroHomeVariant();
await upscaleLogo();
console.log("Done.");
