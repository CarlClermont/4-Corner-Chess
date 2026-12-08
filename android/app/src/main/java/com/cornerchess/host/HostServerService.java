package com.cornerchess.host;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import java.io.File;
import java.io.IOException;
import java.util.Locale;

/**
 * Foreground Service that keeps the zero-dependency Corner Chess LAN server alive
 * while hosting, shows a live countdown notification with a 1-tap Stop button,
 * saves all room states to disk, and auto-stops on inactivity timeout.
 */
public final class HostServerService extends Service {

    public static final String ACTION_START = "com.cornerchess.host.ACTION_START";
    public static final String ACTION_STOP = "com.cornerchess.host.ACTION_STOP";
    public static final String ACTION_UPDATE_TIMEOUT = "com.cornerchess.host.ACTION_UPDATE_TIMEOUT";
    public static final String EXTRA_TIMEOUT_MINUTES = "timeout_minutes";

    public static final String PREFS_NAME = "corner_chess_host_prefs";
    public static final String PREF_TIMEOUT_MINUTES = "idle_timeout_minutes";
    public static final int DEFAULT_PORT = 3000;
    public static final int DEFAULT_TIMEOUT_MINUTES = 15;

    private static final String CHANNEL_ID = "corner_chess_host_channel";
    private static final int NOTIFICATION_ID = 4004;

    public interface StatusObserver {
        void onHostStatusChanged(boolean running, String primaryUrl, int roomCount, long idleRemainingSec, int timeoutMins, String lastError);
    }

    private static volatile HostServerService activeInstance;
    private static volatile StatusObserver observer;
    private static volatile String lastErrorMessage = null;

    private CornerChessHttpServer httpServer;
    private PowerManager.WakeLock wakeLock;

    public static void setStatusObserver(StatusObserver obs) {
        observer = obs;
        notifyObserver();
    }

    public static boolean isHosting() {
        HostServerService inst = activeInstance;
        return inst != null && inst.httpServer != null && inst.httpServer.isRunning();
    }

    public static int getSavedTimeoutMinutes(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        return prefs.getInt(PREF_TIMEOUT_MINUTES, DEFAULT_TIMEOUT_MINUTES);
    }

