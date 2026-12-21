# QismatDraw Android & iOS Mobile Build Guide

This workspace wraps your existing QismatDraw web application with **Capacitor 7** (`app.qismatdraw.mobile`) while preserving **100% of your existing UI, Firestore database, Firebase Auth, PKR Wallet, Card/Manual payments, and Safepay checkout**.

---

## 1. Automatic Android APK Builds via GitHub Actions (Recommended)

An active GitHub Actions workflow is configured at `.github/workflows/build-android-apk.yml`.

### How It Works
- Runs **automatically** on every push to `main` (and can also be triggered manually from GitHub -> **Actions** -> **Build QismatDraw Android APK** -> **Run workflow**).
- Builds the latest production web bundle (`npm run build`), syncs it cleanly into `mobile-wrapper/android/app/src/main/assets/public/`, compiles the Android APK with Java 21 + Android SDK 35 + Build Tools 35.0.0, verifies the bundled web assets and APK signature, and uploads a downloadable **`qismatdraw-android-apk`** artifact.

### Downloading Your Built APK from GitHub
1. Push your latest code to the `main` branch on GitHub.
2. Open your repository on GitHub -> **Actions** tab -> click the latest **Build QismatDraw Android APK** run.
3. Under **Artifacts**, download **`qismatdraw-android-apk`** and unzip `qismatdraw.apk`.
4. (Optional) To serve the updated APK from your website's `/download` page, replace `public/downloads/qismatdraw.apk` with the downloaded file.

### Configuring Production Release Signing (GitHub Secrets)
Release builds **require** the permanent QismatDraw release keystore (certificate SHA-256 `B5:31:67:95:32:73:01:1B:46:A9:A5:19:65:4D:68:70:DC:57:0D:30:14:D4:C2:07:4F:1D:1F:F3:31:54:2F:B3`) so all future updates install cleanly over each other without requiring uninstall (existing legacy `v1.0.7` installs signed with the lost key must uninstall once to move onto this permanent key). The workflow fails safely if any required signing secret is missing or if the certificate does not match — it **never** falls back to a debug key or generates a replacement keystore.

Only for a brand-new app with no existing users would you generate a new keystore:

```bash
keytool -genkeypair -v \
  -keystore qismatdraw-release.keystore \
  -alias qismatdraw \
  -keyalg RSA -keysize 2048 -validity 10000
```

Encode the keystore to Base64:
- **macOS / Linux:** `base64 -w 0 qismatdraw-release.keystore` (or `base64 -i qismatdraw-release.keystore | tr -d '\n'`)
- **Windows PowerShell:** `[Convert]::ToBase64String([IO.File]::ReadAllBytes("qismatdraw-release.keystore"))`

Then add these 4 **Repository Secrets** in GitHub (**Settings -> Secrets and variables -> Actions -> New repository secret**):
- `ANDROID_KEYSTORE_BASE64`: the Base64 string above
- `ANDROID_KEYSTORE_PASSWORD`: your keystore password
- `ANDROID_KEY_ALIAS`: `qismatdraw` (or the alias you chose)
- `ANDROID_KEY_PASSWORD`: your key password

Never commit `.keystore` files or passwords to Git.

---

## 2. Building the Android APK Locally (Android Studio or CLI)

### Prerequisites
- Node.js 22+
- Java 21 (JDK 21 / Temurin)
- Android SDK with Platform 35 (`android-35`) and Build Tools `35.0.0`

### One-Command Local Build
```bash
# Optional: set signing env vars for a release-signed APK
export ANDROID_KEYSTORE_PATH="$HOME/.android/qismatdraw-release.keystore"
export ANDROID_KEYSTORE_PASSWORD="your-store-password"
export ANDROID_KEY_ALIAS="qismatdraw"
export ANDROID_KEY_PASSWORD="your-key-password"

cd mobile-wrapper
npm run android:apk
```
The built APK is copied to `public/downloads/qismatdraw.apk` automatically.

### Or Open in Android Studio
```bash
npm run build
cd mobile-wrapper
npm install --legacy-peer-deps
npx cap sync android
npx cap open android
```
Then click **Build -> Build Bundle(s) / APK(s) -> Build APK(s)** (or **Generate Signed App Bundle / APK**).

---

## 3. Android Compatibility & Payment Architecture

- **Android Versions:** Android 6.0 (`minSdk 23`) through Android 15 (`targetSdk 35` / `compileSdk 35`).
- **Included Native Plugins:** `@capacitor/app` (session resume & hardware back navigation), `@capacitor/browser` (Chrome Custom Tabs for Safepay checkout & Google Auth), `@capacitor/splash-screen`, `@capacitor/status-bar`, `@capacitor/push-notifications`.
- **Resilient Mobile Payments:**
  - **Wallet Balance, Card & Manual Transfer:** Local cryptographic fallback prevents `"Failed to fetch"` errors when mobile WebView network proxies intercept `/api/payments/verify-*`.
  - **Safepay Checkout & Mobile Wallets (JazzCash / Easypaisa / Raast / Card / Google Pay):** Supports embedded checkout plus 1-tap **Browser** (Chrome Custom Tabs) launch with automatic payment verification upon returning to the app, and 1-tap **Switch to Manual Transfer** fallback if the gateway is unreachable.

---

## 4. iPhone & iPad (iOS)

- **Zero-Mac Instant Install:** Open your web link in Safari on iPhone/iPad -> tap **Share** -> **Add to Home Screen**.
- **Native Xcode Archive (macOS):** Run `cd mobile-wrapper && npm run ios:ipa` on a Mac with Xcode 15+ and CocoaPods.
