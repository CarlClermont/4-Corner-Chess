package com.cornerchess.host;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.Locale;

/**
 * Pure Android SDK Activity (0 third-party dependencies).
 * Provides a native Start/Stop Host + Idle Timeout control bar above an embedded WebView
 * connected to the phone's built-in local HTTP/SSE server.
 */
public final class MainActivity extends Activity implements HostServerService.StatusObserver {

    private static final int[] TIMEOUT_CHOICES = {5, 15, 30, 60, 0};
    private static final int REQ_NOTIF_PERMISSION = 1001;

    private TextView statusTitleView;
    private TextView statusSubView;
    private Button toggleHostBtn;
    private Button timeoutBtn;
    private WebView webView;
    private LinearLayout stoppedPlaceholder;
    private boolean webLoaded = false;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0f1117"));
        root.setLayoutParams(new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Top Native Host Control Bar
        LinearLayout hostBar = new LinearLayout(this);
        hostBar.setOrientation(LinearLayout.HORIZONTAL);
        hostBar.setGravity(Gravity.CENTER_VERTICAL);
        hostBar.setBackgroundColor(Color.parseColor("#171a23"));
        int padH = dp(10);
        int padV = dp(8);
        hostBar.setPadding(padH, padV, padH, padV);

        LinearLayout statusCol = new LinearLayout(this);
        statusCol.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        statusParams.setMarginEnd(dp(8));
        statusCol.setLayoutParams(statusParams);

        statusTitleView = new TextView(this);
        statusTitleView.setTextColor(Color.parseColor("#f3f4f6"));
        statusTitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        statusTitleView.setText("Phone Host Starting...");

        statusSubView = new TextView(this);
        statusSubView.setTextColor(Color.parseColor("#9ca3af"));
        statusSubView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f);
        statusSubView.setText("Turn on Wi-Fi or Hotspot so nearby phones can join");

        statusCol.addView(statusTitleView);
        statusCol.addView(statusSubView);

