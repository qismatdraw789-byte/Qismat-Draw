package app.qismatdraw.mobile;

import android.Manifest;
import android.app.DownloadManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final int REQ_CODE_POST_NOTIFICATIONS = 7092;
    private static final String ACTION_INSTALL_STATUS = "app.qismatdraw.mobile.INSTALL_STATUS";
    private static final String PUSH_CHANNEL_ID = "qismatdraw_alerts";
    private static final String THEME_PREFS_NAME = "qismatdraw_native_theme";
    private static final String THEME_PREFS_KEY_JSON = "theme_json";
    private static final String THEME_PREFS_KEY_API_URL = "appearance_api_url";
    private static final String THEME_PREFS_KEY_FIRESTORE_URL = "firestore_rest_url";

    private final ExecutorService updateExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean updateInProgress = new AtomicBoolean(false);
    private final AtomicBoolean themeSyncInProgress = new AtomicBoolean(false);
    private volatile File pendingInstallApk = null;
    private volatile boolean waitingForInstallPermission = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Clean up old downloaded update APK files whenever the app launches (including after an update)
        cleanupOldUpdateApksAsync();

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();

            QismatNativeUpdaterBridge updaterBridge = new QismatNativeUpdaterBridge();
            webView.addJavascriptInterface(updaterBridge, "QismatNativeUpdater");
            applyCachedNativeTheme();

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
        applyCachedNativeTheme();
        dispatchNativeResumeToWebView();
        fetchLatestThemeFromServerAsync();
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
    @SuppressWarnings("deprecation")
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent == null || !ACTION_INSTALL_STATUS.equals(intent.getAction())) {
            return;
        }
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, Integer.MIN_VALUE);
        String statusMessage = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirmIntent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                : intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirmIntent != null) {
                try {
                    confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(confirmIntent);
                    File apk = pendingInstallApk;
                    long sz = (apk != null && apk.exists()) ? apk.length() : 0L;
                    emitUpdateEvent("installer_launched", 100, sz, sz, "");
                } catch (Throwable err) {
                    File apk = pendingInstallApk;
                    if (apk != null && apk.exists()) {
                        launchApkInstallerViaFileProvider(apk);
                    } else {
                        emitUpdateEvent("error", 0, 0, 0, "Could not open Android update confirmation dialog.");
                    }
                }
            }
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            File apk = pendingInstallApk;
            long sz = (apk != null && apk.exists()) ? apk.length() : 0L;
            emitUpdateEvent("installer_launched", 100, sz, sz, "Update installed successfully.");
        } else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            emitUpdateEvent("error", 0, 0, 0, "Update installation was cancelled.");
        } else if (status != Integer.MIN_VALUE) {
            File apk = pendingInstallApk;
            if (status == PackageInstaller.STATUS_FAILURE_INVALID && apk != null && apk.exists()) {
                launchApkInstallerViaFileProvider(apk);
                return;
            }
            String friendly = (statusMessage != null && !statusMessage.trim().isEmpty())
                ? "Android installer error: " + statusMessage.trim()
                : "Android could not complete the update installation (code " + status + ").";
            emitUpdateEvent("error", 0, 0, 0, friendly);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CODE_POST_NOTIFICATIONS) {
            boolean granted = grantResults != null
                && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            emitNativePushPermissionResult(granted ? "granted" : "denied");
        }
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel existing = nm.getNotificationChannel(PUSH_CHANNEL_ID);
            if (existing == null) {
                NotificationChannel channel = new NotificationChannel(
                    PUSH_CHANNEL_ID,
                    "QismatDraw Alerts",
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("Live draw reminders, ticket confirmations, winner announcements, and app updates");
                channel.enableLights(true);
                channel.enableVibration(true);
                nm.createNotificationChannel(channel);
            }
        }
    }

    private String resolveNativeNotificationPermissionState() {
        boolean notificationsEnabled = NotificationManagerCompat.from(this).areNotificationsEnabled();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            int perm = ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS);
            if (perm == PackageManager.PERMISSION_GRANTED && notificationsEnabled) {
                return "granted";
            }
            if (!notificationsEnabled && perm == PackageManager.PERMISSION_GRANTED) {
                return "denied";
            }
            SharedPreferences prefs = getSharedPreferences("qismatdraw_push_prefs", Context.MODE_PRIVATE);
            boolean promptedBefore = prefs.getBoolean("prompted_post_notifications", false);
            if (promptedBefore && !ActivityCompat.shouldShowRequestPermissionRationale(this, Manifest.permission.POST_NOTIFICATIONS)) {
                return "denied";
            }
            return "default";
        }
        return notificationsEnabled ? "granted" : "denied";
    }

    private void emitNativePushPermissionResult(String state) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final WebView webView = this.bridge.getWebView();
        final String safeState = "granted".equals(state) ? "granted" : "denied".equals(state) ? "denied" : "default";
        final String js = "window.__onQismatNativePushPermissionResult && window.__onQismatNativePushPermissionResult("
            + JSONObject.quote(safeState) + ");";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private int resolveAndroidAttrColor(int attrResId) {
        try {
            TypedValue tv = new TypedValue();
            if (getTheme().resolveAttribute(attrResId, tv, true)) {
                if (tv.resourceId != 0) {
                    return ContextCompat.getColor(this, tv.resourceId);
                }
                return tv.data;
            }
        } catch (Throwable ignored) {
            // Fall through to transparent
        }
        return Color.TRANSPARENT;
    }

    private static Integer parseOptionalHexColor(String rawHex) {
        if (rawHex == null) return null;
        String trimmed = rawHex.trim();
        if (!trimmed.matches("^#[0-9A-Fa-f]{6}$")) return null;
        try {
            return Color.parseColor(trimmed.toUpperCase(Locale.US));
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static boolean isLightColorInt(int color) {
        double luminance = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) / 255.0;
        return luminance > 0.68;
    }

    private static String darkenHexColorString(String hex, double amount) {
        Integer parsed = parseOptionalHexColor(hex);
        if (parsed == null) return "";
        double factor = Math.max(0.0, Math.min(1.0, 1.0 - amount));
        int r = Math.max(0, Math.min(255, (int) Math.round(Color.red(parsed) * factor)));
        int g = Math.max(0, Math.min(255, (int) Math.round(Color.green(parsed) * factor)));
        int b = Math.max(0, Math.min(255, (int) Math.round(Color.blue(parsed) * factor)));
        return String.format(Locale.US, "#%02X%02X%02X", r, g, b);
    }

    private void applyCachedNativeTheme() {
        try {
            SharedPreferences prefs = getSharedPreferences(THEME_PREFS_NAME, Context.MODE_PRIVATE);
            String cachedJson = prefs.getString(THEME_PREFS_KEY_JSON, "");
            if (cachedJson != null && !cachedJson.trim().isEmpty()) {
                applyNativeThemeFromJson(cachedJson);
                return;
            }
            if (this.bridge != null && this.bridge.getWebView() != null) {
                int fallbackBg = resolveAndroidAttrColor(android.R.attr.colorBackground);
                this.bridge.getWebView().setBackgroundColor(fallbackBg);
            }
        } catch (Throwable ignored) {
            // Non-blocking theme application
        }
    }

    private void applyNativeThemeFromJson(String themeJson) {
        if (themeJson == null || themeJson.trim().isEmpty()) return;
        try {
            JSONObject json = new JSONObject(themeJson);
            final Integer surfaceColor = parseOptionalHexColor(json.optString("surfaceColor", ""));
            final Integer brandDeepColor = parseOptionalHexColor(json.optString("brandDeepBg", ""));
            Integer statusBarCandidate = parseOptionalHexColor(json.optString("statusBarColor", ""));
            if (statusBarCandidate == null) {
                statusBarCandidate = parseOptionalHexColor(json.optString("buyButtonColor", ""));
            }
            final Integer statusBarColor = statusBarCandidate;
            final boolean statusBarIsLight = json.has("statusBarIsLight")
                ? json.optBoolean("statusBarIsLight", false)
                : (statusBarColor != null && isLightColorInt(statusBarColor));

            runOnUiThread(() -> {
                try {
                    if (this.bridge != null && this.bridge.getWebView() != null) {
                        int bgColor = surfaceColor != null
                            ? surfaceColor
                            : (brandDeepColor != null ? brandDeepColor : resolveAndroidAttrColor(android.R.attr.colorBackground));
                        this.bridge.getWebView().setBackgroundColor(bgColor);
                    }
                    Window window = getWindow();
                    if (window != null) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                        if (statusBarColor != null) {
                            window.setStatusBarColor(statusBarColor);
                        }
                        if (surfaceColor != null) {
                            window.setNavigationBarColor(surfaceColor);
                        }
                        WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(
                            window,
                            window.getDecorView()
                        );
                        controller.setAppearanceLightStatusBars(statusBarIsLight);
                        if (surfaceColor != null) {
                            controller.setAppearanceLightNavigationBars(isLightColorInt(surfaceColor));
                        }
                    }
                } catch (Throwable ignored) {
                    // Non-blocking UI thread theme sync
                }
            });
        } catch (Throwable ignored) {
            // Ignore malformed theme JSON
        }
    }

    private void dispatchNativeResumeToWebView() {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final WebView webView = this.bridge.getWebView();
        final String js = "window.__onQismatNativeAppResume && window.__onQismatNativeAppResume();";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void dispatchNativeThemeSyncedToWebView(String themeJson) {
        if (this.bridge == null || this.bridge.getWebView() == null || themeJson == null || themeJson.isEmpty()) return;
        final WebView webView = this.bridge.getWebView();
        final String js = "window.__onQismatNativeThemeSynced && window.__onQismatNativeThemeSynced("
            + JSONObject.quote(themeJson) + ");";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private String fetchJsonStringSync(String urlStr) {
        if (urlStr == null || !urlStr.startsWith("https://")) return null;
        HttpURLConnection conn = null;
        try {
            URL url = URI.create(urlStr).toURL();
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(8_000);
            conn.setReadTimeout(8_000);
            conn.setUseCaches(false);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Cache-Control", "no-store");
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) return null;
            String contentType = conn.getContentType() != null ? conn.getContentType().toLowerCase(Locale.US) : "";
            if (contentType.contains("text/html")) return null;
            try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
            )) {
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) {
                    sb.append(line);
                }
                return sb.toString();
            }
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static final String[] THEME_STRING_KEYS = new String[] {
        "ticketPriceColor",
        "buyButtonColor",
        "textColor",
        "ticketPriceFontFamily",
        "ticketPriceFontWeight",
        "ticketPriceSize",
        "appFontStyle",
        "appFontScale",
        "appFontWeight",
    };

    private static final String[] THEME_NUMBER_KEYS = new String[] {
        "headingFontSizePx",
        "subtitleFontSizePx",
        "paragraphFontSizePx",
        "buttonFontSizePx",
        "buttonPriceTextSizePx",
        "labelFontSizePx",
        "navFontSizePx",
        "lineHeight",
        "letterSpacingEm",
        "mobileFontScale",
        "tabletFontScale",
        "themeRevision",
    };

    private static String readFirestoreStringField(JSONObject fields, String key) {
        if (fields == null) return "";
        JSONObject field = fields.optJSONObject(key);
        return field == null ? "" : field.optString("stringValue", "");
    }

    private static Boolean readFirestoreBoolField(JSONObject fields, String key) {
        if (fields == null) return null;
        JSONObject field = fields.optJSONObject(key);
        if (field == null || !field.has("booleanValue")) return null;
        return field.optBoolean("booleanValue", false);
    }

    private static Double readFirestoreNumberField(JSONObject fields, String key) {
        if (fields == null) return null;
        JSONObject field = fields.optJSONObject(key);
        if (field == null) return null;
        if (field.has("doubleValue")) {
            double v = field.optDouble("doubleValue", Double.NaN);
            return (!Double.isNaN(v) && !Double.isInfinite(v)) ? v : null;
        }
        if (field.has("integerValue")) {
            try {
                return Double.parseDouble(field.optString("integerValue", "").trim());
            } catch (Throwable ignored) {
                return null;
            }
        }
        return null;
    }

    private static long parseIsoTimestampMs(String rawIso) {
        if (rawIso == null || rawIso.trim().isEmpty()) return 0L;
        String cleaned = rawIso.trim();
        try {
            // Trim fractional seconds to milliseconds if present (e.g. .123456789Z -> .123Z)
            if (cleaned.endsWith("Z")) {
                String noZ = cleaned.substring(0, cleaned.length() - 1);
                int dotIdx = noZ.indexOf('.');
                if (dotIdx >= 0) {
                    String frac = noZ.substring(dotIdx + 1);
                    if (frac.length() > 3) frac = frac.substring(0, 3);
                    while (frac.length() < 3) frac = frac + "0";
                    SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                    sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                    Date d = sdf.parse(noZ.substring(0, dotIdx) + "." + frac + "Z");
                    return d != null ? d.getTime() : 0L;
                } else {
                    SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
                    sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                    Date d = sdf.parse(cleaned);
                    return d != null ? d.getTime() : 0L;
                }
            }
        } catch (Throwable ignored) {
            return 0L;
        }
        return 0L;
    }

    private static long extractRevisionMs(JSONObject obj) {
        if (obj == null) return 0L;
        long updatedAt = obj.optLong("updatedAtMs", 0L);
        long revision = obj.optLong("themeRevision", 0L);
        return Math.max(updatedAt, revision);
    }

    private static JSONObject enrichDerivedNativeThemeFields(JSONObject target) {
        if (target == null) return new JSONObject();
        try {
            String btnHex = target.optString("buyButtonColor", "").trim().toUpperCase(Locale.US);
            String incomingStatusBar = target.optString("statusBarColor", "").trim().toUpperCase(Locale.US);
            String statusBarHex = parseOptionalHexColor(incomingStatusBar) != null
                ? incomingStatusBar
                : (parseOptionalHexColor(btnHex) != null ? btnHex : "");
            if (!statusBarHex.isEmpty()) {
                target.put("statusBarColor", statusBarHex);
                Integer parsedStatusBar = parseOptionalHexColor(statusBarHex);
                if (parsedStatusBar != null) {
                    target.put("statusBarIsLight", isLightColorInt(parsedStatusBar));
                }
            }
            String incomingDeep = target.optString("brandDeepBg", "").trim().toUpperCase(Locale.US);
            if (parseOptionalHexColor(incomingDeep) != null) {
                target.put("brandDeepBg", incomingDeep);
            } else if (parseOptionalHexColor(btnHex) != null) {
                String deep = darkenHexColorString(btnHex, 0.56);
                if (!deep.isEmpty()) target.put("brandDeepBg", deep);
            }
            target.put("cacheSchemaVersion", 2);
        } catch (Throwable ignored) {
            // Non-blocking enrichment
        }
        return target;
    }

    private static JSONObject copyNormalizedThemeObject(JSONObject source) {
        JSONObject out = new JSONObject();
        if (source == null) return out;
        try {
            for (String k : THEME_STRING_KEYS) {
                if (source.has(k)) {
                    String val = source.optString(k, "").trim();
                    if (!val.isEmpty()) out.put(k, val);
                }
            }
            if (source.has("ticketPriceItalic")) {
                out.put("ticketPriceItalic", source.optBoolean("ticketPriceItalic", false));
            }
            for (String k : THEME_NUMBER_KEYS) {
                if (source.has(k)) {
                    double v = source.optDouble(k, Double.NaN);
                    if (!Double.isNaN(v) && !Double.isInfinite(v)) {
                        if ("themeRevision".equals(k)) {
                            out.put(k, Math.round(v));
                        } else {
                            out.put(k, v);
                        }
                    }
                }
            }
            long updatedMs = extractRevisionMs(source);
            if (updatedMs > 0L) {
                out.put("updatedAtMs", updatedMs);
                if (!out.has("themeRevision") || out.optLong("themeRevision", 0L) < updatedMs) {
                    out.put("themeRevision", updatedMs);
                }
            }
            if (source.has("surfaceColor")) {
                String surf = source.optString("surfaceColor", "").trim();
                if (parseOptionalHexColor(surf) != null) out.put("surfaceColor", surf.toUpperCase(Locale.US));
            }
            enrichDerivedNativeThemeFields(out);
        } catch (Throwable ignored) {
            // Return partially populated object
        }
        return out;
    }

    private void clearWebViewCacheOnUiThread() {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final WebView webView = this.bridge.getWebView();
        runOnUiThread(() -> {
            try {
                webView.clearCache(true);
            } catch (Throwable ignored) {
                // Non-blocking cache clear
            }
        });
    }

    private void fetchLatestThemeFromServerAsync() {
        if (!themeSyncInProgress.compareAndSet(false, true)) return;
        updateExecutor.execute(() -> {
            try {
                SharedPreferences prefs = getSharedPreferences(THEME_PREFS_NAME, Context.MODE_PRIVATE);
                String apiUrl = prefs.getString(THEME_PREFS_KEY_API_URL, "");
                String firestoreUrl = prefs.getString(THEME_PREFS_KEY_FIRESTORE_URL, "");
                String cachedJson = prefs.getString(THEME_PREFS_KEY_JSON, "");
                JSONObject existing = (cachedJson != null && !cachedJson.isEmpty())
                    ? new JSONObject(cachedJson)
                    : new JSONObject();
                long existingRev = extractRevisionMs(existing);

                JSONObject apiCandidate = null;
                if (apiUrl != null && !apiUrl.isEmpty()) {
                    String body = fetchJsonStringSync(apiUrl);
                    if (body != null && !body.isEmpty()) {
                        JSONObject payload = new JSONObject(body);
                        JSONObject appearanceObj = payload.optJSONObject("appearance");
                        if (appearanceObj != null) {
                            long payloadUpdatedMs = Math.max(
                                payload.optLong("updatedAtMs", 0L),
                                payload.optLong("themeRevision", 0L)
                            );
                            if (extractRevisionMs(appearanceObj) < payloadUpdatedMs) {
                                appearanceObj.put("updatedAtMs", payloadUpdatedMs);
                            }
                            apiCandidate = copyNormalizedThemeObject(appearanceObj);
                        }
                    }
                }

                JSONObject firestoreCandidate = null;
                if (firestoreUrl != null && !firestoreUrl.isEmpty()) {
                    String body = fetchJsonStringSync(firestoreUrl);
                    if (body != null && !body.isEmpty()) {
                        JSONObject doc = new JSONObject(body);
                        JSONObject fields = doc.optJSONObject("fields");
                        if (fields != null) {
                            JSONObject parsed = new JSONObject();
                            for (String k : THEME_STRING_KEYS) {
                                String val = readFirestoreStringField(fields, k);
                                if (!val.isEmpty()) parsed.put(k, val);
                            }
                            Boolean italicVal = readFirestoreBoolField(fields, "ticketPriceItalic");
                            if (italicVal != null) {
                                parsed.put("ticketPriceItalic", italicVal);
                            }
                            for (String k : THEME_NUMBER_KEYS) {
                                Double numVal = readFirestoreNumberField(fields, k);
                                if (numVal != null && !Double.isNaN(numVal) && !Double.isInfinite(numVal)) {
                                    if ("themeRevision".equals(k)) {
                                        parsed.put(k, Math.round(numVal));
                                    } else {
                                        parsed.put(k, numVal);
                                    }
                                }
                            }
                            long tsMs = parseIsoTimestampMs(doc.optString("updateTime", ""));
                            JSONObject updatedField = fields.optJSONObject("updatedAt");
                            if (updatedField != null && updatedField.has("timestampValue")) {
                                long fieldMs = parseIsoTimestampMs(updatedField.optString("timestampValue", ""));
                                if (fieldMs > tsMs) tsMs = fieldMs;
                            }
                            long docRev = Math.max(tsMs, parsed.optLong("themeRevision", 0L));
                            if (docRev > 0L) {
                                parsed.put("updatedAtMs", docRev);
                                if (!parsed.has("themeRevision") || parsed.optLong("themeRevision", 0L) < docRev) {
                                    parsed.put("themeRevision", docRev);
                                }
                            }
                            firestoreCandidate = copyNormalizedThemeObject(parsed);
                        }
                    }
                }

                JSONObject remote = null;
                if (apiCandidate != null && firestoreCandidate != null) {
                    remote = extractRevisionMs(firestoreCandidate) >= extractRevisionMs(apiCandidate)
                        ? firestoreCandidate
                        : apiCandidate;
                } else {
                    remote = firestoreCandidate != null ? firestoreCandidate : apiCandidate;
                }

                if (remote != null) {
                    long remoteRev = extractRevisionMs(remote);
                    boolean isNewerRevision = remoteRev > existingRev;
                    // Replace stale cache when server/Firestore is at least as new (or has no existing cache)
                    if (existingRev == 0L || remoteRev >= existingRev) {
                        JSONObject nextObj = copyNormalizedThemeObject(remote);
                        String nextJson = nextObj.toString();
                        boolean changed = !nextJson.equals(cachedJson);
                        prefs.edit().putString(THEME_PREFS_KEY_JSON, nextJson).apply();
                        if (isNewerRevision || changed) {
                            clearWebViewCacheOnUiThread();
                        }
                        applyNativeThemeFromJson(nextJson);
                        dispatchNativeThemeSyncedToWebView(nextJson);
                    }
                }
            } catch (Throwable ignored) {
                // Non-blocking background sync
            } finally {
                themeSyncInProgress.set(false);
            }
        });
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

    private static boolean isGithubOrCdnUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        try {
            String host = URI.create(rawUrl.trim()).getHost();
            if (host == null) return false;
            String lower = host.toLowerCase(Locale.US);
            return lower.equals("github.com")
                || lower.endsWith(".github.com")
                || lower.endsWith(".githubusercontent.com");
        } catch (Throwable ignored) {
            return false;
        }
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

    @SuppressWarnings("deprecation")
    private Set<String> extractCertSha256Digests(PackageInfo pkgInfo) {
        Set<String> digests = new HashSet<>();
        if (pkgInfo == null) return digests;
        try {
            Signature[] sigs = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && pkgInfo.signingInfo != null) {
                SigningInfo signingInfo = pkgInfo.signingInfo;
                sigs = signingInfo.hasMultipleSigners()
                    ? signingInfo.getApkContentsSigners()
                    : signingInfo.getSigningCertificateHistory();
            }
            if ((sigs == null || sigs.length == 0) && pkgInfo.signatures != null) {
                sigs = pkgInfo.signatures;
            }
            if (sigs != null) {
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                for (Signature sig : sigs) {
                    if (sig == null) continue;
                    byte[] hash = md.digest(sig.toByteArray());
                    StringBuilder sb = new StringBuilder(hash.length * 2);
                    for (byte b : hash) {
                        sb.append(String.format(Locale.US, "%02x", b));
                    }
                    digests.add(sb.toString());
                    md.reset();
                }
            }
        } catch (Throwable ignored) {
            // Leave empty if digest extraction fails
        }
        return digests;
    }

    private boolean isVerifiedApkPackage(File apkFile) {
        return isVerifiedApkPackage(apkFile, "");
    }

    @SuppressWarnings("deprecation")
    private String getApkVerificationFailureReason(File apkFile, String expectedVersion) {
        if (apkFile == null || !apkFile.exists() || !apkFile.isFile()) {
            return "Downloaded APK file was not found.";
        }
        if (apkFile.length() < 100_000L) {
            return "Downloaded APK file is incomplete or corrupted.";
        }
        try (java.util.zip.ZipFile zipFile = new java.util.zip.ZipFile(apkFile)) {
            if (zipFile.getEntry("AndroidManifest.xml") == null) {
                return "Downloaded APK is missing AndroidManifest.xml.";
            }
            boolean hasDex = zipFile.getEntry("classes.dex") != null;
            if (!hasDex) {
                java.util.Enumeration<? extends java.util.zip.ZipEntry> entries = zipFile.entries();
                while (entries.hasMoreElements()) {
                    String name = entries.nextElement().getName();
                    if (name != null && name.startsWith("classes") && name.endsWith(".dex")) {
                        hasDex = true;
                        break;
                    }
                }
            }
            if (!hasDex) {
                return "Downloaded APK archive is incomplete (missing DEX bytecode).";
            }
        } catch (Throwable zipErr) {
            return "Downloaded APK archive is corrupted or incomplete. Please retry the update.";
        }
        try {
            PackageManager pm = getPackageManager();
            int sigFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;

            PackageInfo installedInfo = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? pm.getPackageInfo(getPackageName(), PackageManager.PackageInfoFlags.of(sigFlags))
                : pm.getPackageInfo(getPackageName(), sigFlags);

            PackageInfo archiveInfo = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? pm.getPackageArchiveInfo(apkFile.getAbsolutePath(), PackageManager.PackageInfoFlags.of(sigFlags))
                : pm.getPackageArchiveInfo(apkFile.getAbsolutePath(), sigFlags);

            if (archiveInfo == null || !getPackageName().equals(archiveInfo.packageName)) {
                return "APK package ID verification failed. Update blocked for your security.";
            }

            long installedCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? installedInfo.getLongVersionCode()
                : (long) installedInfo.versionCode;
            long archiveCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? archiveInfo.getLongVersionCode()
                : (long) archiveInfo.versionCode;
            if (archiveCode < installedCode) {
                return "APK version downgrade blocked for your security.";
            }

            if (expectedVersion != null && !expectedVersion.trim().isEmpty()) {
                String cleanExpected = expectedVersion.trim().replaceFirst("^[vV]", "");
                String archiveName = archiveInfo.versionName == null
                    ? ""
                    : archiveInfo.versionName.trim().replaceFirst("^[vV]", "");
                if (!cleanExpected.equals("latest") && !archiveName.isEmpty() && !cleanExpected.equals(archiveName) && archiveCode <= installedCode) {
                    return "APK version verification failed (expected v" + cleanExpected + ", got v" + archiveName + ").";
                }
            }

            Set<String> installedDigests = extractCertSha256Digests(installedInfo);
            Set<String> archiveDigests = extractCertSha256Digests(archiveInfo);
            if (installedDigests.isEmpty() || archiveDigests.isEmpty()) {
                return "APK signing certificate could not be read. Update blocked for your security.";
            }
            for (String digest : archiveDigests) {
                if (installedDigests.contains(digest)) {
                    return "";
                }
            }
            return "This installed app uses a legacy signing key that Android cannot upgrade in-place. Uninstall once and install the latest Qismat Draw APK — your account, tickets, and wallet stay saved safely in the cloud.";
        } catch (Throwable err) {
            return "APK package verification failed. Update blocked for your security.";
        }
    }

    private boolean isVerifiedApkPackage(File apkFile, String expectedVersion) {
        return getApkVerificationFailureReason(apkFile, expectedVersion).isEmpty();
    }

    private void launchApkInstaller(File apkFile) {
        if (apkFile == null || !apkFile.exists()) {
            emitUpdateEvent("error", 0, 0, 0, "Downloaded APK file was not found.");
            return;
        }
        String verifyError = getApkVerificationFailureReason(apkFile, "");
        if (!verifyError.isEmpty()) {
            //noinspection ResultOfMethodCallIgnored
            apkFile.delete();
            pendingInstallApk = null;
            emitUpdateEvent("error", 0, 0, 0, verifyError);
            return;
        }
        final long apkLength = apkFile.length();
        // Primary path (Android 5.0+ / API 21+): stream directly into PackageInstaller.Session.
        // This avoids FileProvider content:// URI parsing errors ("problem while parsing the package") on OEM ROMs.
        updateExecutor.execute(() -> {
            PackageInstaller packageInstaller = getPackageManager().getPackageInstaller();
            PackageInstaller.Session session = null;
            int sessionId = -1;
            try {
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                    PackageInstaller.SessionParams.MODE_FULL_INSTALL
                );
                params.setAppPackageName(getPackageName());
                if (apkLength > 0L) {
                    params.setSize(apkLength);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
                }
                sessionId = packageInstaller.createSession(params);
                session = packageInstaller.openSession(sessionId);
                try (
                    InputStream in = new BufferedInputStream(new FileInputStream(apkFile));
                    OutputStream out = session.openWrite("base.apk", 0, apkLength > 0L ? apkLength : -1L)
                ) {
                    byte[] buffer = new byte[65536];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                    }
                    session.fsync(out);
                }
                Intent callbackIntent = new Intent(MainActivity.this, MainActivity.class);
                callbackIntent.setPackage(getPackageName());
                callbackIntent.setAction(ACTION_INSTALL_STATUS);
                int pendingFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
                    : PendingIntent.FLAG_UPDATE_CURRENT;
                PendingIntent statusPendingIntent = PendingIntent.getActivity(
                    MainActivity.this,
                    sessionId,
                    callbackIntent,
                    pendingFlags
                );
                session.commit(statusPendingIntent.getIntentSender());
                session.close();
                session = null;
                emitUpdateEvent("installer_launched", 100, apkLength, apkLength, "");
            } catch (Throwable sessionErr) {
                if (session != null) {
                    try {
                        session.abandon();
                    } catch (Throwable ignored) {
                        // Ignore abandon error
                    }
                    try {
                        session.close();
                    } catch (Throwable ignored) {
                        // Ignore close error
                    }
                } else if (sessionId >= 0) {
                    try {
                        packageInstaller.abandonSession(sessionId);
                    } catch (Throwable ignored) {
                        // Ignore abandon error
                    }
                }
                // Fallback to hardened FileProvider ACTION_VIEW installer if session creation fails
                runOnUiThread(() -> launchApkInstallerViaFileProvider(apkFile));
            }
        });
    }

    private void launchApkInstallerViaFileProvider(File apkFile) {
        if (apkFile == null || !apkFile.exists()) {
            emitUpdateEvent("error", 0, 0, 0, "Downloaded APK file was not found.");
            return;
        }
        try {
            //noinspection ResultOfMethodCallIgnored
            apkFile.setReadable(true, false);
            Uri apkUri = FileProvider.getUriForFile(
                this,
                getPackageName() + ".fileprovider",
                apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.setClipData(android.content.ClipData.newRawUri("", apkUri));
            installIntent.addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION |
                Intent.FLAG_ACTIVITY_NEW_TASK |
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            try {
                java.util.List<android.content.pm.ResolveInfo> handlers = getPackageManager()
                    .queryIntentActivities(installIntent, PackageManager.MATCH_DEFAULT_ONLY);
                if (handlers != null) {
                    for (android.content.pm.ResolveInfo info : handlers) {
                        if (info != null && info.activityInfo != null && info.activityInfo.packageName != null) {
                            grantUriPermission(
                                info.activityInfo.packageName,
                                apkUri,
                                Intent.FLAG_GRANT_READ_URI_PERMISSION
                            );
                        }
                    }
                }
            } catch (Throwable ignored) {
                // Best-effort OEM URI grant; FLAG_GRANT_READ_URI_PERMISSION + ClipData remain active
            }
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
        public boolean syncThemeConfig(String themeJson) {
            if (themeJson == null || themeJson.trim().isEmpty()) return false;
            try {
                JSONObject json = new JSONObject(themeJson);
                JSONObject normalized = copyNormalizedThemeObject(json);
                SharedPreferences prefs = getSharedPreferences(THEME_PREFS_NAME, Context.MODE_PRIVATE);
                String previousJson = prefs.getString(THEME_PREFS_KEY_JSON, "");
                long prevRev = (previousJson != null && !previousJson.isEmpty())
                    ? extractRevisionMs(new JSONObject(previousJson))
                    : 0L;
                long incomingRev = extractRevisionMs(normalized);
                SharedPreferences.Editor editor = prefs.edit();
                String apiUrl = json.optString("appearanceApiUrl", "").trim();
                String firestoreUrl = json.optString("firestoreRestUrl", "").trim();
                if (apiUrl.startsWith("https://")) {
                    editor.putString(THEME_PREFS_KEY_API_URL, apiUrl);
                }
                if (firestoreUrl.startsWith("https://")) {
                    editor.putString(THEME_PREFS_KEY_FIRESTORE_URL, firestoreUrl);
                }
                if (prevRev == 0L || incomingRev >= prevRev) {
                    String nextStr = normalized.toString();
                    editor.putString(THEME_PREFS_KEY_JSON, nextStr);
                    editor.apply();
                    if (incomingRev > prevRev) {
                        clearWebViewCacheOnUiThread();
                    }
                    applyNativeThemeFromJson(nextStr);
                } else {
                    editor.apply();
                }
                return true;
            } catch (Throwable err) {
                return false;
            }
        }

        @JavascriptInterface
        public String getCachedThemeConfig() {
            try {
                SharedPreferences prefs = getSharedPreferences(THEME_PREFS_NAME, Context.MODE_PRIVATE);
                String cached = prefs.getString(THEME_PREFS_KEY_JSON, "");
                return cached == null ? "" : cached;
            } catch (Throwable err) {
                return "";
            }
        }

        @JavascriptInterface
        public String getNotificationPermissionState() {
            return resolveNativeNotificationPermissionState();
        }

        @JavascriptInterface
        public String requestNotificationPermission() {
            String current = resolveNativeNotificationPermissionState();
            if ("granted".equals(current)) {
                emitNativePushPermissionResult("granted");
                return "granted";
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                SharedPreferences prefs = getSharedPreferences("qismatdraw_push_prefs", Context.MODE_PRIVATE);
                boolean promptedBefore = prefs.getBoolean("prompted_post_notifications", false);
                if (promptedBefore && !ActivityCompat.shouldShowRequestPermissionRationale(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)) {
                    emitNativePushPermissionResult("denied");
                    return "denied";
                }
                prefs.edit().putBoolean("prompted_post_notifications", true).apply();
                runOnUiThread(() -> ActivityCompat.requestPermissions(
                    MainActivity.this,
                    new String[] { Manifest.permission.POST_NOTIFICATIONS },
                    REQ_CODE_POST_NOTIFICATIONS
                ));
                return "requested";
            }
            emitNativePushPermissionResult("denied");
            return "denied";
        }

        @JavascriptInterface
        public boolean openNotificationSettings() {
            try {
                runOnUiThread(() -> {
                    Intent intent;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    } else {
                        intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                            .setData(Uri.parse("package:" + getPackageName()));
                    }
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                });
                return true;
            } catch (Throwable err) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean showNativeNotification(String title, String body, String tag, String targetPath) {
            if (!"granted".equals(resolveNativeNotificationPermissionState())) {
                return false;
            }
            try {
                ensureNotificationChannel();
                String safeTitle = (title == null || title.trim().isEmpty()) ? "QismatDraw Alert" : title.trim();
                String safeBody = body == null ? "" : body.trim();
                Intent launchIntent = new Intent(MainActivity.this, MainActivity.class);
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                if (targetPath != null && !targetPath.trim().isEmpty()) {
                    launchIntent.putExtra("qismat_target_path", targetPath.trim());
                }
                int pendingFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                    ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                    : PendingIntent.FLAG_UPDATE_CURRENT;
                int notifId = tag != null && !tag.isEmpty()
                    ? Math.abs(tag.hashCode())
                    : (int) (System.currentTimeMillis() & 0x7fffffff);
                PendingIntent pi = PendingIntent.getActivity(MainActivity.this, notifId, launchIntent, pendingFlags);

                NotificationCompat.Builder builder = new NotificationCompat.Builder(MainActivity.this, PUSH_CHANNEL_ID)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle(safeTitle)
                    .setContentText(safeBody)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .setContentIntent(pi);

                NotificationManagerCompat.from(MainActivity.this).notify(notifId, builder.build());
                return true;
            } catch (Throwable err) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean verifyApkSignature(String filePath) {
            if (filePath == null || filePath.trim().isEmpty()) {
                return false;
            }
            return isVerifiedApkPackage(new File(filePath.trim()));
        }

        @JavascriptInterface
        public boolean isPlayStoreInstalled() {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    getPackageManager().getPackageInfo(
                        "com.android.vending",
                        PackageManager.PackageInfoFlags.of(0)
                    );
                } else {
                    getPackageManager().getPackageInfo("com.android.vending", 0);
                }
                return true;
            } catch (Throwable ignored) {
                return false;
            }
        }

        @SuppressWarnings("deprecation")
        @JavascriptInterface
        public boolean isInstalledFromPlayStore() {
            try {
                PackageManager pm = getPackageManager();
                String installer = null;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    InstallSourceInfo sourceInfo = pm.getInstallSourceInfo(getPackageName());
                    if (sourceInfo != null) {
                        installer = sourceInfo.getInstallingPackageName();
                    }
                } else {
                    installer = pm.getInstallerPackageName(getPackageName());
                }
                return "com.android.vending".equals(installer);
            } catch (Throwable ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean openPlayStorePage(String fallbackHttpsUrl) {
            String pkg = getPackageName();
            String safeHttps = (fallbackHttpsUrl != null && fallbackHttpsUrl.trim().startsWith("https://"))
                ? fallbackHttpsUrl.trim()
                : ("https://play.google.com/store/apps/details?id=" + pkg);
            try {
                Intent marketIntent = new Intent(
                    Intent.ACTION_VIEW,
                    Uri.parse("market://details?id=" + pkg)
                );
                marketIntent.setPackage("com.android.vending");
                marketIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(marketIntent);
                return true;
            } catch (Throwable ignored) {
                try {
                    Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(safeHttps));
                    browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(browserIntent);
                    return true;
                } catch (Throwable err) {
                    return false;
                }
            }
        }

        @JavascriptInterface
        public boolean startPlayInAppUpdate(boolean immediate) {
            try {
                Class<?> factoryClass = Class.forName(
                    "com.google.android.play.core.appupdate.AppUpdateManagerFactory"
                );
                Object manager = factoryClass
                    .getMethod("create", Context.class)
                    .invoke(null, MainActivity.this);
                Object task = manager.getClass().getMethod("getAppUpdateInfo").invoke(manager);

                Class<?> onSuccessListenerClass = Class.forName(
                    "com.google.android.gms.tasks.OnSuccessListener"
                );
                Object successProxy = java.lang.reflect.Proxy.newProxyInstance(
                    MainActivity.class.getClassLoader(),
                    new Class<?>[] { onSuccessListenerClass },
                    (proxy, method, args) -> {
                        if (!"onSuccess".equals(method.getName()) || args == null || args.length == 0) {
                            return null;
                        }
                        try {
                            Object info = args[0];
                            int availability = (int) info.getClass().getMethod("updateAvailability").invoke(info);
                            int updateType = immediate ? 1 : 0; // IMMEDIATE=1, FLEXIBLE=0
                            boolean allowed = (boolean) info
                                .getClass()
                                .getMethod("isUpdateTypeAllowed", int.class)
                                .invoke(info, updateType);
                            // UpdateAvailability.UPDATE_AVAILABLE == 2
                            if (availability == 2 && allowed) {
                                Class<?> appUpdateInfoClass = Class.forName(
                                    "com.google.android.play.core.appupdate.AppUpdateInfo"
                                );
                                manager
                                    .getClass()
                                    .getMethod(
                                        "startUpdateFlowForResult",
                                        appUpdateInfoClass,
                                        int.class,
                                        android.app.Activity.class,
                                        int.class
                                    )
                                    .invoke(manager, info, updateType, MainActivity.this, 7091);
                                emitUpdateEvent("play_update_started", 50, 0, 0, "Google Play update launched.");
                            } else {
                                emitUpdateEvent("play_update_unavailable", 0, 0, 0, "Google Play In-App Update not available.");
                            }
                        } catch (Throwable innerErr) {
                            emitUpdateEvent("play_update_unavailable", 0, 0, 0, "Google Play In-App Update unavailable.");
                        }
                        return null;
                    }
                );
                task.getClass().getMethod("addOnSuccessListener", onSuccessListenerClass).invoke(task, successProxy);

                Class<?> onFailureListenerClass = Class.forName(
                    "com.google.android.gms.tasks.OnFailureListener"
                );
                Object failProxy = java.lang.reflect.Proxy.newProxyInstance(
                    MainActivity.class.getClassLoader(),
                    new Class<?>[] { onFailureListenerClass },
                    (proxy, method, args) -> {
                        if ("onFailure".equals(method.getName())) {
                            emitUpdateEvent("play_update_unavailable", 0, 0, 0, "Google Play update service unavailable.");
                        }
                        return null;
                    }
                );
                task.getClass().getMethod("addOnFailureListener", onFailureListenerClass).invoke(task, failProxy);
                return true;
            } catch (Throwable err) {
                emitUpdateEvent("play_update_unavailable", 0, 0, 0, "Opening Google Play Store page.");
                return false;
            }
        }

        @JavascriptInterface
        public boolean triggerPendingInstall() {
            File apk = pendingInstallApk;
            if (apk == null || !apk.exists()) {
                return false;
            }
            String verifyError = getApkVerificationFailureReason(apk, "");
            if (!verifyError.isEmpty()) {
                //noinspection ResultOfMethodCallIgnored
                apk.delete();
                pendingInstallApk = null;
                emitUpdateEvent("error", 0, 0, 0, verifyError);
                return false;
            }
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
                    apk.length(),
                    apk.length(),
                    "Allow installing apps from QismatDraw to complete the update."
                );
                return true;
            }
            runOnUiThread(() -> launchApkInstaller(apk));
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
            if (!isGithubOrCdnUrl(url) && cookies != null && !cookies.isEmpty()) {
                req.addRequestHeader("Cookie", cookies);
            }
            req.addRequestHeader("Accept-Encoding", "identity");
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
                            emitUpdateEvent("cookie_blocked", 0, 0, 0, "Download URL redirected to a login/auth page.");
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
                        conn.setRequestProperty("Accept-Encoding", "identity");
                        String dlHost = parsed.getHost() == null ? "" : parsed.getHost().toLowerCase();
                        boolean isGithubCdnHost =
                            dlHost.equals("github.com") ||
                            dlHost.endsWith(".github.com") ||
                            dlHost.endsWith(".githubusercontent.com");
                        if (!isGithubCdnHost) {
                            String cookies = cookieManager.getCookie(currentUrl);
                            if (cookies != null && !cookies.isEmpty()) {
                                conn.setRequestProperty("Cookie", cookies);
                            }
                        }
                        conn.connect();

                        if (!isGithubCdnHost) {
                            for (java.util.Map.Entry<String, java.util.List<String>> header : conn.getHeaderFields().entrySet()) {
                                if (header.getKey() != null && "Set-Cookie".equalsIgnoreCase(header.getKey()) && header.getValue() != null) {
                                    for (String sc : header.getValue()) {
                                        if (sc != null && !sc.isEmpty()) {
                                            cookieManager.setCookie(currentUrl, sc);
                                        }
                                    }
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
                                emitUpdateEvent("cookie_blocked", 0, 0, 0, "Download URL redirected to a login/auth page.");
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

                    String contentEncoding = conn.getContentEncoding() != null ? conn.getContentEncoding().trim().toLowerCase() : "";
                    if (!contentEncoding.isEmpty() && !"identity".equals(contentEncoding)) {
                        emitUpdateEvent("error", 0, 0, 0, "Unexpected compressed APK encoding '" + contentEncoding + "'. Please retry.");
                        return;
                    }

                    // On Android 6.0 - 9 (API < 29), delegate cleanly to system DownloadManager (saves to Downloads folder)
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                        String finalUrl = currentUrl;
                        String cookies = isGithubOrCdnUrl(finalUrl) ? "" : cookieManager.getCookie(finalUrl);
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
                        String cookies = isGithubOrCdnUrl(finalUrl) ? "" : cookieManager.getCookie(finalUrl);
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

        private String computeFileSha256Hex(File file) {
            try (InputStream fis = new BufferedInputStream(new java.io.FileInputStream(file))) {
                java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
                byte[] buf = new byte[16384];
                int n;
                while ((n = fis.read(buf)) != -1) {
                    md.update(buf, 0, n);
                }
                byte[] digest = md.digest();
                StringBuilder sb = new StringBuilder(digest.length * 2);
                for (byte b : digest) {
                    sb.append(String.format("%02x", b & 0xff));
                }
                return sb.toString();
            } catch (Throwable err) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean downloadAndInstall(String rawApkUrl, String rawVersion) {
            return downloadAndInstallVerified(rawApkUrl, rawVersion, "");
        }

        @JavascriptInterface
        public boolean downloadAndInstallVerified(String rawApkUrl, String rawVersion, String rawExpectedSha256) {
            if (rawApkUrl == null || rawApkUrl.trim().isEmpty()) {
                emitUpdateEvent("error", 0, 0, 0, "Missing APK download URL.");
                return false;
            }
            if (!updateInProgress.compareAndSet(false, true)) {
                return false;
            }

            final String safeVersion = (rawVersion == null ? "latest" : rawVersion.replaceAll("[^0-9A-Za-z._-]", ""));
            final String startUrl = rawApkUrl.trim();
            final String expectedSha = rawExpectedSha256 == null ? "" : rawExpectedSha256.trim().toLowerCase();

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
                            emitUpdateEvent("cookie_blocked", 0, 0, 0, "Update URL redirected to a login/auth page.");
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
                        conn.setRequestProperty("Accept-Encoding", "identity");
                        String updHost = parsed.getHost() == null ? "" : parsed.getHost().toLowerCase();
                        boolean isGithubCdnHost =
                            updHost.equals("github.com") ||
                            updHost.endsWith(".github.com") ||
                            updHost.endsWith(".githubusercontent.com");
                        if (!isGithubCdnHost) {
                            String cookies = cookieManager.getCookie(currentUrl);
                            if (cookies != null && !cookies.isEmpty()) {
                                conn.setRequestProperty("Cookie", cookies);
                            }
                        }
                        conn.connect();

                        if (!isGithubCdnHost) {
                            for (java.util.Map.Entry<String, java.util.List<String>> header : conn.getHeaderFields().entrySet()) {
                                if (header.getKey() != null && "Set-Cookie".equalsIgnoreCase(header.getKey()) && header.getValue() != null) {
                                    for (String sc : header.getValue()) {
                                        if (sc != null && !sc.isEmpty()) {
                                            cookieManager.setCookie(currentUrl, sc);
                                        }
                                    }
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
                                emitUpdateEvent("cookie_blocked", 0, 0, 0, "Update URL redirected to a login/auth page.");
                                return;
                            }
                            currentUrl = resolvedLocation;
                            redirects++;
                            continue;
                        }
                        if (code != HttpURLConnection.HTTP_OK) {
                            if (code == 401 || code == 403) {
                                emitUpdateEvent("cookie_blocked", 0, 0, 0, "HTTP " + code + ": Server requires browser session verification for " + currentUrl);
                                return;
                            }
                            throw new IllegalStateException("Download failed with HTTP " + code + " from " + currentUrl);
                        }
                        break;
                    }

                    if (conn == null) {
                        throw new IllegalStateException("Too many redirects while downloading APK from " + startUrl);
                    }

                    String resolvedUrlAfterConnect = conn.getURL() != null ? conn.getURL().toString() : currentUrl;
                    String contentType = conn.getContentType() != null ? conn.getContentType().toLowerCase() : "";
                    if (
                        isAuthOrCookieInterstitialUrl(resolvedUrlAfterConnect) ||
                        contentType.contains("text/html") ||
                        contentType.contains("application/json") ||
                        contentType.contains("text/plain")
                    ) {
                        emitUpdateEvent("cookie_blocked", 0, 0, 0, "Expected APK binary but server returned Content-Type '" + contentType + "' from " + resolvedUrlAfterConnect);
                        return;
                    }

                    String contentEncoding = conn.getContentEncoding() != null ? conn.getContentEncoding().trim().toLowerCase() : "";
                    if (!contentEncoding.isEmpty() && !"identity".equals(contentEncoding)) {
                        emitUpdateEvent("error", 0, 0, 0, "Unexpected compressed APK encoding '" + contentEncoding + "' from update server. Please retry.");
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

                    if (!magicChecked || receivedBytes < 100_000L || (totalBytes > 0 && receivedBytes != totalBytes)) {
                        emitUpdateEvent(
                            "error",
                            0,
                            receivedBytes,
                            Math.max(totalBytes, 0),
                            "Incomplete APK download: received " + receivedBytes + " of " + (totalBytes > 0 ? totalBytes : 0) + " bytes."
                        );
                        return;
                    }

                    if (!partFile.renameTo(finalFile)) {
                        copyFileStream(partFile, finalFile);
                        //noinspection ResultOfMethodCallIgnored
                        partFile.delete();
                    }
                    //noinspection ResultOfMethodCallIgnored
                    finalFile.setReadable(true, false);

                    if (!expectedSha.isEmpty()) {
                        String actualSha = computeFileSha256Hex(finalFile);
                        if (actualSha.isEmpty() || !expectedSha.equals(actualSha)) {
                            //noinspection ResultOfMethodCallIgnored
                            finalFile.delete();
                            pendingInstallApk = null;
                            emitUpdateEvent(
                                "error",
                                0,
                                receivedBytes,
                                Math.max(totalBytes, 0),
                                "APK SHA-256 verification failed (expected " + expectedSha.substring(0, Math.min(12, expectedSha.length())) + ", got " + actualSha.substring(0, Math.min(12, actualSha.length())) + ")."
                            );
                            return;
                        }
                    }

                    String verifyError = getApkVerificationFailureReason(finalFile, safeVersion);
                    if (!verifyError.isEmpty()) {
                        //noinspection ResultOfMethodCallIgnored
                        finalFile.delete();
                        pendingInstallApk = null;
                        emitUpdateEvent("error", 0, 0, 0, verifyError);
                        return;
                    }

                    pendingInstallApk = finalFile;
                    emitUpdateEvent("installing", 100, receivedBytes, receivedBytes, "Verified package, version, and signature. Opening Android installer...");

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
