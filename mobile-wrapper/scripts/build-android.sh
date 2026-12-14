#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-apk}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WRAPPER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$WRAPPER_DIR/.." && pwd)"

if [ -z "${ANDROID_HOME:-}" ] && [ -d "/opt/android-sdk" ]; then
  export ANDROID_HOME="/opt/android-sdk"
  export ANDROID_SDK_ROOT="/opt/android-sdk"
fi

cd "$WRAPPER_DIR"

if [ ! -d "node_modules" ]; then
  echo "Installing Capacitor dependencies..."
  mkdir -p node_modules
  npm install --legacy-peer-deps
fi

echo "Building web assets in root..."
rm -rf "$ROOT_DIR/dist" "$WRAPPER_DIR/android/app/src/main/assets/public"
(cd "$ROOT_DIR" && npm run build)

if [ ! -d "android" ]; then
  echo "Adding Capacitor Android project..."
  npx cap add android
fi

node scripts/prepare-assets.mjs
rm -rf "$ROOT_DIR/dist/downloads"
npx cap sync android
rm -f "$WRAPPER_DIR/android/app/src/main/assets/public/sw.js" \
  "$WRAPPER_DIR/android/app/src/main/assets/public/workbox-"*.js \
  "$WRAPPER_DIR/android/app/src/main/assets/public/registerSW.js"

cd "$WRAPPER_DIR/android"
chmod +x ./gradlew

if [ "$MODE" = "debug" ]; then
  echo "Building Debug APK..."
  ./gradlew :app:assembleDebug --no-daemon --max-workers=2
  APK_OUT="$WRAPPER_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
else
  echo "Building Release APK..."
  ./gradlew :app:assembleRelease --no-daemon --max-workers=2
  APK_OUT="$WRAPPER_DIR/android/app/build/outputs/apk/release/app-release.apk"
  if [ ! -f "$APK_OUT" ]; then
    APK_OUT="$WRAPPER_DIR/android/app/build/outputs/apk/release/app-release-unsigned.apk"
  fi
fi

if [ -f "$APK_OUT" ]; then
  mkdir -p "$ROOT_DIR/public/downloads"
  cp "$APK_OUT" "$ROOT_DIR/public/downloads/qismatdraw.apk"
  echo "APK copied to: $ROOT_DIR/public/downloads/qismatdraw.apk"
  if command -v unzip >/dev/null 2>&1; then
    echo "Verifying bundled web assets inside APK:"
    unzip -l "$ROOT_DIR/public/downloads/qismatdraw.apk" | grep "assets/public/index.html" || true
  fi
else
  echo "Expected APK not found at $APK_OUT"
  exit 1
fi
