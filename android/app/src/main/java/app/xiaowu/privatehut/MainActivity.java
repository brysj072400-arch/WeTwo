package app.xiaowu.privatehut;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.provider.Settings;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Process;
import android.os.PowerManager;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebChromeClient.FileChooserParams;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import android.annotation.SuppressLint;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.util.Arrays;
import java.util.Calendar;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends ComponentActivity {
    static volatile boolean visible;
    private WebView webView;
    private boolean loadingFailed;
    private BundledUi bundledUi;
    private ConnectivityManager.NetworkCallback networkCallback;
    private final Runnable notifyNetwork = () -> {
        if (isFinishing() || isDestroyed() || webView == null || networkCallback == null) return;
        if (loadingFailed) showSite();
        else if (HutConnection.sameOrigin(Uri.parse(Objects.toString(webView.getUrl(), "")))) {
            webView.evaluateJavascript("window.dispatchEvent(new Event('xiaowu:network-changed'))", null);
        }
    };
    private FrameLayout content;
    private LinearLayout startupPanel;
    private TextView startupStatus;
    private Button startupRetry;
    private ValueCallback<Uri[]> uploadCallback;
    private byte[] diaryExport;
    private String diarySession;
    private boolean ready;
    private String destination;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Runnable showSlowStartup = () -> {
        startupStatus.setText(R.string.startup_slow);
        startupRetry.setVisibility(View.VISIBLE);
    };

    private static final PickVisualMediaRequest IMAGE_REQUEST = new PickVisualMediaRequest.Builder()
        .setMediaType(ActivityResultContracts.PickVisualMedia.ImageOnly.INSTANCE).build();

    private final ActivityResultLauncher<PickVisualMediaRequest> photoPicker = registerForActivityResult(
        new ActivityResultContracts.PickMultipleVisualMedia(12), uris -> receivePhotos(uris, false));
    private final ActivityResultLauncher<String[]> documentPicker = registerForActivityResult(
        new ActivityResultContracts.OpenMultipleDocuments(), uris -> receivePhotos(uris, true));

    private final ActivityResultLauncher<String> notificationPermission = registerForActivityResult(
        new ActivityResultContracts.RequestPermission(), granted -> {
            if (granted) enableReminders();
            else showNotificationPermissionHelp();
        });

    private final ActivityResultLauncher<String> saveDiary = registerForActivityResult(
        new ActivityResultContracts.CreateDocument("text/markdown"), uri -> {
            byte[] content = diaryExport;
            String session = diarySession;
            diaryExport = null;
            diarySession = null;
            if (uri == null || content == null || !HutConnection.sameSession(session)) return;
            worker.execute(() -> {
                try (OutputStream output = getContentResolver().openOutputStream(uri)) {
                    if (output == null) throw new IOException("无法写入所选位置");
                    output.write(content);
                    toast("日记已导出");
                } catch (Exception error) {
                    toast("日记导出失败，请重试");
                }
            });
        });

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        content = new FrameLayout(this);
        applyChrome("chrome-night");
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            int handled = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                | WindowInsetsCompat.Type.ime();
            Insets safe = insets.getInsets(handled);
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return new WindowInsetsCompat.Builder(insets).setDisplayCutout(null).setInsets(handled, Insets.NONE).build();
        });
        createStartupPostcard();
        setContentView(content);
        ViewCompat.requestApplyInsets(content);

        if (getIntent() != null && MessageService.OPEN_MESSAGES.equals(getIntent().getAction())) destination = HutConnection.MESSAGES;
        else if (getIntent() != null && MessageService.OPEN_HOME.equals(getIntent().getAction())) destination = "/";
        else if (getIntent() != null && MessageService.OPEN_DAILY.equals(getIntent().getAction())) destination = HutConnection.DAILY;
        else if (getIntent() != null && MessageService.OPEN_PLANS.equals(getIntent().getAction())) destination = HutConnection.PLANS;
        else destination = state == null ? "/" : state.getString("destination", "/");
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (ready && webView != null && webView.canGoBack()) webView.goBack();
                else finish();
            }
        });
        content.postOnAnimation(() -> content.postOnAnimation(this::initializeWebView));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void applyChrome(String choice) {
        boolean light = !"chrome-night".equals(choice);
        int color = light ? ("chrome-day".equals(choice) ? 0xfff8f3ec : 0xfff3f4fb) : 0xff11162e;
        Window window = getWindow();
        // Android 15+ draws over our padded root. Older versions paint the system bars themselves.
        content.setBackgroundColor(color);
        if (Build.VERSION.SDK_INT < 35) {
            window.setStatusBarColor(color);
            window.setNavigationBarColor(color);
        }
        WindowCompat.getInsetsController(window, window.getDecorView()).setAppearanceLightStatusBars(light);
        WindowCompat.getInsetsController(window, window.getDecorView()).setAppearanceLightNavigationBars(light);
    }

    private String welcomeLine() {
        String[] lines = getResources().getStringArray(R.array.startup_welcome_lines);
        int day = Calendar.getInstance().get(Calendar.DAY_OF_MONTH);
        return lines[(day - 1) % lines.length];
    }

    private void createStartupPostcard() {
        startupPanel = new LinearLayout(this);
        startupPanel.setOrientation(LinearLayout.VERTICAL);
        startupPanel.setGravity(Gravity.CENTER);
        startupPanel.setPadding(dp(18), dp(16), dp(18), dp(16));
        startupPanel.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{0xff11162e, 0xff24214d, 0xff11162e}));
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.mipmap.ic_launcher);
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        startupPanel.addView(mark, new LinearLayout.LayoutParams(dp(100), dp(100)));
        TextView title = new TextView(this);
        title.setText(R.string.app_name);
        title.setGravity(Gravity.CENTER);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        title.setPadding(0, dp(18), 0, 0);
        title.setLetterSpacing(.08f);
        title.setTextSize(26);
        title.setTextColor(0xfffff8f8);
        startupPanel.addView(title);
        startupStatus = new TextView(this);
        startupStatus.setText(welcomeLine());
        startupStatus.setGravity(Gravity.CENTER);
        startupStatus.setPadding(0, dp(5), 0, 0);
        startupStatus.setTextSize(13);
        startupStatus.setTextColor(0xffe2dff3);
        startupStatus.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        startupPanel.addView(startupStatus);
        startupRetry = new Button(this);
        startupRetry.setText(R.string.startup_retry);
        startupRetry.setVisibility(View.GONE);
        startupRetry.setOnClickListener(view -> showSite());
        LinearLayout.LayoutParams retryLayout = new LinearLayout.LayoutParams(-2, -2);
        retryLayout.topMargin = dp(12);
        startupPanel.addView(startupRetry, retryLayout);
        startupPanel.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            int width = right - left;
            int height = bottom - top;
            if (width <= 0 || height <= 0 || (width == oldRight - oldLeft && height == oldBottom - oldTop)) return;
            int size = height < dp(270) ? 0 : Math.min(dp(100), height / 4);
            mark.setLayoutParams(new LinearLayout.LayoutParams(size, size));
        });
        content.addView(startupPanel, new FrameLayout.LayoutParams(-1, -1));
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void initializeWebView() {
        if (isFinishing() || isDestroyed()) return;
        webView = new WebView(this);
        webView.setBackgroundColor(0xff11162e);
        content.addView(webView, 0, new FrameLayout.LayoutParams(-1, -1));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSafeBrowsingEnabled(true);
        String userAgent = settings.getUserAgentString();
        if (!userAgent.contains("XiaowuAndroid/")) {
            settings.setUserAgentString(userAgent + " XiaowuAndroid/" + BuildConfig.VERSION_NAME
                + " XiaowuAndroidCode/" + BuildConfig.VERSION_CODE + " XiaowuAndroidSdk/" + Build.VERSION.SDK_INT);
        }
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);

        bundledUi = new BundledUi(getApplicationContext().getAssets());
        bundledUi.installForWorker();
        webView.setWebViewClient(new HutWebClient());
        webView.setWebChromeClient(new HutChromeClient());
        webView.setDownloadListener((url, downloadUserAgent, contentDisposition, mimeType, contentLength) ->
            downloadAndroidPackage(url, downloadUserAgent));
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(webView, "XiaowuNative",
                java.util.Collections.singleton(HutConnection.ROOT), (view, message, sourceOrigin, isMainFrame, reply) -> {
                    if (isMainFrame && HutConnection.sameOrigin(sourceOrigin)) handleNativeMessage(message.getData());
                });
        }
        showSite();
    }

    private void handleNativeMessage(String command) {
        if ("notifications".equals(command)) showReminders();
        else if ("signed-in".equals(command)) {
            CookieManager.getInstance().flush();
            resumeReminders();
        } else if ("signed-out".equals(command)) MessageService.disable(this);
        else if ("export-diary".equals(command)) exportDiary();
        else if ("chrome-night".equals(command) || "chrome-light".equals(command) || "chrome-day".equals(command)) applyChrome(command);
        else if ("tab-tick".equals(command) && webView != null && webView.hasWindowFocus()) {
            webView.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
        }
    }

    private void showReminders() {
        boolean enabled = MessageService.enabled(this);
        boolean permission = MessageService.canNotify(this);
        boolean batteryRestricted = MessageService.needsBatteryExemption(this);
        String details = enabled
            ? (permission ? MessageService.status : "系统通知权限已关闭")
                + (batteryRestricted ? "\n\n手机深度省电可能暂停网络。将「小屋」的电池用量改为不限制，可提高锁屏提醒的及时性。"
                    : "\n\n已关闭小屋的电池深度优化。后台运行时通知栏会保留一条连接状态。")
            : "开启后，App 会在后台接收新留言和「想你了」提醒。你可以在系统通知设置中分别开关。"
                + "\n\n连接到你们的 Tailscale 私网；后台运行时 Android 会显示一条常驻状态通知。"
                + "\n如果系统停止 App、网络断开或手机进入深度省电，收到提醒可能延迟。";
        AlertDialog.Builder dialog = new AlertDialog.Builder(this).setTitle("小屋通知").setMessage(details)
            .setNegativeButton("关闭", (shown, which) -> {});
        if (!permission && enabled) {
            dialog.setPositiveButton("打开系统通知设置", (shown, which) -> openNotificationSettings());
            dialog.setNeutralButton("暂停提醒", (shown, which) -> MessageService.disable(this));
        } else if (enabled) {
            dialog.setPositiveButton(batteryRestricted ? "电池设置" : "暂停提醒", (shown, which) -> {
                if (batteryRestricted) openBatterySettings();
                else MessageService.disable(this);
            });
            dialog.setNeutralButton("连接测试", (shown, which) -> {
                toast("请在 5 秒内锁屏。测试会检查手机能否连到小屋。");
                try { MessageService.start(this, MessageService.TEST); }
                catch (RuntimeException error) { toast("测试通知未能启动"); }
            });
        } else {
            dialog.setPositiveButton("开启后台提醒", (shown, which) -> requestNotifications());
            if (batteryRestricted) dialog.setNeutralButton("电池设置", (shown, which) -> openBatterySettings());
        }
        dialog.show();
    }

    private void requestNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS);
        } else enableReminders();
    }

    private void openNotificationSettings() {
        Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
        startActivity(intent);
    }

    private void openBatterySettings() {
        try {
            startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        } catch (ActivityNotFoundException error) {
            try {
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName())));
            } catch (ActivityNotFoundException ignored) {
                toast("请在系统设置中搜索「电池优化」并将小屋设为不限制");
            }
        }
    }

    private void enableReminders() {
        if (!MessageService.canNotify(this)) {
            showNotificationPermissionHelp();
            return;
        }
        MessageService.preferences(this).edit().putBoolean("enabled", true).apply();
        try {
            MessageService.start(this, MessageService.START);
            toast("后台留言提醒已开启");
        } catch (RuntimeException error) {
            MessageService.preferences(this).edit().putBoolean("enabled", false).apply();
            toast("后台提醒启动失败，请检查 Tailscale 连接");
        }
    }

    private void showNotificationPermissionHelp() {
        new AlertDialog.Builder(this).setTitle("需要允许系统通知")
            .setMessage("在系统设置里打开「小屋」的新留言通知后，后台提醒才能显示。")
            .setNegativeButton("稍后", (dialog, which) -> {})
            .setPositiveButton("打开系统设置", (dialog, which) -> openNotificationSettings())
            .show();
    }

    private void exportDiary() {
        if (diarySession != null) return;
        String cookie = HutConnection.session();
        if (cookie == null) {
            toast("请先登录小屋");
            return;
        }
        diarySession = cookie;
        worker.execute(() -> {
            HttpURLConnection request = null;
            try {
                request = HutConnection.get("/api/journal/diary/export", cookie, "text/markdown", 30_000);
                int code = request.getResponseCode();
                if (code != 200 || !HutConnection.sameSession(cookie)) throw new IOException("导出失败");
                try (InputStream input = request.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[16384];
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        if (output.size() + count > 32 * 1024 * 1024) throw new IOException("导出超出大小限制");
                        output.write(buffer, 0, count);
                    }
                    byte[] content = output.toByteArray();
                    runOnUiThread(() -> {
                        if (isDestroyed() || !HutConnection.sameSession(cookie)) {
                            diarySession = null;
                            return;
                        }
                        diaryExport = content;
                        saveDiary.launch("xiaowu-diary.md");
                    });
                }
            } catch (Exception error) {
                runOnUiThread(() -> diarySession = null);
                toast("日记导出失败，请检查连接后重试");
            } finally {
                if (request != null) request.disconnect();
            }
        });
    }

    private void routeToMessages() {
        destination = HutConnection.MESSAGES;
        if (!ready) {
            showSite();
            return;
        }
        webView.evaluateJavascript("window.dispatchEvent(new Event('xiaowu:open-messages'))", null);
    }

    private void showSite() {
        if (webView == null) return;
        ready = false;
        loadingFailed = false;
        startupPanel.setVisibility(View.VISIBLE);
        startupStatus.setText(welcomeLine());
        startupRetry.setVisibility(View.GONE);
        startupPanel.removeCallbacks(showSlowStartup);
        startupPanel.postDelayed(showSlowStartup, 6_000);
        webView.loadUrl(BundledUi.launchUrl(destination));
    }

    private void downloadAndroidPackage(String rawUrl, String userAgent) {
        Uri uri = Uri.parse(rawUrl);
        if (!HutConnection.sameOrigin(uri) || !"/api/downloads/android".equals(uri.getPath())) {
            toast("这个下载地址不受小屋支持");
            return;
        }
        String cookie = HutConnection.session();
        if (cookie == null) {
            toast("请先登录小屋后再下载 App");
            return;
        }
        DownloadManager manager = getSystemService(DownloadManager.class);
        if (manager == null) {
            toast("手机没有可用的系统下载服务");
            return;
        }
        File directory = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (directory != null) {
            File previous = new File(directory, "xiaowu.apk");
            if (previous.exists() && !previous.delete()) {
                toast("上一次安装包还在使用，请先完成安装");
                return;
            }
        }
        try {
            DownloadManager.Request request = new DownloadManager.Request(uri)
                .setTitle("我们的小屋 Android App")
                .setDescription("正在下载更新包")
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, "xiaowu.apk");
            request.addRequestHeader("Cookie", cookie);
            if (userAgent != null && !userAgent.isBlank()) request.addRequestHeader("User-Agent", userAgent);
            manager.enqueue(request);
            toast("已开始下载，完成后从通知栏打开安装包");
        } catch (RuntimeException error) {
            toast("安装包下载未能启动，请稍后重试");
        }
    }

    private void resumeReminders() {
        if (!MessageService.enabled(this) || MessageService.running || !MessageService.canNotify(this)
                || HutConnection.session() == null) return;
        try { MessageService.start(this, MessageService.START); }
        catch (IllegalStateException | SecurityException ignored) {}
    }

    private void openPhotoPicker() {
        try {
            photoPicker.launch(IMAGE_REQUEST);
        } catch (ActivityNotFoundException | SecurityException error) {
            openDocumentPicker();
        }
    }

    private void openDocumentPicker() {
        try {
            documentPicker.launch(new String[] { "image/*" });
        } catch (ActivityNotFoundException | SecurityException error) {
            finishPhotoPicker(null);
            toast("手机未能打开选图窗口，请重试或在浏览器中上传");
        }
    }

    private void receivePhotos(List<Uri> uris, boolean fromDocuments) {
        if (uploadCallback == null) return;
        if (uris.isEmpty() || !HutConnection.sameOrigin(Uri.parse(Objects.toString(webView.getUrl(), "")))) {
            finishPhotoPicker(null);
            return;
        }
        boolean readable = uris.stream().allMatch(uri -> uri != null && "content".equals(uri.getScheme())
            && checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION)
                == PackageManager.PERMISSION_GRANTED);
        if (readable) {
            finishPhotoPicker(uris.toArray(new Uri[0]));
        } else if (fromDocuments) {
            finishPhotoPicker(null);
            toast("未能读取所选照片，请在系统相册中重新选择");
        } else {
            new AlertDialog.Builder(this).setTitle("未能读取所选照片")
                .setMessage("可以换用系统文件选择器，重新选择照片。")
                .setPositiveButton("从文件选择", (dialog, which) -> openDocumentPicker())
                .setNegativeButton("取消", (dialog, which) -> finishPhotoPicker(null))
                .setOnCancelListener(dialog -> finishPhotoPicker(null)).show();
        }
    }

    private void finishPhotoPicker(Uri[] uris) {
        ValueCallback<Uri[]> callback = uploadCallback;
        uploadCallback = null;
        if (callback != null) callback.onReceiveValue(uris);
    }

    private void toast(String message) {
        runOnUiThread(() -> Toast.makeText(this, message, Toast.LENGTH_LONG).show());
    }

    private final class HutWebClient extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return bundledUi.intercept(request);
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if ("xiaowu".equals(uri.getScheme())) {
                if ("native".equals(uri.getHost()) && request.isForMainFrame()
                        && uri.getQueryParameterNames().isEmpty() && uri.getFragment() == null
                        && (request.hasGesture() || "signed-in".equals(uri.getLastPathSegment()))) {
                    String command = uri.getLastPathSegment();
                    if ("notifications".equals(command) || "signed-in".equals(command)
                            || "signed-out".equals(command) || "export-diary".equals(command)) handleNativeMessage(command);
                }
                return true;
            }
            if (HutConnection.sameOrigin(uri)) return false;
            if (!request.isForMainFrame() || !request.hasGesture() || !"https".equals(uri.getScheme())) return true;
            try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
            catch (ActivityNotFoundException ignored) {}
            return true;
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (loadingFailed || !HutConnection.sameOrigin(Uri.parse(url))) return;
            ready = true;
            resumeReminders();
        }

        @Override public void onPageCommitVisible(WebView view, String url) {
            if (loadingFailed || !HutConnection.sameOrigin(Uri.parse(url))) return;
            startupPanel.removeCallbacks(showSlowStartup);
            startupPanel.setVisibility(View.GONE);
        }

        @Override public void onReceivedError(WebView view, android.webkit.WebResourceRequest request,
                                              android.webkit.WebResourceError error) {
            if (request.isForMainFrame()) showStartupError();
        }

        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame()) showStartupError();
        }

        private void showStartupError() {
            if (loadingFailed) return;
            ready = false;
            loadingFailed = true;
            startupPanel.removeCallbacks(showSlowStartup);
            startupPanel.setVisibility(View.VISIBLE);
            startupStatus.setText(R.string.startup_error);
            startupRetry.setVisibility(View.VISIBLE);
        }
    }

    private final class HutChromeClient extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (uploadCallback != null || !HutConnection.sameOrigin(Uri.parse(Objects.toString(view.getUrl(), "")))
                    || params.getMode() != FileChooserParams.MODE_OPEN_MULTIPLE
                    || !Arrays.asList(params.getAcceptTypes()).contains("image/*")) {
                callback.onReceiveValue(null);
                return true;
            }
            uploadCallback = callback;
            openPhotoPicker();
            return true;
        }

        @Override public void onPermissionRequest(android.webkit.PermissionRequest request) {
            request.deny();
        }

        @Override public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
            if (!HutConnection.sameOrigin(Uri.parse(url))) {
                result.cancel();
                return true;
            }
            new AlertDialog.Builder(MainActivity.this).setMessage(message)
                .setPositiveButton(android.R.string.ok, (dialog, which) -> result.confirm())
                .setOnCancelListener(dialog -> result.cancel()).show();
            return true;
        }

        @Override public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
            if (!HutConnection.sameOrigin(Uri.parse(url))) {
                result.cancel();
                return true;
            }
            new AlertDialog.Builder(MainActivity.this).setMessage(message)
                .setPositiveButton("确定", (dialog, which) -> result.confirm())
                .setNegativeButton("取消", (dialog, which) -> result.cancel())
                .setOnCancelListener(dialog -> result.cancel()).show();
            return true;
        }

        @Override public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
            result.cancel();
            return true;
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (MessageService.OPEN_MESSAGES.equals(intent.getAction())) routeToMessages();
        if (MessageService.OPEN_DAILY.equals(intent.getAction()) || MessageService.OPEN_PLANS.equals(intent.getAction())) {
            destination = MessageService.OPEN_PLANS.equals(intent.getAction()) ? HutConnection.PLANS : HutConnection.DAILY;
            showSite();
        }
        if (MessageService.OPEN_HOME.equals(intent.getAction())) {
            destination = "/";
            if (ready) webView.evaluateJavascript("window.dispatchEvent(new Event('xiaowu:open-home'))", null);
            else showSite();
        }
    }

    @Override protected void onStart() {
        super.onStart();
        ConnectivityManager manager = getSystemService(ConnectivityManager.class);
        if (manager == null || networkCallback != null) return;
        networkCallback = new ConnectivityManager.NetworkCallback() {
            private boolean initial = true;
            @Override public void onAvailable(Network network) {
                if (initial) { initial = false; return; }
                runOnUiThread(() -> {
                    if (networkCallback != this || webView == null) return;
                    webView.removeCallbacks(notifyNetwork);
                    webView.postDelayed(notifyNetwork, 350);
                });
            }
        };
        try { manager.registerDefaultNetworkCallback(networkCallback); }
        catch (RuntimeException ignored) { networkCallback = null; }
    }

    @Override protected void onStop() {
        ConnectivityManager manager = getSystemService(ConnectivityManager.class);
        if (networkCallback != null && manager != null) {
            try { manager.unregisterNetworkCallback(networkCallback); }
            catch (RuntimeException ignored) { /* The system already removed this observer. */ }
        }
        networkCallback = null;
        if (webView != null) webView.removeCallbacks(notifyNetwork);
        super.onStop();
    }

    @Override protected void onResume() {
        super.onResume();
        MessageService.onAppVisibilityChanged(this, true);
        if (webView != null) webView.onResume();
        resumeReminders();
    }

    @Override protected void onPause() {
        MessageService.onAppVisibilityChanged(this, false);
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (webView == null || webView.getUrl() == null) return;
        Uri url = Uri.parse(webView.getUrl());
        if (HutConnection.sameOrigin(url) && url.getEncodedPath() != null) {
            String query = url.getEncodedQuery();
            state.putString("destination", url.getEncodedPath() + (query == null ? "" : "?" + query));
        }
    }

    @Override protected void onDestroy() {
        visible = false;
        ready = false;
        worker.shutdownNow();
        if (startupPanel != null) startupPanel.removeCallbacks(showSlowStartup);
        finishPhotoPicker(null);
        if (webView != null) {
            webView.stopLoading();
            webView.loadUrl("about:blank");
            content.removeView(webView);
            webView.removeAllViews();
            webView.destroy();
        }
        super.onDestroy();
    }
}
