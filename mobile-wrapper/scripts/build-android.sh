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

RESOLVED_VERSION="${ANDROID_VERSION_NAME:-${VITE_MOBILE_APP_VERSION:-1.0.9}}"
RESOLVED_VERSION="${RESOLVED_VERSION#v}"
RESOLVED_VERSION="${RESOLVED_VERSION#V}"
export ANDROID_VERSION_NAME="$RESOLVED_VERSION"
export VITE_MOBILE_APP_VERSION="$RESOLVED_VERSION"
export ANDROID_VERSION_CODE="${ANDROID_VERSION_CODE:-10009}"

if ! command -v java >/dev/null 2>&1; then
  echo "Error: Java 21 (JDK 21) is required to compile Android APK/AAB binaries."
  exit 1
fi

echo "Building web assets in root (version $RESOLVED_VERSION)..."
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

APK_OUT=""
AAB_OUT=""

EXPECTED_CERT_SHA256="b53167953273011b46a9a519654d6870dc570d3014d4c2074f1d1ff331542fb3"

if [ "$MODE" = "debug" ]; then
  echo "Building Debug APK..."
  ./gradlew :app:assembleDebug --no-daemon --max-workers=2
  APK_OUT="$WRAPPER_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
elif [ "$MODE" = "aab" ]; then
  echo "Building Release App Bundle (AAB)..."
  ./gradlew :app:bundleRelease --no-daemon --max-workers=2
  AAB_OUT="$WRAPPER_DIR/android/app/build/outputs/bundle/release/app-release.aab"
elif [ "$MODE" = "all" ]; then
  echo "Building Release APK and App Bundle (AAB)..."
  ./gradlew :app:assembleRelease :app:bundleRelease --no-daemon --max-workers=2
  APK_OUT="$WRAPPER_DIR/android/app/build/outputs/apk/release/app-release.apk"
  AAB_OUT="$WRAPPER_DIR/android/app/build/outputs/bundle/release/app-release.aab"
else
  echo "Building Release APK..."
  ./gradlew :app:assembleRelease --no-daemon --max-workers=2
  APK_OUT="$WRAPPER_DIR/android/app/build/outputs/apk/release/app-release.apk"
fi

if [ -n "$APK_OUT" ]; then
  if [ ! -f "$APK_OUT" ]; then
    echo "Error: Signed APK not found at $APK_OUT. Unsigned/debug fallback is disabled."
    exit 1
  fi

  if [ "$MODE" != "debug" ]; then
    APKSIGNER="$(command -v apksigner || true)"
    if [ -z "$APKSIGNER" ] && [ -n "${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}" ]; then
      APKSIGNER="$(find "${ANDROID_SDK_ROOT:-$ANDROID_HOME}/build-tools" -name apksigner -type f 2>/dev/null | sort -V | tail -n 1 || true)"
    fi
    if [ -z "$APKSIGNER" ]; then
      echo "Error: apksigner is required to verify the release APK certificate before publishing."
      exit 1
    fi
    CERT_OUT="$("$APKSIGNER" verify --print-certs "$APK_OUT")"
    echo "$CERT_OUT"
    ACTUAL_SHA="$(echo "$CERT_OUT" | grep -i 'SHA-256 digest:' | head -n 1 | awk '{print tolower($NF)}' | tr -d ':')"
    if [ "$ACTUAL_SHA" != "$EXPECTED_CERT_SHA256" ]; then
      echo "Error: APK signing certificate SHA-256 mismatch! Expected $EXPECTED_CERT_SHA256, got ${ACTUAL_SHA:-empty}."
      exit 1
    fi
  fi

  mkdir -p "$ROOT_DIR/public/downloads"
  cp "$APK_OUT" "$ROOT_DIR/public/downloads/qismatdraw.apk"
  echo "APK copied to: $ROOT_DIR/public/downloads/qismatdraw.apk"
  if command -v unzip >/dev/null 2>&1; then
    echo "Verifying bundled web assets inside APK:"
    DIST_JS="$(grep -oE 'assets/index-[^"'\'']+\.js' "$ROOT_DIR/dist/index.html" | head -n 1 || true)"
    BUNDLED_JS="$(unzip -l "$ROOT_DIR/public/downloads/qismatdraw.apk" | grep -oE 'assets/public/assets/index-[^[:space:]]+\.js' | head -n 1 || true)"
    echo "dist JS: $DIST_JS | APK JS: $BUNDLED_JS"
    test -n "$DIST_JS" && test -n "$BUNDLED_JS"
  fi
fi

if [ -n "$AAB_OUT" ]; then
  if [ -f "$AAB_OUT" ]; then
    mkdir -p "$ROOT_DIR/public/downloads"
    cp "$AAB_OUT" "$ROOT_DIR/public/downloads/qismatdraw.aab"
    echo "AAB copied to: $ROOT_DIR/public/downloads/qismatdraw.aab"
  else
    echo "Expected AAB not found at $AAB_OUT"
    exit 1
  fi
fi
