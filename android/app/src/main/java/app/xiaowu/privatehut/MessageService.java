package app.xiaowu.privatehut;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MessageService extends Service {
    static final String START = "start";
    static final String TEST = "test";
    static final String OPEN_MESSAGES = "app.xiaowu.privatehut.MESSAGES";
    static final String OPEN_HOME = "app.xiaowu.privatehut.HOME";
    static final String OPEN_DAILY = "app.xiaowu.privatehut.DAILY";
    static final String OPEN_PLANS = "app.xiaowu.privatehut.PLANS";
    static final int MESSAGE_ID = 2;
    private static final String BACKGROUND_CHANNEL = "hut_background_v1";
    private static final String MESSAGE_CHANNEL = "hut_messages_v1";
    private static final String NUDGE_CHANNEL = "hut_nudges_v1";
    private static final String STUDY_CHANNEL = "hut_study_v1";
    private static final String PLANS_CHANNEL = "hut_plans_v1";
    private static final int FOREGROUND_ID = 1;
    private static final int TEST_ID = 3;
    private static final int NUDGE_ID = 4;
    private static final int STUDY_ID = 5;
    private static final int PLANS_ID = 6;
    private static final int[] RETRY_SECONDS = {2, 5, 10, 20, 40, 60};
    static volatile String status = "后台提醒未运行";
    static volatile boolean running;
    private static volatile MessageService current;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExecutorService syncWorker = Executors.newSingleThreadExecutor();
    private volatile boolean stopped;
    private volatile HttpURLConnection stream;
    private volatile HttpURLConnection stateRequest;
    private ConnectivityManager connectivity;
    private ConnectivityManager.NetworkCallback networkCallback;
    private boolean started;
    private volatile int failures;
    private volatile long testDue;
    private volatile long generation;
    private volatile String activeSession;
    private volatile boolean supportsTogether;
    private final Runnable testExpired = () -> {
        testDue = 0;
        status = "连接测试超时";
    };

    static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("notifications", Context.MODE_PRIVATE);
    }

    static boolean enabled(Context context) { return preferences(context).getBoolean("enabled", false); }

    static boolean canNotify(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel foreground = manager.getNotificationChannel(BACKGROUND_CHANNEL);
        return manager.areNotificationsEnabled()
            && (foreground == null || foreground.getImportance() != NotificationManager.IMPORTANCE_NONE)
            && (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED);
    }

    static void start(Context context, String action) {
        context.startForegroundService(new Intent(context, MessageService.class).setAction(action));
    }

    static void disable(Context context) {
        preferences(context).edit().putBoolean("enabled", false).apply();
        context.stopService(new Intent(context, MessageService.class));
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.cancel(MESSAGE_ID);
        manager.cancel(TEST_ID);
        manager.cancel(NUDGE_ID);
        manager.cancel(STUDY_ID);
        manager.cancel(PLANS_ID);
        status = "后台提醒未运行";
    }

    static void onAppVisibilityChanged(Context context, boolean isVisible) {
        MainActivity.visible = isVisible;
        MessageService service = current;
        if (service != null) service.requestUnreadSync();
        else if (!isVisible && enabled(context) && canNotify(context) && HutConnection.session() != null) {
            try { start(context, START); }
            catch (RuntimeException ignored) {}
        }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public synchronized int onStartCommand(Intent intent, int flags, int startId) {
        if (!enabled(this) || !canNotify(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent == null ? START : intent.getAction();
        String session = HutConnection.session();
        if (session == null) {
            status = "请先登录小屋";
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!started) {
            started = true;
            current = this;
            registerNetworkListener();
            createChannels();
            status = "正在连接小屋";
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(FOREGROUND_ID, backgroundNotice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
            } else if (Build.VERSION.SDK_INT >= 29) {
                startForeground(FOREGROUND_ID, backgroundNotice(), 0);
            } else {
                startForeground(FOREGROUND_ID, backgroundNotice());
            }
            running = true;
        }
        if (!session.equals(activeSession)) {
            activeSession = session;
            failures = 0;
            testDue = 0;
            long run = ++generation;
            worker.execute(() -> listen(session, run));
        }
        if (TEST.equals(action)) {
            testDue = SystemClock.elapsedRealtime() + 5000;
            main.removeCallbacks(testExpired);
            main.postDelayed(testExpired, 30_000);
            main.postDelayed(this::disconnectActiveRequest, 5000);
        }
        return START_STICKY;
    }

    private void listen(String session, long run) {
        while (isCurrent(run) && !Thread.currentThread().isInterrupted()) {
            if (!HutConnection.sameSession(session)) return;
            try {
                readStream(session, run);
            } catch (SignedOut ignored) {
                if (isRunActive(run)) stopForSignIn(run);
                return;
            } catch (Exception unavailable) {
                if (!isCurrent(run)) return;
                status = unavailable instanceof NewServerNeeded ? "小屋后台需升级，或留言功能已关闭" : "连接中断，正在重试";
            }
            if (!isCurrent(run)) return;
            if (!HutConnection.sameSession(session)) {
                stopForSignIn(run);
                return;
            }
            try {
                Thread.sleep(RETRY_SECONDS[Math.min(failures++, RETRY_SECONDS.length - 1)] * 1000L);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    private void readStream(String session, long run) throws Exception {
        HttpURLConnection request = HutConnection.get("/api/updates", session, "text/event-stream", 38_000);
        stream = request;
        try {
            verifyStatus(request);
            String contentType = request.getContentType();
            if (contentType == null || !contentType.startsWith("text/event-stream")) throw new IOException("Unexpected response");
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(request.getInputStream(), StandardCharsets.UTF_8))) {
                String event = "";
                String line;
                while (isCurrent(run) && (line = reader.readLine()) != null) {
                    if (line.startsWith("event:")) event = line.substring(6).trim();
                    if (!line.isEmpty()) continue;
                    if (!HutConnection.sameSession(session)) throw new SignedOut();
                    if ("ready".equals(event) || "messages".equals(event) || "interactions".equals(event)
                            || ("together".equals(event) && supportsTogether)
                            || ("heartbeat".equals(event) && testDue != 0)) {
                        synchronize(session, run);
                        if (isCurrent(run)) status = "已连接，可接收留言提醒";
                        failures = 0;
                    }
                    event = "";
                }
            }
        } finally {
            request.disconnect();
            stream = null;
        }
    }

    private void synchronize(String session, long run) throws Exception {
        HttpURLConnection request = HutConnection.get(HutConnection.STATUS_WITH_PLANS, session, "application/json", 10_000);
        stateRequest = request;
        try {
            for (String fallback : new String[] {HutConnection.STATUS_WITH_STUDY, HutConnection.STATUS_WITH_NUDGES, HutConnection.STATUS}) {
                if (request.getResponseCode() != 404) break;
                request.disconnect();
                request = HutConnection.get(fallback, session, "application/json", 10_000);
                stateRequest = request;
            }
            verifyStatus(request);
            String content;
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(request.getInputStream(), StandardCharsets.UTF_8))) {
                content = reader.readLine();
            }
            JSONObject state = new JSONObject(content);
            int account = state.getInt("accountId");
            long id = state.isNull("latestUnreadId") ? 0 : state.getLong("latestUnreadId");
            long nudgeAt = state.optLong("latestNudgeAt", 0);
            boolean supportsNudges = state.has("latestNudgeAt");
            supportsTogether = state.has("studyDay") || state.has("plans");
            String studyDay = state.optString("studyDay", "");
            JSONObject plans = state.optJSONObject("plans");
            main.post(() -> {
                if (!isCurrent(run) || testDue == 0 || SystemClock.elapsedRealtime() < testDue
                        || !HutConnection.sameSession(session)) return;
                testDue = 0;
                main.removeCallbacks(testExpired);
                show(TEST_ID, "小屋连接正常，通知测试成功");
            });
            main.post(() -> {
                if (!isCurrent(run) || !HutConnection.sameSession(session)) return;
                acceptState(session, account, id);
                if (supportsNudges) acceptNudge(account, nudgeAt);
                if (HutConnection.sameSession(session)) acceptStudy(account, studyDay);
                if (plans != null && HutConnection.sameSession(session)) acceptPlans(account, plans);
            });
        } finally {
            request.disconnect();
            stateRequest = null;
        }
    }

    private void requestUnreadSync() {
        if (stopped || activeSession == null) return;
        String session = activeSession;
        long run = generation;
        syncWorker.execute(() -> {
            try { synchronize(session, run); }
            catch (Exception error) {
                if (isCurrent(run) && !MainActivity.visible) status = "连接中断，正在重试";
            }
        });
    }

    private void acceptState(String session, int account, long id) {
        if (stopped || !HutConnection.sameSession(session)) return;
        SharedPreferences store = preferences(this);
        String cursor = "last_reminded_" + account;
        String baseline = "unread_baseline_" + account;
        if (!store.getBoolean(baseline, false)) {
            store.edit().putLong(cursor, id).putBoolean(baseline, true).apply();
        }
        if (id == 0) {
            getSystemService(NotificationManager.class).cancel(MESSAGE_ID);
            status = "已连接，可接收留言提醒";
            return;
        }
        if (id <= store.getLong(cursor, 0) || MainActivity.visible) return;
        if (show(MESSAGE_ID, "收到一条新留言")) store.edit().putLong(cursor, id).apply();
    }

    private void acceptNudge(int account, long sentAt) {
        SharedPreferences store = preferences(this);
        String cursor = "last_nudge_" + account;
        if (!store.contains(cursor)) {
            store.edit().putLong(cursor, sentAt).apply();
            return;
        }
        if (sentAt <= store.getLong(cursor, 0)) return;
        show(NUDGE_ID, "对方送来一份想念");
        store.edit().putLong(cursor, sentAt).apply();
    }

    private void acceptStudy(int account, String day) {
        if (!day.matches("\\d{4}-\\d{2}-\\d{2}")) return;
        SharedPreferences store = preferences(this);
        String lastDay = "study_reminded_" + account;
        if (day.compareTo(store.getString(lastDay, "")) <= 0) return;
        if (show(STUDY_ID, "给今天留一点学习时间吧")) store.edit().putString(lastDay, day).apply();
    }

    private void acceptPlans(int account, JSONObject plans) {
        String day = plans.optString("day");
        JSONArray keys = plans.optJSONArray("keys");
        if (!day.matches("\\d{4}-\\d{2}-\\d{2}") || keys == null || keys.length() == 0) return;
        SharedPreferences store = preferences(this);
        String dayKey = "plans_reminded_day_" + account;
        String keysKey = "plans_reminded_keys_" + account;
        String priorKey = "plans_reminded_prior_" + account;
        String savedDay = store.getString(dayKey, "");
        if (day.compareTo(savedDay) < 0) return;
        Set<String> seen = new HashSet<>();
        if (day.equals(savedDay)) seen.addAll(store.getStringSet(keysKey, Set.of()));
        Set<String> prior = store.getStringSet(day.equals(savedDay) ? priorKey : keysKey, Set.of());
        int count = seen.size();
        for (int i = 0; i < keys.length(); i++) {
            String key = keys.optString(i);
            if (key.matches("[a-f0-9-]{36}:\\d{1,16}:(?:0|30|120|1440)") && !prior.contains(key)) seen.add(key);
        }
        if (seen.size() > count && show(PLANS_ID, "你设置的约会提醒到了")) {
            store.edit().putString(dayKey, day).putStringSet(keysKey, seen).putStringSet(priorKey, new HashSet<>(prior)).apply();
        }
    }

    private static void verifyStatus(HttpURLConnection request) throws IOException {
        int status = request.getResponseCode();
        if (status == 401) throw new SignedOut();
        if (status == 404) throw new NewServerNeeded();
        if (status != 200) throw new IOException("HTTP " + status);
    }

    private boolean isCurrent(long run) {
        return !stopped && generation == run && HutConnection.sameSession(activeSession);
    }

    private void stopForSignIn(long run) {
        main.post(() -> {
            if (!isRunActive(run)) return;
            getSystemService(NotificationManager.class).cancel(MESSAGE_ID);
            getSystemService(NotificationManager.class).cancel(NUDGE_ID);
            getSystemService(NotificationManager.class).cancel(STUDY_ID);
            getSystemService(NotificationManager.class).cancel(PLANS_ID);
            activeSession = null;
            status = "请重新登录小屋";
            stopSelf();
        });
    }

    private boolean isRunActive(long run) {
        return !stopped && generation == run;
    }

    static boolean needsBatteryExemption(Context context) {
        return !context.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(context.getPackageName());
    }

    private void registerNetworkListener() {
        try {
            connectivity = getSystemService(ConnectivityManager.class);
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network network) {
                    failures = 0;
                    disconnectActiveRequest();
                }
                @Override public void onLost(Network network) { disconnectActiveRequest(); }
            };
            connectivity.registerDefaultNetworkCallback(networkCallback);
        } catch (RuntimeException ignored) {
            // Connection timeouts and the normal retry loop remain available on older vendor builds.
        }
    }

    private void disconnectActiveRequest() {
        HttpURLConnection current = stream;
        if (current == null) return;
        new Thread(current::disconnect, "hut-network-refresh").start();
    }

    private void createChannels() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(BACKGROUND_CHANNEL, "小屋后台连接", NotificationManager.IMPORTANCE_LOW));
        NotificationChannel messages = new NotificationChannel(MESSAGE_CHANNEL, "新留言", NotificationManager.IMPORTANCE_DEFAULT);
        messages.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(messages);
        manager.createNotificationChannel(new NotificationChannel(NUDGE_CHANNEL, "想你了", NotificationManager.IMPORTANCE_DEFAULT));
        manager.createNotificationChannel(new NotificationChannel(STUDY_CHANNEL, "每日学习", NotificationManager.IMPORTANCE_DEFAULT));
        manager.createNotificationChannel(new NotificationChannel(PLANS_CHANNEL, "约会提醒", NotificationManager.IMPORTANCE_DEFAULT));
    }

    private PendingIntent openApp(String action, int requestCode) {
        Intent intent = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (action != null) intent.setAction(action);
        return PendingIntent.getActivity(this, requestCode, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification backgroundNotice() {
        String message = needsBatteryExemption(this)
            ? "深度省电时可能延迟，按需设置为电池不受限制"
            : "保持私网连接，接收锁屏留言提醒";
        return new Notification.Builder(this, BACKGROUND_CHANNEL).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("小屋后台提醒").setContentText(message).setContentIntent(openApp(null, 1))
            .setOngoing(true).setShowWhen(false).setOnlyAlertOnce(true).build();
    }

    private boolean show(int id, String body) {
        if (!canNotify(this)) return false;
        NotificationManager manager = getSystemService(NotificationManager.class);
        String channel = switch (id) {
            case NUDGE_ID -> NUDGE_CHANNEL;
            case STUDY_ID -> STUDY_CHANNEL;
            case PLANS_ID -> PLANS_CHANNEL;
            default -> MESSAGE_CHANNEL;
        };
        String destination = switch (id) {
            case NUDGE_ID -> OPEN_HOME;
            case STUDY_ID -> OPEN_DAILY;
            case PLANS_ID -> OPEN_PLANS;
            default -> OPEN_MESSAGES;
        };
        if (manager.getNotificationChannel(channel).getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        Notification notice = new Notification.Builder(this, channel).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.app_name)).setContentText(body)
            .setVisibility(id == MESSAGE_ID || id == TEST_ID ? Notification.VISIBILITY_PUBLIC : Notification.VISIBILITY_PRIVATE)
            .setAutoCancel(true).setContentIntent(openApp(destination, id)).build();
        manager.notify(id, notice);
        return true;
    }

    @Override public void onDestroy() {
        stopped = true;
        generation++;
        if (current == this) current = null;
        running = false;
        status = "后台提醒未运行";
        main.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        syncWorker.shutdownNow();
        if (connectivity != null && networkCallback != null) {
            try { connectivity.unregisterNetworkCallback(networkCallback); }
            catch (RuntimeException ignored) {}
        }
        HttpURLConnection currentStream = stream;
        HttpURLConnection currentState = stateRequest;
        // Disconnecting an active HTTPS read can wait for the reader lock.
        new Thread(() -> {
            if (currentState != null) currentState.disconnect();
            if (currentStream != null) currentStream.disconnect();
        }, "hut-disconnect").start();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    private static final class SignedOut extends IOException {}
    private static final class NewServerNeeded extends IOException {}
}
