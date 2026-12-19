package app.xiaowu.privatehut;

import android.net.Uri;
import android.webkit.CookieManager;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Objects;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class HutConnection {
    static final String ROOT = BuildConfig.HUT_ORIGIN;
    static final String MESSAGES = "/messages";
    static final String DAILY = "/together?tab=daily";
    static final String PLANS = "/together?tab=wishes";
    static final String STATUS = "/api/messages/notification-state/v1";
    static final String STATUS_WITH_NUDGES = "/api/messages/notification-state/v2";
    static final String STATUS_WITH_STUDY = "/api/messages/notification-state/v3";
    static final String STATUS_WITH_PLANS = "/api/messages/notification-state/v4";
    private static final Uri ORIGIN = Uri.parse(ROOT);
    private static final Pattern SESSION = Pattern.compile("(?:^|;\\s*)(__Host-xiaowu_session=[A-Za-z0-9_-]{43})(?:;|$)");

    static boolean sameOrigin(Uri uri) {
        return "https".equals(uri.getScheme()) && ORIGIN.getHost().equalsIgnoreCase(uri.getHost())
            && port(uri) == port(ORIGIN) && uri.getUserInfo() == null;
    }

    private static int port(Uri uri) { return uri.getPort() == -1 ? 443 : uri.getPort(); }

    static String session() {
        String cookies = CookieManager.getInstance().getCookie(ROOT);
        if (cookies == null) return null;
        Matcher match = SESSION.matcher(cookies);
        return match.find() ? match.group(1) : null;
    }

    static boolean sameSession(String cookie) { return cookie != null && Objects.equals(cookie, session()); }

    static HttpURLConnection get(String path, String cookie, String type, int readTimeout) throws IOException {
        HttpURLConnection request = (HttpURLConnection) new URL(ROOT + path).openConnection();
        request.setInstanceFollowRedirects(false);
        request.setUseCaches(false);
        request.setConnectTimeout(10_000);
        request.setReadTimeout(readTimeout);
        request.setRequestProperty("Accept", type);
        request.setRequestProperty("Cookie", cookie);
        return request;
    }
}
