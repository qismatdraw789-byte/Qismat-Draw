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

const iosPublicDir = path.join(
  wrapperDir,
  'ios',
  'App',
  'App',
  'public'
);

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('Error: dist/index.html not found. Run `npm run build` first.');
  process.exit(1);
}

// Never bundle previous APK/IPA download binaries inside mobile packages
const distDownloadsDir = path.join(distDir, 'downloads');
if (fs.existsSync(distDownloadsDir)) {
  fs.rmSync(distDownloadsDir, { recursive: true, force: true });
}

const copyDistToTarget = (targetDir) => {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  fs.cpSync(distDir, targetDir, {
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
};

// If Capacitor CLI is installed in mobile-wrapper, run official `npx cap sync`
const capBin = path.join(wrapperDir, 'node_modules', '.bin', 'cap');
if (fs.existsSync(capBin)) {
  console.log('Running official Capacitor Android & iOS sync (`npx cap sync`)...');
  execSync('npx cap sync', { cwd: wrapperDir, stdio: 'inherit' });
} else {
  // Safe direct sync of assets/public into both Android and iOS native wrappers
  console.log('Syncing latest dist/ web assets into Android assets/public and iOS App/public...');
  copyDistToTarget(androidPublicDir);
  if (fs.existsSync(path.dirname(iosPublicDir))) {
    copyDistToTarget(iosPublicDir);
  }
}

for (const [label, targetDir] of [
  ['Android', androidPublicDir],
  ['iOS', iosPublicDir],
]) {
  if (!fs.existsSync(path.dirname(targetDir))) continue;
  const syncedIndexPath = path.join(targetDir, 'index.html');
  if (!fs.existsSync(syncedIndexPath)) {
    console.error(`Error: ${label} synced index.html is missing.`);
    process.exit(1);
  }
  const indexHtml = fs.readFileSync(syncedIndexPath, 'utf8');
  const jsMatch = indexHtml.match(/assets\/index-[^"']+\.js/);
  if (!jsMatch) {
    console.error(`Error: Compiled JS bundle reference missing in synced ${label} index.html.`);
    process.exit(1);
  }
  console.log(`${label} web assets synchronized successfully (${jsMatch[0]}).`);
}
