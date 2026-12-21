import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const wrapperDir = path.resolve(scriptDir, '..');
const publicDir = path.resolve(wrapperDir, '..', 'public');
const assetsDir = path.resolve(wrapperDir, 'assets');

fs.mkdirSync(assetsDir, { recursive: true });

const copyRequired = (srcName, destName) => {
  const src = path.join(publicDir, srcName);
  const dest = path.join(assetsDir, destName);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
    console.log(`Prepared ${destName} from public/${srcName}`);
  } else {
    console.warn(`Warning: missing public/${srcName}`);
  }
};

copyRequired('pwa-512x512.png', 'icon-only.png');
copyRequired('pwa-maskable-512x512.png', 'icon-foreground.png');
copyRequired('splash-screen.jpg', 'splash.jpg');
copyRequired('splash-screen.jpg', 'splash-dark.jpg');

const requestedPlatform = (
  process.env.CAP_ASSETS_PLATFORM ||
  (process.argv.includes('--android') ? 'android' : process.argv.includes('--ios') ? 'ios' : 'all')
)
  .trim()
  .toLowerCase();
const includeAndroid = requestedPlatform === 'all' || requestedPlatform === 'android';
const includeIos = requestedPlatform === 'all' || requestedPlatform === 'ios';

const hasAndroid = includeAndroid && fs.existsSync(path.join(wrapperDir, 'android'));
const hasIos = includeIos && fs.existsSync(path.join(wrapperDir, 'ios'));
const platformFlags = [
  hasAndroid ? '--android' : '',
  hasIos ? '--ios' : '',
]
  .filter(Boolean)
  .join(' ');

if (platformFlags) {
  console.log(`Generating native icons and splash screens (${platformFlags}) via @capacitor/assets...`);
  try {
    execSync(
      `npx capacitor-assets generate ${platformFlags} --iconBackgroundColor "#04145E" --iconBackgroundColorDark "#04145E" --splashBackgroundColor "#04145E" --splashBackgroundColorDark "#04145E"`,
      { cwd: wrapperDir, stdio: 'inherit' }
    );
  } catch (err) {
    console.error(
      `Error: @capacitor/assets failed while generating (${platformFlags}) resources: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    process.exit(1);
  }

  if (hasAndroid) {
    const anydpiDir = path.join(wrapperDir, 'android/app/src/main/res/mipmap-anydpi-v26');
    const valuesDir = path.join(wrapperDir, 'android/app/src/main/res/values');
    fs.mkdirSync(anydpiDir, { recursive: true });
    fs.mkdirSync(valuesDir, { recursive: true });
    fs.writeFileSync(
      path.join(valuesDir, 'ic_launcher_background.xml'),
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#04145E</color>\n</resources>\n`
    );
    const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background" />\n    <foreground>\n        <inset android:drawable="@mipmap/ic_launcher_foreground" android:inset="16.7%" />\n    </foreground>\n</adaptive-icon>\n`;
    fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml);
    fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml);

    // Compress oversized generated splash PNGs so the APK stays fast to download on mobile networks
    try {
      const { createRequire } = await import('node:module');
      const require = createRequire(import.meta.url);
      let sharp = null;
      for (const candidate of [
        'sharp',
        path.join(wrapperDir, 'node_modules/sharp'),
        path.join(wrapperDir, 'node_modules/@capacitor/assets/node_modules/sharp'),
      ]) {
        try {
          sharp = require(candidate);
          break;
        } catch {
          // Try next path
        }
      }
      if (sharp) {
        const resDir = path.join(wrapperDir, 'android/app/src/main/res');
        const entries = fs.readdirSync(resDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || !entry.name.startsWith('drawable')) continue;
          const splashFile = path.join(resDir, entry.name, 'splash.png');
          if (!fs.existsSync(splashFile)) continue;
          const inputBuf = fs.readFileSync(splashFile);
          const meta = await sharp(inputBuf).metadata();
          const maxDim = 1080;
          let pipeline = sharp(inputBuf);
          if ((meta.width && meta.width > maxDim) || (meta.height && meta.height > maxDim)) {
            pipeline = pipeline.resize({
              width: maxDim,
              height: maxDim,
              fit: 'inside',
              withoutEnlargement: true,
            });
          }
          const outBuf = await pipeline
            .png({ palette: true, quality: 72, compressionLevel: 9, effort: 8 })
            .toBuffer();
          if (outBuf.length < inputBuf.length) {
            fs.writeFileSync(splashFile, outBuf);
          }
        }
        console.log('Compressed Android splash screen drawables via sharp.');
      }
    } catch (compressErr) {
      console.warn('Skipping optional splash compression:', compressErr instanceof Error ? compressErr.message : compressErr);
    }
  }
} else {
  console.log(
    'Assets staged in mobile-wrapper/assets/. Run `npm run android:init` or `npm run ios:init` to generate native platform resources.'
  );
}
