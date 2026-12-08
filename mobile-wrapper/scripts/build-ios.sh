#!/usr/bin/env bash
set -euo pipefail

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Error: Compiling and signing an iOS .ipa requires macOS with Apple Xcode, CocoaPods, and Apple signing credentials."
  echo "The complete Capacitor iOS Xcode project is ready in mobile-wrapper/ios/App."
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WRAPPER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$WRAPPER_DIR/.." && pwd)"

cd "$WRAPPER_DIR"

if [ ! -d "node_modules" ]; then
  mkdir -p node_modules
  npm install --legacy-peer-deps
fi

(cd "$ROOT_DIR" && npm run build)

if [ ! -d "ios" ]; then
  npx cap add ios
fi

node scripts/prepare-assets.mjs
rm -rf "$ROOT_DIR/dist/downloads"
npx cap sync ios

echo "Building Xcode release archive for direct IPA export..."
cd "$WRAPPER_DIR/ios/App"
pod install

xcodebuild \
  -workspace App.xcworkspace \
  -scheme App \
  -configuration Release \
  -archivePath "$WRAPPER_DIR/ios/build/QismatDraw.xcarchive" \
  archive

if [ -f "$WRAPPER_DIR/ios-templates/ExportOptions.plist" ]; then
  xcodebuild \
    -exportArchive \
    -archivePath "$WRAPPER_DIR/ios/build/QismatDraw.xcarchive" \
    -exportPath "$WRAPPER_DIR/ios/build/ipa" \
    -exportOptionsPlist "$WRAPPER_DIR/ios-templates/ExportOptions.plist"

  IPA_OUT="$(find "$WRAPPER_DIR/ios/build/ipa" -name '*.ipa' | head -n 1 || true)"
  if [ -n "$IPA_OUT" ] && [ -f "$IPA_OUT" ]; then
    mkdir -p "$ROOT_DIR/public/downloads"
    cp "$IPA_OUT" "$ROOT_DIR/public/downloads/qismatdraw.ipa"
    echo "Signed IPA copied to: $ROOT_DIR/public/downloads/qismatdraw.ipa"
  fi
else
  echo "Archive created at $WRAPPER_DIR/ios/build/QismatDraw.xcarchive"
  echo "Export an Ad Hoc or Development .ipa from Xcode Organizer or pass ExportOptions.plist."
fi
