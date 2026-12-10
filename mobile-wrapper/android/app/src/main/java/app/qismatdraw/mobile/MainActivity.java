package app.qismatdraw.mobile;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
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
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            webView.addJavascriptInterface(new QismatNativeUpdaterBridge(), "QismatNativeUpdater");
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
                    int redirects = 0;
                    while (redirects < 6) {
                        URL parsed = new URL(currentUrl);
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
                        conn.connect();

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
                            if (location.toLowerCase().contains("__cookie_check")) {
                                emitUpdateEvent("cookie_blocked", 0, 0, 0, "Preview cookie check prevented direct APK download.");
                                return;
                            }
                            currentUrl = new URL(parsed, location).toString();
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

                    String contentType = conn.getContentType() != null ? conn.getContentType().toLowerCase() : "";
                    if (
                        contentType.contains("text/html") ||
                        contentType.contains("application/json") ||
                        contentType.contains("text/plain")
                    ) {
                        emitUpdateEvent("cookie_blocked", 0, 0, 0, "Server returned HTML instead of APK package.");
                        return;
                    }

                    long totalBytes = conn.getContentLengthLong();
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
                        throw new IllegalStateException("Could not finalize downloaded APK file.");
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
