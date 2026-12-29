// scripts/generate-android-icons.js
// Generates crisp Android launcher icons & dark splash screens from public/icons/icon-512x512.png
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const SRC_ICON = path.join(ROOT, 'public', 'icons', 'icon-512x512.png');
const RES_DIR = path.join(ROOT, 'android-app', 'android', 'app', 'src', 'main', 'res');

const MIPMAPS = [
  { dir: 'mipmap-mdpi', icon: 48, fg: 108 },
  { dir: 'mipmap-hdpi', icon: 72, fg: 162 },
  { dir: 'mipmap-xhdpi', icon: 96, fg: 216 },
  { dir: 'mipmap-xxhdpi', icon: 144, fg: 324 },
  { dir: 'mipmap-xxxhdpi', icon: 192, fg: 432 },
];

const SPLASHES = [
  { dir: 'drawable', w: 480, h: 800 },
  { dir: 'drawable-port-mdpi', w: 320, h: 480 },
  { dir: 'drawable-port-hdpi', w: 480, h: 800 },
  { dir: 'drawable-port-xhdpi', w: 720, h: 1280 },
  { dir: 'drawable-port-xxhdpi', w: 960, h: 1600 },
  { dir: 'drawable-port-xxxhdpi', w: 1280, h: 1920 },
  { dir: 'drawable-land-mdpi', w: 480, h: 320 },
  { dir: 'drawable-land-hdpi', w: 800, h: 480 },
  { dir: 'drawable-land-xhdpi', w: 1280, h: 720 },
  { dir: 'drawable-land-xxhdpi', w: 1600, h: 960 },
  { dir: 'drawable-land-xxxhdpi', w: 1920, h: 1280 },
];

async function main() {
  if (!fs.existsSync(SRC_ICON)) {
    console.warn('[Icons] Source icon not found:', SRC_ICON);
    return;
  }

  for (const m of MIPMAPS) {
    const outDir = path.join(RES_DIR, m.dir);
    fs.mkdirSync(outDir, { recursive: true });
    await sharp(SRC_ICON).resize(m.icon, m.icon).png().toFile(path.join(outDir, 'ic_launcher.png'));
    await sharp(SRC_ICON).resize(m.icon, m.icon).png().toFile(path.join(outDir, 'ic_launcher_round.png'));

    const pad = Math.round(m.fg * 0.18);
    const inner = m.fg - pad * 2;
    const fgBuf = await sharp(SRC_ICON).resize(inner, inner).png().toBuffer();
    await sharp({
      create: { width: m.fg, height: m.fg, channels: 4, background: { r: 5, g: 5, b: 8, alpha: 0 } },
    })
      .composite([{ input: fgBuf, top: pad, left: pad }])
      .png()
      .toFile(path.join(outDir, 'ic_launcher_foreground.png'));
  }

  // Dark #050508 background for adaptive icon
  const valuesDir = path.join(RES_DIR, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });
  fs.writeFileSync(
    path.join(valuesDir, 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#050508</color>\n</resources>\n`
  );

  for (const s of SPLASHES) {
    const outDir = path.join(RES_DIR, s.dir);
    fs.mkdirSync(outDir, { recursive: true });
    const logoSize = Math.round(Math.min(s.w, s.h) * 0.28);
    const logoBuf = await sharp(SRC_ICON).resize(logoSize, logoSize).png().toBuffer();
    await sharp({
      create: { width: s.w, height: s.h, channels: 4, background: { r: 5, g: 5, b: 8, alpha: 1 } },
    })
      .composite([{ input: logoBuf, gravity: 'center' }])
      .png()
      .toFile(path.join(outDir, 'splash.png'));
  }

  console.log('[Icons] Generated all Android mipmap icons and splash screens.');
}

main().catch((err) => {
  console.error('[Icons] Error:', err);
  process.exit(1);
});