    public static void saveTimeoutMinutes(Context ctx, int minutes) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putInt(PREF_TIMEOUT_MINUTES, minutes).apply();
    }

    public static void startHost(Context ctx) {
        Intent intent = new Intent(ctx, HostServerService.class);
        intent.setAction(ACTION_START);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(intent);
        } else {
            ctx.startService(intent);
        }
    }

    public static void stopHost(Context ctx) {
        Intent intent = new Intent(ctx, HostServerService.class);
        intent.setAction(ACTION_STOP);
        ctx.startService(intent);
    }

    public static void updateTimeout(Context ctx, int minutes) {
        saveTimeoutMinutes(ctx, minutes);
        if (isHosting()) {
            Intent intent = new Intent(ctx, HostServerService.class);
            intent.setAction(ACTION_UPDATE_TIMEOUT);
            intent.putExtra(EXTRA_TIMEOUT_MINUTES, minutes);
            ctx.startService(intent);
        } else {
            notifyObserver();
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            stopServerAndService("manual_stop", "Host stopped the phone server. All games were saved.");
            return START_NOT_STICKY;
        }

        if (ACTION_UPDATE_TIMEOUT.equals(action)) {
            int mins = intent.getIntExtra(EXTRA_TIMEOUT_MINUTES, getSavedTimeoutMinutes(this));
            if (httpServer != null) {
                httpServer.setIdleTimeoutMinutes(mins);
                updateNotification();
            }
            notifyObserver();
            return START_NOT_STICKY;
        }

        startForegroundNow(buildNotification("Starting local chess server...", "Saving & syncing nearby phones"));
        ensureServerRunning();
        return START_NOT_STICKY;
    }

    private void ensureServerRunning() {
        if (httpServer != null && httpServer.isRunning()) {
            updateNotification();
            notifyObserver();
            return;
        }

        int timeoutMins = getSavedTimeoutMinutes(this);
        File dataFile = new File(getFilesDir(), "rooms.json");

        httpServer = new CornerChessHttpServer(
            getAssets(),
            dataFile,
            DEFAULT_PORT,
            timeoutMins,
            new CornerChessHttpServer.ServerListener() {
                @Override
                public void onStatusChanged() {
                    if (httpServer != null && httpServer.isRunning()) {
                        updateNotification();
                    }
                    notifyObserver();
                }

                @Override
                public void onIdleTimeout() {
                    releaseWakeLock();
                    stopForeground(true);
                    stopSelf();
                    notifyObserver();
                }
            }
        );

        try {
            httpServer.start();
            lastErrorMessage = null;
            acquireWakeLock();
            updateNotification();
            notifyObserver();
        } catch (IOException e) {
            lastErrorMessage = "Could not start server on port " + DEFAULT_PORT + ": " + e.getMessage();
            httpServer = null;
            releaseWakeLock();
            stopForeground(true);
            stopSelf();
            notifyObserver();
        }
    }

    private void stopServerAndService(String reason, String message) {
        if (httpServer != null) {
            httpServer.stop(reason, message);
            httpServer = null;
        }
        releaseWakeLock();
        stopForeground(true);
        stopSelf();
        notifyObserver();
    }

    @Override
    public void onDestroy() {
        if (httpServer != null && httpServer.isRunning()) {
            httpServer.stop("service_destroyed", "Phone host server stopped. All games were saved.");
        }
        httpServer = null;
        releaseWakeLock();
        if (activeInstance == this) {
            activeInstance = null;
        }
        notifyObserver();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void acquireWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) return;
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "CornerChess:HostServer");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire();
        }
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            try { wakeLock.release(); } catch (Exception ignored) {}
        }
        wakeLock = null;
    }

    private void startForegroundNow(Notification notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Corner Chess Local Host",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Shows the active local Wi-Fi server URL and auto-stop countdown.");
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private void updateNotification() {
        if (httpServer == null || !httpServer.isRunning()) return;
        String url = httpServer.getPrimaryUrl();
        long remSec = httpServer.getIdleRemainingSeconds();
        String sub;
        if (remSec >= 0) {
            long mins = remSec / 60;
            long secs = remSec % 60;
            sub = String.format(Locale.US, "%s · Auto-stop in %d:%02d", url, mins, secs);
        } else {
            sub = url + " · Auto-stop Off";
        }
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIFICATION_ID, buildNotification("Corner Chess Host Active", sub));
        }
    }

    private Notification buildNotification(String title, String contentText) {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, 1, openIntent, piFlags);

        Intent stopIntent = new Intent(this, HostServerService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 2, stopIntent, piFlags);

        Notification.Builder builder = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);

        builder.setContentTitle(title)
            .setContentText(contentText)
            .setSmallIcon(android.R.drawable.ic_menu_share)
            .setOngoing(true)
            .setContentIntent(openPi)
            .addAction(new Notification.Action.Builder(
                android.R.drawable.ic_media_pause,
                "Stop Host",
                stopPi
            ).build());

        return builder.build();
    }

    private static void notifyObserver() {
        StatusObserver obs = observer;
        if (obs == null) return;
        HostServerService inst = activeInstance;
        if (inst != null && inst.httpServer != null && inst.httpServer.isRunning()) {
            obs.onHostStatusChanged(
                true,
                inst.httpServer.getPrimaryUrl(),
                inst.httpServer.getRoomCount(),
                inst.httpServer.getIdleRemainingSeconds(),
                inst.httpServer.getIdleTimeoutMinutes(),
                lastErrorMessage
            );
        } else {
            obs.onHostStatusChanged(false, "", 0, -1, DEFAULT_TIMEOUT_MINUTES, lastErrorMessage);
        }
    }
}