        timeoutBtn = makePillButton("Idle: 15m", "#222634", "#d1d5db");
        LinearLayout.LayoutParams tParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        tParams.setMarginEnd(dp(6));
        timeoutBtn.setLayoutParams(tParams);
        timeoutBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                cycleTimeout();
            }
        });

        toggleHostBtn = makePillButton("Stop Host", "#9f1239", "#ffffff");
        toggleHostBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (HostServerService.isHosting()) {
                    HostServerService.stopHost(MainActivity.this);
                } else {
                    HostServerService.startHost(MainActivity.this);
                }
            }
        });

        hostBar.addView(statusCol);
        hostBar.addView(timeoutBtn);
        hostBar.addView(toggleHostBtn);

        View divider = new View(this);
        divider.setBackgroundColor(Color.parseColor("#32384c"));
        divider.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));

        // Content container (WebView + Stopped Placeholder)
        FrameLayout contentFrame = new FrameLayout(this);
        contentFrame.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        ));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0f1117"));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient());
        contentFrame.addView(webView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        stoppedPlaceholder = buildStoppedPlaceholder();
        stoppedPlaceholder.setVisibility(View.GONE);
        contentFrame.addView(stoppedPlaceholder, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        root.addView(hostBar);
        root.addView(divider);
        root.addView(contentFrame);
        setContentView(root);

        requestNotificationPermissionIfNeeded();
        if (!HostServerService.isHosting()) {
            HostServerService.startHost(this);
        }
    }

    private LinearLayout buildStoppedPlaceholder() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.parseColor("#0f1117"));
        box.setPadding(dp(28), dp(28), dp(28), dp(28));

        TextView title = new TextView(this);
        title.setText("Host Server Paused");
        title.setTextColor(Color.parseColor("#f9fafb"));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f);
        title.setGravity(Gravity.CENTER);

        TextView desc = new TextView(this);
        desc.setText("All games were saved safely on your phone.\nTap below to restart the local Wi-Fi/Hotspot server and resume.");
        desc.setTextColor(Color.parseColor("#9ca3af"));
        desc.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        desc.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams descParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        descParams.topMargin = dp(10);
        descParams.bottomMargin = dp(20);
        desc.setLayoutParams(descParams);

        Button resumeBtn = makePillButton("Start Host & Resume Games", "#2563eb", "#ffffff");
        resumeBtn.setPadding(dp(20), dp(12), dp(20), dp(12));
        resumeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        resumeBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                HostServerService.startHost(MainActivity.this);
            }
        });

        box.addView(title);
        box.addView(desc);
        box.addView(resumeBtn);
        return box;
    }

    private Button makePillButton(String text, String bgHex, String textHex) {
        Button btn = new Button(this);
        btn.setAllCaps(false);
        btn.setText(text);
        btn.setTextColor(Color.parseColor(textHex));
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
        btn.setMinHeight(0);
        btn.setMinWidth(0);
        btn.setMinimumHeight(0);
        btn.setMinimumWidth(0);
        btn.setPadding(dp(10), dp(6), dp(10), dp(6));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor(bgHex));
        bg.setCornerRadius(dp(8));
        btn.setBackground(bg);
        return btn;
    }

    private void setButtonColor(Button btn, String bgHex) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor(bgHex));
        bg.setCornerRadius(dp(8));
        btn.setBackground(bg);
    }

    private void cycleTimeout() {
        int current = HostServerService.getSavedTimeoutMinutes(this);
        int next = TIMEOUT_CHOICES[0];
        for (int i = 0; i < TIMEOUT_CHOICES.length; i++) {
            if (TIMEOUT_CHOICES[i] == current) {
                next = TIMEOUT_CHOICES[(i + 1) % TIMEOUT_CHOICES.length];
                break;
            }
        }
        HostServerService.updateTimeout(this, next);
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF_PERMISSION);
            }
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        HostServerService.setStatusObserver(this);
    }

    @Override
    protected void onPause() {
        HostServerService.setStatusObserver(null);
        super.onPause();
    }

    @Override
    public void onHostStatusChanged(final boolean running, final String primaryUrl, final int roomCount,
                                    final long idleRemainingSec, final int timeoutMins, final String lastError) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                int savedTimeout = HostServerService.getSavedTimeoutMinutes(MainActivity.this);
                int shownTimeout = running ? timeoutMins : savedTimeout;
                timeoutBtn.setText(shownTimeout > 0 ? ("Idle: " + shownTimeout + "m") : "Idle: Off");

                if (running) {
                    statusTitleView.setText("Hosting · " + primaryUrl.replace("http://", ""));
                    if (idleRemainingSec >= 0) {
                        long m = idleRemainingSec / 60;
                        long s = idleRemainingSec % 60;
                        statusSubView.setText(String.format(
                            Locale.US, "%d room(s) · Auto-stop in %d:%02d", roomCount, m, s
                        ));
                    } else {
                        statusSubView.setText(roomCount + " room(s) · Auto-stop Off");
                    }
                    toggleHostBtn.setText("Stop");
                    setButtonColor(toggleHostBtn, "#9f1239");
                    stoppedPlaceholder.setVisibility(View.GONE);
                    webView.setVisibility(View.VISIBLE);

                    if (!webLoaded) {
                        webLoaded = true;
                        webView.loadUrl("http://127.0.0.1:" + HostServerService.DEFAULT_PORT);
                    }
                } else {
                    statusTitleView.setText(lastError != null ? "Host Error" : "Host Stopped (Saved)");
                    statusSubView.setText(lastError != null ? lastError : "Tap Start to host on Wi-Fi or Hotspot");
                    toggleHostBtn.setText("Start");
                    setButtonColor(toggleHostBtn, "#0f766e");
                    webLoaded = false;
                    webView.setVisibility(View.GONE);
                    stoppedPlaceholder.setVisibility(View.VISIBLE);
                }
            }
        });
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        ));
    }
}
