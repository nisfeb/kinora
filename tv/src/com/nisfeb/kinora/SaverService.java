package com.nisfeb.kinora;

import android.os.Handler;
import android.os.Looper;
import android.service.dreams.DreamService;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Kinora's photos as the screen saver of the TV. It opens one page of the web
 * client, signed in as the app is. Any key ends it, as with every screen saver.
 */
public class SaverService extends DreamService {
    private static final int AGAIN = 30_000;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable open = this::open;
    private String origin;
    private WebView web;
    private boolean failed;

    @Override public void onAttachedToWindow() {
        super.onAttachedToWindow();
        setInteractive(false);
        setFullscreen(true);
        origin = getSharedPreferences("kinora", MODE_PRIVATE).getString("origin", null);
        open();
    }

    private void open() {
        drop();
        View dark = new View(this);
        dark.setBackgroundColor(0xff000000);
        setContentView(dark);
        if (origin == null) return; // the app was never set up: a black screen
        failed = false;
        web = new WebView(this);
        web.setBackgroundColor(0xff000000);
        MainActivity.settle(web);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (Address.same(origin, r.getUrl().toString())) return false;
                if (r.isForMainFrame()) later(v);
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) later(v);
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
                if (r.isForMainFrame()) later(v);
            }
            // Shown only when it is there, so that no error page is ever on the screen.
            @Override public void onPageFinished(WebView v, String url) {
                if (v == web && !failed && v.getParent() == null) setContentView(v);
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                later(v);
                return true;
            }
        });
        web.loadUrl(origin + "/?layout=tv#/saver");
    }

    private void later(WebView v) {
        if (v != web) return;
        failed = true;
        ui.removeCallbacks(open);
        ui.postDelayed(open, AGAIN);
    }

    private void drop() {
        ui.removeCallbacks(open);
        if (web == null) return;
        WebView old = web;
        web = null;
        if (old.getParent() != null) ((ViewGroup) old.getParent()).removeView(old);
        old.destroy();
    }

    @Override public void onDetachedFromWindow() {
        drop();
        super.onDetachedFromWindow();
    }
}
