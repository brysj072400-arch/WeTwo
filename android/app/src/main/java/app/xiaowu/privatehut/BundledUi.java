package app.xiaowu.privatehut;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

/** Public UI only. API calls, cookies, updates and all personal media stay on HTTPS. */
final class BundledUi {
    // WebView-only bootstrap route. Legacy workers reserve /api/ for pass-through
    // requests, so they cannot race the packaged page against stale cached HTML.
    private static final String BOOT = "/api/app-shell";
    private static final Pattern SCREEN = Pattern.compile("/(?:messages|gallery|together|pet|settings|journal)?");
    private static final Pattern ASSET = Pattern.compile("/assets/(?:index|style)-[A-Za-z0-9_-]{8,}\\.(?:js|css)");
    private static final String CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        + "img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; "
        + "frame-ancestors 'none'; form-action 'self'";
    private final AssetManager assets;

    BundledUi(AssetManager assets) {
        this.assets = assets;
    }

    static String launchUrl(String destination) {
        Uri uri = Uri.parse(HutConnection.ROOT + destination);
        String path = uri.getEncodedPath();
        if (!HutConnection.sameOrigin(uri) || path == null || !SCREEN.matcher(path).matches()) {
            uri = Uri.parse(HutConnection.ROOT + "/");
        }
        return uri.buildUpon().encodedPath(BOOT + uri.getEncodedPath())
            .appendQueryParameter("__hut_start", String.valueOf(BuildConfig.VERSION_CODE)).build().toString();
    }

    void installForWorker() {
        // The controller outlives an Activity. Hold only the application's assets.
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                return intercept(request);
            }
        });
    }

    WebResourceResponse intercept(WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!"GET".equals(request.getMethod()) || !HutConnection.sameOrigin(uri)) return null;
        String path = uri.getEncodedPath();
        if (path == null) return null;
        boolean html = path.startsWith(BOOT + "/") && SCREEN.matcher(path.substring(BOOT.length())).matches()
            && String.valueOf(BuildConfig.VERSION_CODE).equals(uri.getQueryParameter("__hut_start"));
        if (!html && (uri.getEncodedQuery() != null || !ASSET.matcher(path).matches())) return null;
        try {
            InputStream bytes = assets.open(html ? "hut/index.html" : "hut" + path, AssetManager.ACCESS_STREAMING);
            Map<String, String> headers = new HashMap<>();
            headers.put("X-Content-Type-Options", "nosniff");
            headers.put("Referrer-Policy", "no-referrer");
            headers.put("Cache-Control", html ? "no-store" : "public, max-age=31536000, immutable");
            if (html) headers.put("Content-Security-Policy", CSP);
            String mime = html ? "text/html" : path.endsWith(".js") ? "application/javascript" : "text/css";
            return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, bytes);
        } catch (IOException newerRelease) {
            // A newer signed-in site can reference other fingerprints.
            return null;
        }
    }
}
