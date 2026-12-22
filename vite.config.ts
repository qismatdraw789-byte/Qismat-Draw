import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';

const configDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(async ({ command }) => {
  let packageJsonVersion = '1.0.9';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(configDir, 'package.json'), 'utf8')) as {
      version?: string;
    };
    const cleaned = String(pkg?.version || '').trim().replace(/^v/i, '');
    if (cleaned) packageJsonVersion = cleaned;
  } catch {
    // Keep default 1.0.9
  }
  const mobileAppVersion =
    (process.env.VITE_MOBILE_APP_VERSION || process.env.ANDROID_VERSION_NAME || packageJsonVersion)
      .trim()
      .replace(/^v/i, '') || packageJsonVersion;
  const appBuildId =
    (process.env.VITE_APP_BUILD_ID || '').trim() ||
    `${mobileAppVersion}-${Date.now()}`;
  const pwaPlugins =
    command === 'build'
      ? [
          (await import('vite-plugin-pwa')).VitePWA({
            registerType: 'autoUpdate',
            includeAssets: [
                'favicon.ico',
                'favicon-32x32.png',
                'favicon-48x48.png',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'splash-screen.jpg',
          'push-sw-handler.js',
        ],
        manifest: {
          id: '/',
          name: 'QismatDraw — Verified PKR Lucky Draws',
          short_name: 'QismatDraw',
          description:
            'Transparent online prize ticket selling and cryptographically auditable live lucky draw platform.',
          theme_color: '#0B227A',
          background_color: '#04145E',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
          prefer_related_applications: false,
          related_applications: [
            {
              platform: 'webapp',
              url: 'https://qismatdraw.ai.studio/manifest.webmanifest',
            },
            {
              platform: 'play',
              id: 'app.qismatdraw.mobile',
              url: 'https://play.google.com/store/apps/details?id=app.qismatdraw.mobile',
            },
          ],
          icons: [
            {
              src: '/favicon-48x48.png',
              sizes: '48x48',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          importScripts: ['/push-sw-handler.js'],
          globPatterns: ['**/*.{js,css,ico,png,jpg,svg,woff,woff2}'],
          globIgnores: ['assets/aistudio/Screenshot_*', 'downloads/**'],
          navigateFallback: null,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
            devOptions: {
              enabled: false,
            },
          }),
        ]
      : [
          {
            name: 'dev-pwa-register-stub',
            resolveId(id: string) {
              if (id === 'virtual:pwa-register') return '\0virtual:pwa-register';
            },
            load(id: string) {
              if (id === '\0virtual:pwa-register') {
                return 'export function registerSW() { return () => Promise.resolve(); }';
              }
            },
          },
        ];

  return {
    plugins: [
      react(),
      tailwindcss(),
      ...pwaPlugins,
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build' as const,
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(configDir, 'dist');
          const srcAssets = path.resolve(configDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          // Server serves native installers from public/downloads directly;
          // never keep them in dist/downloads so Capacitor never bundles APK/IPA inside itself.
          const distDownloads = path.resolve(distDir, 'downloads');
          if (fs.existsSync(distDownloads)) {
            fs.rmSync(distDownloads, {recursive: true, force: true});
          }
          // Prune unreferenced AI Studio chat screenshots from dist/ so PWA and APK stay lean.
          const distAistudio = path.resolve(distDir, 'assets', 'aistudio');
          if (fs.existsSync(distAistudio)) {
            for (const entry of fs.readdirSync(distAistudio)) {
              if (/^Screenshot_/i.test(entry)) {
                fs.rmSync(path.join(distAistudio, entry), {force: true});
              }
            }
          }
          if (fs.existsSync(distDir)) {
            fs.writeFileSync(
              path.join(distDir, 'app-version.json'),
              JSON.stringify(
                {
                  version: mobileAppVersion,
                  buildId: appBuildId,
                  builtAt: new Date().toISOString(),
                },
                null,
                2
              ),
              'utf8'
            );
          }
        },
      },
    ],
    define: {
      'import.meta.env.VITE_APP_BUILD_ID': JSON.stringify(appBuildId),
      'import.meta.env.VITE_MOBILE_APP_VERSION': JSON.stringify(mobileAppVersion),
    },
    optimizeDeps: {
      entries: ['index.html', 'src/App.tsx', 'src/components/*.tsx'],
      include: [
        'react',
        'react-dom',
        'lucide-react',
        'motion/react',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
        'firebase/functions',
      ],
    },
    build: {
      target: ['es2020', 'chrome80', 'safari14'],
      rolldownOptions: {
        output: {
          manualChunks(id: string) {
            if (
              id.includes('node_modules/@firebase/firestore') ||
              id.includes('node_modules/firebase/firestore') ||
              id.includes('node_modules/@firebase/webchannel-wrapper') ||
              id.includes('node_modules/re2js')
            ) {
              return 'vendor-firestore';
            }
            if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/lucide-react') || id.includes('node_modules/motion')) {
              return 'vendor-ui';
            }
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(configDir, '.'),
      },
    },
    server: {
      // Allow AI Studio preview/shared hosts (ais-dev- / ais-pre-) and custom domains
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch:
        process.env.DISABLE_HMR === 'true'
          ? null
          : { ignored: ['**/mobile-wrapper/**', '**/public/downloads/**'] },
    },
  };
});
