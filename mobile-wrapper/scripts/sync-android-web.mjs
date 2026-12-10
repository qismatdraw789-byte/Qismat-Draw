import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const wrapperDir = path.resolve(scriptDir, '..');
const rootDir = path.resolve(wrapperDir, '..');
const distDir = path.join(rootDir, 'dist');
const androidPublicDir = path.join(
  wrapperDir,
  'android',
  'app',
  'src',
  'main',
  'assets',
  'public'
);

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('Error: dist/index.html not found. Run `npm run build` first.');
  process.exit(1);
}

// Never bundle previous APK/IPA download binaries inside the new Android APK
const distDownloadsDir = path.join(distDir, 'downloads');
if (fs.existsSync(distDownloadsDir)) {
  fs.rmSync(distDownloadsDir, { recursive: true, force: true });
}

// If Capacitor CLI is installed in mobile-wrapper, run official `npx cap sync android`
const capBin = path.join(wrapperDir, 'node_modules', '.bin', 'cap');
if (fs.existsSync(capBin)) {
  console.log('Running official Capacitor Android sync (`npx cap sync android`)...');
  execSync('npx cap sync android', { cwd: wrapperDir, stdio: 'inherit' });
} else {
  // Safe direct sync of ONLY assets/public without touching Android native files
  console.log('Syncing latest dist/ web assets into Android assets/public...');
  fs.rmSync(androidPublicDir, { recursive: true, force: true });
  fs.mkdirSync(androidPublicDir, { recursive: true });
  fs.cpSync(distDir, androidPublicDir, {
    recursive: true,
    filter: (src) => {
      if (src.includes(`${path.sep}downloads${path.sep}`) || src.endsWith(`${path.sep}downloads`)) {
        return false;
      }
      if (
        src.includes(`${path.sep}aistudio${path.sep}`) &&
        /^Screenshot_/i.test(path.basename(src))
      ) {
        return false;
      }
      return true;
    },
  });
}

// Verify index.html and compiled JS bundle exist in Android assets
const syncedIndexPath = path.join(androidPublicDir, 'index.html');
if (!fs.existsSync(syncedIndexPath)) {
  console.error('Error: Android synced index.html is missing.');
  process.exit(1);
}
const indexHtml = fs.readFileSync(syncedIndexPath, 'utf8');
const jsMatch = indexHtml.match(/assets\/index-[^"']+\.js/);
if (!jsMatch) {
  console.error('Error: Compiled JS bundle reference missing in synced Android index.html.');
  process.exit(1);
}

console.log(`Android web assets synchronized successfully (${jsMatch[0]}).`);
