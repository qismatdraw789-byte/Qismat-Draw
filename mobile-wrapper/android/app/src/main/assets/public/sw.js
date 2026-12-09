/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-7d3ee283'], (function (workbox) { 'use strict';

  importScripts("/push-sw-handler.js");
  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "splash-screen.jpg",
    "revision": "5396ebb27acd44fd8ddfcb0337bf36a5"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "2aeaabaadc880599328ab17aa06dd7be"
  }, {
    "url": "pwa-512x512.png",
    "revision": "a7d86c78b76e6e887daef665f4688e76"
  }, {
    "url": "pwa-192x192.png",
    "revision": "0f571baa969d434591b70e18b0fdc1c8"
  }, {
    "url": "push-sw-handler.js",
    "revision": "f463acc39892cf8aca760233c0939279"
  }, {
    "url": "og-preview.jpg",
    "revision": "8462aceac5ca564785b79d36f45a1a50"
  }, {
    "url": "favicon.ico",
    "revision": "7e19fc5e102c8591dcf84e32506736a8"
  }, {
    "url": "favicon-48x48.png",
    "revision": "5c8ae632c6df5ba5047ef3bef9d40458"
  }, {
    "url": "favicon-32x32.png",
    "revision": "f8bd1a11a13a96652628d53a65df9893"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "94edde7972207ca38c4c26d58806ca61"
  }, {
    "url": "src/assets/images/qismatdraw_splash_screen_1796568047946.jpg",
    "revision": "5396ebb27acd44fd8ddfcb0337bf36a5"
  }, {
    "url": "src/assets/images/prize_solar_home_system_1794929358294.jpg",
    "revision": "aa2e0b3ebd8f81cfbaf3942380a45769"
  }, {
    "url": "src/assets/images/prize_gold_bullion_1794929357398.jpg",
    "revision": "f9b6ce3377d76f9d83efdd143abfec61"
  }, {
    "url": "src/assets/images/prize_flagship_tech_1794929358209.jpg",
    "revision": "4fbb12cbe0ccbcec1f6d27ad062d434d"
  }, {
    "url": "src/assets/images/prize_electric_sedan_1794929357116.jpg",
    "revision": "57a872caec800c4952c78ea479e63976"
  }, {
    "url": "src/assets/images/hero_luxury_draw_showcase_1794929357817.jpg",
    "revision": "c0bd6a4cd44583af98617425deec7fe5"
  }, {
    "url": "assets/index-DOX6L6sS.css",
    "revision": null
  }, {
    "url": "assets/index-CbYDLMz7.js",
    "revision": null
  }, {
    "url": "assets/download-ios.png",
    "revision": null
  }, {
    "url": "assets/download-android.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_c7c5b456_2_5f90c2ec.jpg",
    "revision": null
  }, {
    "url": "assets/aistudio/image_948eb58e_5563b284.jpg",
    "revision": null
  }, {
    "url": "assets/aistudio/image_8697492d__1__63d59c36.jpg",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-152237_4424c225.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-145648_2_eaeea319.jpg",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-092536_155f01a5.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-082655_f0d1b1a8.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-081515_f5f2fca7.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-080401_1e3effc9.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-080337_8492d77d.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-072603_4a1a2537.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-072545_198c31f4.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-071756_235b3516.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-071707_0dd8aece.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261209-070710_6029fc2e.png",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "94edde7972207ca38c4c26d58806ca61"
  }, {
    "url": "favicon-32x32.png",
    "revision": "f8bd1a11a13a96652628d53a65df9893"
  }, {
    "url": "favicon-48x48.png",
    "revision": "5c8ae632c6df5ba5047ef3bef9d40458"
  }, {
    "url": "favicon.ico",
    "revision": "7e19fc5e102c8591dcf84e32506736a8"
  }, {
    "url": "push-sw-handler.js",
    "revision": "f463acc39892cf8aca760233c0939279"
  }, {
    "url": "pwa-192x192.png",
    "revision": "0f571baa969d434591b70e18b0fdc1c8"
  }, {
    "url": "pwa-512x512.png",
    "revision": "a7d86c78b76e6e887daef665f4688e76"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "2aeaabaadc880599328ab17aa06dd7be"
  }, {
    "url": "splash-screen.jpg",
    "revision": "5396ebb27acd44fd8ddfcb0337bf36a5"
  }, {
    "url": "manifest.webmanifest",
    "revision": "070309797127e168a5d6779781c86a8c"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
