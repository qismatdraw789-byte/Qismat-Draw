package app.qismatdraw.mobile;

import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private final ExecutorService updateExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean updateInProgress = new AtomicBoolean(false);
    private volatile File pendingInstallApk = null;
    private volatile boolean waitingForInstallPermission = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Clean up old downloaded update APK files whenever the app launches (including after an update)
        cleanupOldUpdateApksAsync();

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.parseColor("#04145E"));

            QismatNativeUpdaterBridge updaterBridge = new QismatNativeUpdaterBridge();
            webView.addJavascriptInterface(updaterBridge, "QismatNativeUpdater");

            boolean cacheClearedForUpgrade = clearStaleWebViewCacheIfApkUpdated(webView);

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setAllowFileAccess(true);
            settings.setAllowContentAccess(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setJavaScriptCanOpenWindowsAutomatically(true);
            settings.setSupportMultipleWindows(false);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            settings.setCacheMode(cacheClearedForUpgrade ? WebSettings.LOAD_NO_CACHE : WebSettings.LOAD_DEFAULT);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                if (url == null || url.trim().isEmpty()) return;
                String guessed = URLUtil.guessFileName(url, contentDisposition, mimetype);
                if (guessed == null || guessed.trim().isEmpty()) {
                    guessed = "QismatDraw.apk";
                }
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    updaterBridge.downloadToDownloadsFolder(url, guessed);
                }
            });

            if (cacheClearedForUpgrade) {
                webView.post(() -> {
                    webView.clearCache(true);
                    webView.reload();
                });
            }
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        if (waitingForInstallPermission && pendingInstallApk != null && pendingInstallApk.exists()) {
            waitingForInstallPermission = false;
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls()) {
                emitUpdateEvent("installing", 100, pendingInstallApk.length(), pendingInstallApk.length(), "");
                launchApkInstaller(pendingInstallApk);
            } else {
                emitUpdateEvent(
                    "permission_needed",
                    100,
                    pendingInstallApk.length(),
                    pendingInstallApk.length(),
                    "Please allow app installation from this source, then tap Install."
                );
            }
        }
    }

    @Override
    public void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    public void onStop() {
        CookieManager.getInstance().flush();
        super.onStop();
    }

    @Override
    public void onDestroy() {
        updateExecutor.shutdownNow();
        super.onDestroy();
    }

    private File getUpdatesDirectory() {
        File dir = new File(getCacheDir(), "updates");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private void cleanupOldUpdateApksSync() {
        try {
            File[] roots = new File[] {
                new File(getCacheDir(), "updates"),
                new File(getFilesDir(), "updates"),
            };
            for (File root : roots) {
                if (!root.exists() || !root.isDirectory()) continue;
                File[] children = root.listFiles();
                if (children == null) continue;
                for (File f : children) {
                    if (f != null && f.isFile()) {
                        String lower = f.getName().toLowerCase();
                        if (lower.endsWith(".apk") || lower.endsWith(".apk.part")) {
                            //noinspection ResultOfMethodCallIgnored
                            f.delete();
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            // Non-blocking cleanup
        }
    }

    private void cleanupOldUpdateApksAsync() {
        updateExecutor.execute(this::cleanupOldUpdateApksSync);
    }

    @SuppressWarnings("deprecation")
    private PackageInfo getCurrentPackageInfo() throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return getPackageManager().getPackageInfo(
                getPackageName(),
                PackageManager.PackageInfoFlags.of(0)
            );
        }
        return getPackageManager().getPackageInfo(getPackageName(), 0);
    }

    @SuppressWarnings("deprecation")
    private boolean clearStaleWebViewCacheIfApkUpdated(WebView webView) {
        try {
            PackageInfo pkgInfo = getCurrentPackageInfo();
            long vCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pkgInfo.getLongVersionCode()
                : (long) pkgInfo.versionCode;
            String vName = pkgInfo.versionName == null ? "" : pkgInfo.versionName;
            String currentSig = vCode + ":" + vName + ":" + pkgInfo.lastUpdateTime;
            SharedPreferences prefs = getSharedPreferences("qismatdraw_webview_prefs", Context.MODE_PRIVATE);
            String previousSig = prefs.getString("last_apk_build_signature", "");
            if (!currentSig.equals(previousSig)) {
                webView.clearCache(true);
                webView.clearFormData();
                prefs.edit().putString("last_apk_build_signature", currentSig).apply();
                return true;
            }
        } catch (Throwable ignored) {
            // Non-blocking fallback
        }
        return false;
    }

    private void emitUpdateEvent(
        String phase,
        int percent,
        long receivedBytes,
        long totalBytes,
        String message
    ) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final WebView webView = this.bridge.getWebView();
        try {
            JSONObject payload = new JSONObject();
            payload.put("phase", phase);
            payload.put("percent", percent);
            payload.put("receivedBytes", receivedBytes);
            payload.put("totalBytes", totalBytes);
            payload.put("message", message == null ? "" : message);
            final String js = "window.__onQismatNativeUpdateEvent && window.__onQismatNativeUpdateEvent(" + payload.toString() + ");";
            webView.post(() -> webView.evaluateJavascript(js, null));
        } catch (Throwable ignored) {
            // Ignore bridge callback failure if WebView is torn down
        }
    }

    private static boolean isAuthOrCookieInterstitialUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        String lower = rawUrl.toLowerCase();
        return lower.contains("__cookie_check")
            || lower.contains("applet-auth-bridge")
            || lower.contains("accounts.google.com")
            || lower.contains("servicelogin")
            || lower.contains("aistudio.google.com/");
    }

    private static void copyFileStream(File src, File dst) throws Exception {
        try (InputStream in = new BufferedInputStream(new FileInputStream(src));
             OutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[16384];
            int len;
            while ((len = in.read(buf)) != -1) {
                out.write(buf, 0, len);
            }
            out.flush();
        }
    }

    private void launchApkInstaller(File apkFile) {
        if (apkFile == null || !apkFile.exists()) {
            emitUpdateEvent("error", 0, 0, 0, "Downloaded APK file was not found.");
            return;
        }
        try {
            Uri apkUri = FileProvider.getUriForFile(
                this,
                getPackageName() + ".fileprovider",
                apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(installIntent);
            emitUpdateEvent("installer_launched", 100, apkFile.length(), apkFile.length(), "");
        } catch (Throwable err) {
            emitUpdateEvent(
                "error",
                0,
                0,
                0,
                err.getMessage() != null ? err.getMessage() : "Could not open Android package installer."
            );
        }
    }

    private final class QismatNativeUpdaterBridge {

        @JavascriptInterface
        public boolean isSupported() {
            return true;
        }

        @JavascriptInterface
        public String getInstalledVersionName() {
            try {
                PackageInfo pkgInfo = getCurrentPackageInfo();
                return pkgInfo.versionName == null ? "" : pkgInfo.versionName;
            } catch (Throwable err) {
                return "";
            }
        }

        @SuppressWarnings("deprecation")
        @JavascriptInterface
        public long getInstalledVersionCode() {
            try {
                PackageInfo pkgInfo = getCurrentPackageInfo();
                return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? pkgInfo.getLongVersionCode()
                    : (long) pkgInfo.versionCode;
            } catch (Throwable err) {
                return 0L;
            }
        }

        @JavascriptInterface
        public boolean cleanupUpdateFiles() {
            pendingInstallApk = null;
            waitingForInstallPermission = false;
            cleanupOldUpdateApksAsync();
            return true;
        }

        @JavascriptInterface
        public boolean triggerPendingInstall() {
            File apk = pendingInstallApk;
            if (apk == null || !apk.exists()) {
                return false;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                waitingForInstallPermission = true;
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(permIntent);
                emitUpdateEvent(
                    "permission_needed",
                    100,
                    apk.length(),
                    apk.length(),
                    "Allow installing apps from QismatDraw to complete the update."
                );
                return true;
            }
            launchApkInstaller(apk);
            return true;
        }

        private void enqueueSystemDownloadManager(String url, String filename, String cookies) {
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                throw new IllegalStateException("System DownloadManager is unavailable.");
            }
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setTitle(filename);
            req.setDescription("Saving QismatDraw mobile package");
            if (filename.toLowerCase().endsWith(".apk")) {
                req.setMimeType("application/vnd.android.package-archive");
            }
            if (cookies != null && !cookies.isEmpty()) {
                req.addRequestHeader("Cookie", cookies);
            }
            req.addRequestHeader("User-Agent", "QismatDraw-Android-Downloader/1.0");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
            dm.enqueue(req);
        }

        @JavascriptInterface
        public boolean downloadToDownloadsFolder(String rawApkUrl, String rawFilename) {
            if (rawApkUrl == null || rawApkUrl.trim().isEmpty()) {
                emitUpdateEvent("error", 0, 0, 0, "Missing APK download URL.");
                return false;
            }
            if (!updateInProgress.compareAndSet(false, true)) {
                return false;
            }

            final String cleanedName = (rawFilename == null ? "QismatDraw.apk" : rawFilename.replaceAll("[^0-9A-Za-z._-]", ""));
            final String safeFilename = cleanedName.isEmpty() ? "QismatDraw.apk" : cleanedName;
            final String startUrl = rawApkUrl.trim();

            updateExecutor.execute(() -> {
                HttpURLConnection conn = null;
                Uri mediaUri = null;
                try {
                    emitUpdateEvent("downloading", 0, 0, 0, "Saving to mobile Downloads folder...");

                    String currentUrl = startUrl;
                    CookieManager cookieManager = CookieManager.getInstance();
                    int redirects = 0;
                    while (redirects < 10) {
                        if (isAuthOrCookieInterstitialUrl(currentUrl)) {
                            emitUpdateEvent("cookie_blocked", 0, 0, 0, "Tap Open Direct Download & Install to save cleanly in Chrome.");
                            return;
                        }
                        URL parsed = URI.create(currentUrl).toURL();
                        String proto = parsed.getProtocol() == null ? "" : parsed.getProtocol().toLowerCase();
                        if (!"https".equals(proto) && !"http".equals(proto)) {
                            throw new IllegalArgumentException("Unsupported download URL protocol.");
                        }
                        conn = (HttpURLConnection) parsed.openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(20_000);
                        conn.setReadTimeout(60_000);
                        conn.setRequestMethod("GET");
                        conn.setRequestProperty("User-Agent", "QismatDraw-Android-Downloader/1.0");
                        String cookies = cookieManager.getCookie(currentUrl);
                        if (cookies != null && !cookies.isEmpty()) {
                            conn.setRequestProperty("Cookie", cookies);
                        }
                        conn.connect();

                        java.util.List<String> setCookies = conn.getHeaderFields().get("Set-Cookie");
                        if (setCookies != null) {
                            for (String sc : setCookies) {
                                if (sc != null && !sc.isEmpty()) {
                                    cookieManager.setCookie(currentUrl, sc);
                                }
                            }
                            cookieManager.flush();
                        }

                        int code = conn.getResponseCode();
                        if (
                            code == HttpURLConnection.HTTP_MOVED_PERM ||
                            code == HttpURLConnection.HTTP_MOVED_TEMP ||
                            code == HttpURLConnection.HTTP_SEE_OTHER ||
                            code == 307 ||
                            code == 308
                        ) {
                            String location = conn.getHeaderField("Location");
                            conn.disconnect();
                            conn = null;
                            if (location == null || location.isEmpty()) {
                                throw new IllegalStateException("Redirect without Location header.");
                            }
                            String resolvedLocation = parsed.toURI().resolve(location).toURL().toString();
                            if (isAuthOrCookieInterstitialUrl(location) || isAuthOrCookieInterstitialUrl(resolvedLocation)) {
                                emitUpdateEvent("cookie_blocked", 0, 0, 0, "Tap Open Direct Download & Install to save cleanly in Chrome.");
                                return;
                            }
                            currentUrl = resolvedLocation;
                            redirects++;
                            continue;
                        }
                        if (code != HttpURLConnection.HTTP_OK) {
                            if (code == 401 || code == 403) {
                                emitUpdateEvent("cookie_blocked", 0, 0, 0, "Server requires browser session verification.");
                                return;
                            }
                            throw new IllegalStateException("HTTP " + code);
                        }
                        break;
                    }

                    if (conn == null) {
                        throw new IllegalStateException("Too many redirects while downloading APK.");
                    }

                    String resolvedUrlAfterConnect = conn.getURL() != null ? conn.getURL().toString() : currentUrl;
                    String contentType = conn.getContentType() != null ? conn.getContentType().toLowerCase() : "";
                    if (
                        isAuthOrCookieInterstitialUrl(resolvedUrlAfterConnect) ||
                        contentType.contains("text/html") ||
                        contentType.contains("application/json") ||
                        contentType.contains("text/plain")
                    ) {
                        emitUpdateEvent("cookie_blocked", 0, 0, 0, "Server returned HTML instead of APK package.");
                        return;
                    }

                    // On Android 6.0 - 9 (API < 29), delegate cleanly to system DownloadManager (saves to Downloads folder)
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                        String finalUrl = currentUrl;
                        String cookies = cookieManager.getCookie(finalUrl);
                        conn.disconnect();
                        conn = null;
                        enqueueSystemDownloadManager(finalUrl, safeFilename, cookies);
                        emitUpdateEvent(
                            "saved_to_downloads",
                            100,
                            0,
                            0,
                            "Started saving " + safeFilename + " into your mobile Downloads folder."
                        );
                        return;
                    }

                    // On Android 10+ (API 29+), stream directly into MediaStore.Downloads (public Downloads folder)
                    long totalBytes = conn.getContentLengthLong();
                    ContentResolver resolver = getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeFilename);
                    values.put(MediaStore.Downloads.MIME_TYPE, "application/vnd.android.package-archive");
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    mediaUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (mediaUri == null) {
                        String finalUrl = currentUrl;
                        String cookies = cookieManager.getCookie(finalUrl);
                        conn.disconnect();
                        conn = null;
                        enqueueSystemDownloadManager(finalUrl, safeFilename, cookies);
                        emitUpdateEvent(
                            "saved_to_downloads",
                            100,
                            0,
                            0,
                            "Started saving " + safeFilename + " into your mobile Downloads folder."
                        );
                        return;
                    }

                    byte[] buffer = new byte[16384];
                    byte[] headerProbe = new byte[4];
                    int headerProbeLen = 0;
                    long receivedBytes = 0;
                    long lastEmitMs = 0;
                    boolean magicChecked = false;

                    try (
                        InputStream in = new BufferedInputStream(conn.getInputStream());
                        OutputStream out = resolver.openOutputStream(mediaUri)
                    ) {
                        if (out == null) {
                            throw new IllegalStateException("Could not open Downloads output stream.");
                        }
                        int bytesRead;
                        while ((bytesRead = in.read(buffer)) != -1) {
                            if (!magicChecked) {
                                int copyCount = Math.min(4 - headerProbeLen, bytesRead);
                                System.arraycopy(buffer, 0, headerProbe, headerProbeLen, copyCount);
                                headerProbeLen += copyCount;
                                if (headerProbeLen >= 4) {
                                    boolean isZipApk =
                                        headerProbe[0] == 0x50 &&
                                        headerProbe[1] == 0x4B &&
                                        (headerProbe[2] == 0x03 || headerProbe[2] == 0x05 || headerProbe[2] == 0x07);
                                    if (!isZipApk) {
                                        emitUpdateEvent("cookie_blocked", 0, 0, 0, "Downloaded file is not a valid APK.");
                                        resolver.delete(mediaUri, null, null);
                                        mediaUri = null;
                                        return;
                                    }
                                    magicChecked = true;
                                }
                            }
                            out.write(buffer, 0, bytesRead);
                            receivedBytes += bytesRead;

                            long now = System.currentTimeMillis();
                            if (now - lastEmitMs >= 120) {
                                lastEmitMs = now;
                                int pct = totalBytes > 0
                                    ? (int) Math.min(99, Math.round((receivedBytes * 100.0) / totalBytes))
                                    : 0;
                                emitUpdateEvent("downloading", pct, receivedBytes, Math.max(totalBytes, 0), "");
                            }
                        }
                        out.flush();
                    }

                    if (!magicChecked || receivedBytes < 50_000 || (totalBytes > 0 && receivedBytes < totalBytes)) {
                        resolver.delete(mediaUri, null, null);
                        mediaUri = null;
                        emitUpdateEvent("error", 0, receivedBytes, Math.max(totalBytes, 0), "Incomplete APK download.");
                        return;
                    }

                    ContentValues publishValues = new ContentValues();
                    publishValues.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(mediaUri, publishValues, null, null);
                    mediaUri = null;

                    emitUpdateEvent(
                        "saved_to_downloads",
                        100,
                        receivedBytes,
                        receivedBytes,
                        "Saved " + safeFilename + " to your mobile Downloads folder!"
                    );
                } catch (Throwable err) {
                    if (mediaUri != null) {
                        try {
                            getContentResolver().delete(mediaUri, null, null);
                        } catch (Throwable ignored) {
                            // Ignore cleanup error
                        }
                    }
                    emitUpdateEvent(
                        "error",
                        0,
                        0,
                        0,
                        err.getMessage() != null ? err.getMessage() : "Could not save APK to Downloads folder."
                    );
                } finally {
                    if (conn != null) {
                        conn.disconnect();
                    }
                    updateInProgress.set(false);
                }
            });

            return true;
        }

        @JavascriptInterface
        public boolean downloadAndInstall(String rawApkUrl, String rawVersion) {
            if (rawApkUrl == null || rawApkUrl.trim().isEmpty()) {
                emitUpdateEvent("error", 0, 0, 0, "Missing APK download URL.");
                return false;
            }
            if (!updateInProgress.compareAndSet(false, true)) {
                return false;
            }

            final String safeVersion = (rawVersion == null ? "latest" : rawVersion.replaceAll("[^0-9A-Za-z._-]", ""));
            final String startUrl = rawApkUrl.trim();

            updateExecutor.execute(() -> {
                HttpURLConnection conn = null;
                File partFile = null;
                try {
                    cleanupOldUpdateApksSync();
                    pendingInstallApk = null;
                    waitingForInstallPermission = false;

                    emitUpdateEvent("downloading", 0, 0, 0, "Connecting to update server...");

                    String currentUrl = startUrl;
                    CookieManager cookieManager = CookieManager.getInstance();
                    int redirects = 0;
                    while (redirects < 10) {
                        if (isAuthOrCookieInterstitialUrl(currentUrl)) {
                            emitUpdateEvent("cookie_blocked", 0, 0, 0, "Tap Open Direct Download & Install to download the update in Chrome.");
                            return;
                        }
                        URL parsed = URI.create(currentUrl).toURL();
                        String proto = parsed.getProtocol() == null ? "" : parsed.getProtocol().toLowerCase();
                        if (!"https".equals(proto) && !"http".equals(proto)) {
                            throw new IllegalArgumentException("Unsupported download URL protocol.");
                        }
                        conn = (HttpURLConnection) parsed.openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(20_000);
                        conn.setReadTimeout(60_000);
                        conn.setRequestMethod("GET");
                        conn.setRequestProperty("User-Agent", "QismatDraw-Android-Updater/1.0");
                        String cookies = cookieManager.getCookie(currentUrl);
                        if (cookies != null && !cookies.isEmpty()) {
                            conn.setRequestProperty("Cookie", cookies);
                        }
                        conn.connect();

                        java.util.List<String> setCookies = conn.getHeaderFields().get("Set-Cookie");
                        if (setCookies != null) {
                            for (String sc : setCookies) {
                                if (sc != null && !sc.isEmpty()) {
                                    cookieManager.setCookie(currentUrl, sc);
                                }
                            }
                            cookieManager.flush();
                        }

                        int code = conn.getResponseCode();
                        if (
                            code == HttpURLConnection.HTTP_MOVED_PERM ||
                            code == HttpURLConnection.HTTP_MOVED_TEMP ||
                            code == HttpURLConnection.HTTP_SEE_OTHER ||
                            code == 307 ||
                            code == 308
                        ) {
                            String location = conn.getHeaderField("Location");
                            conn.disconnect();
                            conn = null;
                            if (location == null || location.isEmpty()) {
                                throw new IllegalStateException("Redirect without Location header.");
                            }
                            String resolvedLocation = parsed.toURI().resolve(location).toURL().toString();
                            if (isAuthOrCookieInterstitialUrl(location) || isAuthOrCookieInterstitialUrl(resolvedLocation)) {
                                emitUpdateEvent("cookie_blocked", 0, 0, 0, "Tap Open Direct Download & Install to download the update in Chrome.");
                                return;
                            }
                            currentUrl = resolvedLocation;
                            redirects++;
                            continue;
                        }
                        if (code != HttpURLConnection.HTTP_OK) {
                            if (code == 401 || code == 403) {
                                emitUpdateEvent("cookie_blocked", 0, 0, 0, "Server requires browser session verification.");
                                return;
                            }
                            throw new IllegalStateException("HTTP " + code);
                        }
                        break;
                    }

                    if (conn == null) {
                        throw new IllegalStateException("Too many redirects while downloading APK.");
                    }

                    String resolvedUrlAfterConnect = conn.getURL() != null ? conn.getURL().toString() : currentUrl;
                    String contentType = conn.getContentType() != null ? conn.getContentType().toLowerCase() : "";
                    if (
                        isAuthOrCookieInterstitialUrl(resolvedUrlAfterConnect) ||
                        contentType.contains("text/html") ||
                        contentType.contains("application/json") ||
                        contentType.contains("text/plain")
                    ) {
                        emitUpdateEvent("cookie_blocked", 0, 0, 0, "Server returned HTML instead of APK package.");
                        return;
                    }

                    long totalBytes = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                        ? conn.getContentLengthLong()
                        : conn.getContentLength();
                    File updatesDir = getUpdatesDirectory();
                    String targetName = "QismatDraw-v" + (safeVersion.isEmpty() ? "latest" : safeVersion) + ".apk";
                    partFile = new File(updatesDir, targetName + ".part");
                    File finalFile = new File(updatesDir, targetName);
                    if (finalFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        finalFile.delete();
                    }

                    byte[] buffer = new byte[16384];
                    byte[] headerProbe = new byte[4];
                    int headerProbeLen = 0;
                    long receivedBytes = 0;
                    long lastEmitMs = 0;
                    boolean magicChecked = false;

                    try (
                        InputStream in = new BufferedInputStream(conn.getInputStream());
                        FileOutputStream out = new FileOutputStream(partFile)
                    ) {
                        int bytesRead;
                        while ((bytesRead = in.read(buffer)) != -1) {
                            if (!magicChecked) {
                                int copyCount = Math.min(4 - headerProbeLen, bytesRead);
                                System.arraycopy(buffer, 0, headerProbe, headerProbeLen, copyCount);
                                headerProbeLen += copyCount;
                                if (headerProbeLen >= 4) {
                                    boolean isZipApk =
                                        headerProbe[0] == 0x50 &&
                                        headerProbe[1] == 0x4B &&
                                        (headerProbe[2] == 0x03 || headerProbe[2] == 0x05 || headerProbe[2] == 0x07);
                                    if (!isZipApk) {
                                        emitUpdateEvent("cookie_blocked", 0, 0, 0, "Downloaded file is not a valid APK.");
                                        return;
                                    }
                                    magicChecked = true;
                                }
                            }
                            out.write(buffer, 0, bytesRead);
                            receivedBytes += bytesRead;

                            long now = System.currentTimeMillis();
                            if (now - lastEmitMs >= 120) {
                                lastEmitMs = now;
                                int pct = totalBytes > 0
                                    ? (int) Math.min(99, Math.round((receivedBytes * 100.0) / totalBytes))
                                    : 0;
                                emitUpdateEvent("downloading", pct, receivedBytes, Math.max(totalBytes, 0), "");
                            }
                        }
                        out.flush();
                    }

                    if (!magicChecked || receivedBytes < 50_000 || (totalBytes > 0 && receivedBytes < totalBytes)) {
                        emitUpdateEvent("error", 0, receivedBytes, Math.max(totalBytes, 0), "Incomplete APK download.");
                        return;
                    }

                    if (!partFile.renameTo(finalFile)) {
                        copyFileStream(partFile, finalFile);
                        //noinspection ResultOfMethodCallIgnored
                        partFile.delete();
                    }

                    pendingInstallApk = finalFile;
                    emitUpdateEvent("installing", 100, receivedBytes, receivedBytes, "Opening Android installer...");

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                        waitingForInstallPermission = true;
                        runOnUiThread(() -> {
                            Intent permIntent = new Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getPackageName())
                            );
                            permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(permIntent);
                        });
                        emitUpdateEvent(
                            "permission_needed",
                            100,
                            receivedBytes,
                            receivedBytes,
                            "Enable \"Allow from this source\" to finish installing the update."
                        );
                        return;
                    }

                    runOnUiThread(() -> launchApkInstaller(finalFile));
                } catch (Throwable err) {
                    emitUpdateEvent(
                        "error",
                        0,
                        0,
                        0,
                        err.getMessage() != null ? err.getMessage() : "Update download failed."
                    );
                } finally {
                    if (partFile != null && partFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        partFile.delete();
                    }
                    if (conn != null) {
                        conn.disconnect();
                    }
                    updateInProgress.set(false);
                }
            });

            return true;
        }
    }
}
