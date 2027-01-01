package com.nisfeb.kinora;

import android.app.Activity;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

/**
 * Kinora's web client in its TV layout, full screen. This shell knows only the
 * address. Signing in, limits and playing are the web client's and the
 * gateway's work, as in any browser.
 */
public class MainActivity extends Activity {
    // Is this the first page, with nothing open over it? Then Back leaves the app.
    private static final String AT_HOME = "location.hash.length<3&&!document.querySelector('[data-trap],[role=menu]')";
    private static final String PLAYING = "!!document.querySelector('[data-awake]')||[...document.querySelectorAll('video,audio')].some(v=>!v.paused)";
    private static final String PAUSE = "document.querySelectorAll('video,audio').forEach(v=>v.pause())";

    private final Handler ui = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private String origin;
    private WebView web;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        prefs = getSharedPreferences("kinora", MODE_PRIVATE);
        origin = prefs.getString("origin", null);
        if (origin == null) ask(null); else show();
    }

    // ---- the address

    private void ask(String problem) {
        drop();
        int pad = dp(48);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setPadding(pad * 2, pad, pad * 2, pad);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.icon);
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(dp(64), dp(64));
        at.bottomMargin = dp(20);
        box.addView(logo, at);
        box.addView(text(getString(R.string.ask), 32));
        box.addView(text(getString(R.string.help), 18));
        EditText field = new EditText(this);
        field.setSingleLine();
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        field.setImeOptions(EditorInfo.IME_ACTION_GO);
        field.setHint(R.string.hint);
        field.setContentDescription(getString(R.string.ask));
        field.setTextSize(24);
        field.setText(origin);
        box.addView(field);
        TextView said = text(problem == null ? "" : problem, 18);
        said.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        Button go = new Button(this);
        go.setText(R.string.connect);
        go.setTextSize(20);
        go.setTextColor(getColorStateList(R.color.button_text));
        go.setBackgroundTintList(getColorStateList(R.color.button));
        go.setOnClickListener(v -> connect(field.getText().toString(), said, go));
        field.setOnEditorActionListener((v, id, e) -> { if (go.isEnabled()) go.performClick(); return false; });
        box.addView(go, new LinearLayout.LayoutParams(dp(240), LinearLayout.LayoutParams.WRAP_CONTENT));
        box.addView(said);
        setContentView(box);
        (problem == null ? field : go).requestFocus();
    }

    private TextView text(String s, int size) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(size);
        t.setPadding(0, 0, 0, dp(16));
        return t;
    }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private void connect(String typed, TextView said, Button go) {
        String to = Address.origin(typed);
        if (to == null) { said.setText(R.string.bad); return; }
        said.setText(R.string.trying);
        go.setEnabled(false);
        new Thread(() -> {
            int wrong = probe(to);
            ui.post(() -> {
                if (isDestroyed() || web != null) return;
                go.setEnabled(true);
                if (wrong != 0) { said.setText(getString(wrong, to)); go.requestFocus(); return; }
                origin = to;
                prefs.edit().putString("origin", to).apply();
                show();
            });
        }).start();
    }

    /** 0 when a Kinora answers there, else what to say. */
    private static int probe(String to) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(to + "/api/me").openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(15000);
            c.setInstanceFollowRedirects(false);
            try {
                if (c.getResponseCode() != 200) return R.string.other;
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                try (InputStream in = c.getInputStream()) {
                    for (int n; out.size() < 65536 && (n = in.read(buf)) > 0;) out.write(buf, 0, n);
                }
                JSONObject me = new JSONObject(out.toString("UTF-8"));
                return me.has("ship") && me.has("state") ? 0 : R.string.other;
            } catch (org.json.JSONException e) {
                return R.string.other;
            } finally {
                c.disconnect();
            }
        } catch (Exception e) {
            return R.string.none;
        }
    }

    // ---- the client

    private void show() {
        drop();
        web = new WebView(this);
        web.setBackgroundColor(0xff0d0e14);
        settle(web);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (Address.same(origin, r.getUrl().toString())) return false;
                if (r.isForMainFrame() && r.isRedirect()) again(v); // else the screen stays empty
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame() && v == web) ui.post(() -> { if (v == web) ask(getString(R.string.none, origin)); });
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
                if (r.isForMainFrame()) again(v);
            }
            private void again(WebView v) {
                ui.post(() -> { if (v == web && v != null) ask(getString(R.string.other, origin)); });
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                if (v == web) show(); // the old one is dropped there
                return true;
            }
        });
        setContentView(web);
        web.requestFocus();
        web.loadUrl(origin + "/?layout=tv");
        ui.post(awake);
    }

    /** What every page of Kinora gets, here and in the screen saver. */
    static void settle(WebView web) {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.setWebChromeClient(new WebChromeClient() {
            // Else Android draws its own grey play button on a film that has no picture yet.
            @Override public Bitmap getDefaultVideoPoster() { return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888); }
        });
    }

    private void drop() {
        ui.removeCallbacks(awake);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (web == null) return;
        WebView old = web;
        web = null;
        setContentView(new View(this));
        old.destroy();
    }

    // The screen saver stays away while a film, music or a slideshow plays, and only then: it would end the music.
    private final Runnable awake = new Runnable() {
        @Override public void run() {
            if (web == null) return;
            web.evaluateJavascript(PLAYING, v -> {
                if ("true".equals(v)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
            ui.postDelayed(this, 10_000);
        }
    };

    // The web client closes, cancels and goes back on Escape. A page that no longer answers can still be left.
    private boolean leaving;
    private boolean held; // Back was held down until the address came up, and is not up yet
    @Override public boolean dispatchKeyEvent(KeyEvent e) {
        if (held && e.getKeyCode() == KeyEvent.KEYCODE_BACK) {
            held = e.getAction() != KeyEvent.ACTION_UP;
            return true;
        }
        if (web == null) return super.dispatchKeyEvent(e);
        if (e.getKeyCode() == KeyEvent.KEYCODE_MENU) {
            if (e.getAction() == KeyEvent.ACTION_UP) ask(null);
            return true;
        }
        if (e.getKeyCode() != KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(e);
        // many remotes have no Menu key
        if (e.isLongPress()) { held = true; ask(null); return true; }
        if (e.getAction() == KeyEvent.ACTION_UP) {
            if (leaving) { finish(); return true; }
            leaving = true;
            WebView w = web;
            w.evaluateJavascript(AT_HOME, v -> {
                leaving = false;
                if (w != web) return;
                if ("true".equals(v)) { finish(); return; }
                w.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ESCAPE));
                w.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ESCAPE));
            });
        }
        return true;
    }

    @Override protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
        if (web == null) return;
        web.evaluateJavascript(PAUSE, null);
        web.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override protected void onDestroy() {
        drop();
        super.onDestroy();
    }
}
