package com.vivek.movies;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Vibrator;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    private static final String HOST = "app.vivek.local";
    private static final String BASE_URL = "https://app.vivek.local/index.html";
    private static final String UPSTREAM = "https://embed.reelsdownload.online";
    private WebView webView;
    private boolean barsHidden = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        applyBars();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#07070a"));
        try {
            getWindow().setBackgroundDrawableResource(R.drawable.splash);
        } catch (Exception ignored) {}
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString("Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");

        webView.addJavascriptInterface(new Bridge(), "VivekNative");
        webView.setWebViewClient(new Client());
        setContentView(webView);
        webView.loadUrl(BASE_URL);
    }

    private void applyBars() {
        Window w = getWindow();
        if (w == null) return;
        int ink = Color.parseColor("#07070a");
        w.setStatusBarColor(ink);
        w.setNavigationBarColor(ink);
        if (barsHidden) {
            w.getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            );
        }
    }

    private boolean launchVideoInVlc(String mediaUrl, String title, boolean chooseAny) {
        if (mediaUrl == null || mediaUrl.isEmpty()) return false;
        if (!chooseAny) {
            try {
                Intent vlc = new Intent(Intent.ACTION_VIEW);
                vlc.setDataAndType(Uri.parse(mediaUrl), "video/*");
                vlc.setPackage("org.videolan.vlc");
                if (title != null && !title.isEmpty()) {
                    vlc.putExtra("title", title);
                }
                vlc.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(vlc);
                return true;
            } catch (Exception ignored) {}
        }
        try {
            Intent gen = new Intent(Intent.ACTION_VIEW);
            gen.setDataAndType(Uri.parse(mediaUrl), "video/*");
            if (title != null && !title.isEmpty()) {
                gen.putExtra("title", title);
            }
            Intent chooser = Intent.createChooser(gen, "Play 4K in VLC / External Player");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(chooser);
            return true;
        } catch (Exception ignored2) {
            return false;
        }
    }

    private final class Bridge {
        @JavascriptInterface
        public String platform() {
            return "android";
        }

        @JavascriptInterface
        public void haptic() {
            try {
                Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v != null && v.hasVibrator()) {
                    v.vibrate(18);
                }
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void immersive() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    barsHidden = true;
                    applyBars();
                }
            });
        }

        @JavascriptInterface
        public void ready() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) {
                        webView.setBackgroundColor(Color.parseColor("#07070a"));
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean openExternal(String url, String title) {
            return launchVideoInVlc(url, title, false);
        }

        @JavascriptInterface
        public boolean openChooser(String url, String title) {
            return launchVideoInVlc(url, title, true);
        }
    }

    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            if (req == null || req.getUrl() == null) return false;
            Uri uri = req.getUrl();
            String url = uri.toString();
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
            if (("https".equals(scheme) || "http".equals(scheme)) && HOST.equalsIgnoreCase(uri.getHost())) {
                return false;
            }
            if ("vlc".equals(scheme)) {
                String clean = url.replaceFirst("^vlc://", "");
                return launchVideoInVlc(clean, "", false);
            }
            if ("intent".equals(scheme)) {
                try {
                    Intent intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        startActivity(intent);
                        return true;
                    } catch (Exception notInstalled) {
                        Uri data = intent.getData();
                        if (data != null && launchVideoInVlc(data.toString(), "", false)) {
                            return true;
                        }
                        String pkg = intent.getPackage();
                        if (pkg != null && !pkg.isEmpty()) {
                            Intent mkt = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg));
                            mkt.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(mkt);
                            return true;
                        }
                    }
                } catch (Exception ignored) {}
                return true;
            }
            try {
                Intent ext = new Intent(Intent.ACTION_VIEW, uri);
                ext.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(ext);
            } catch (Exception ignored) {}
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            if (req == null || req.getUrl() == null) return null;
            Uri uri = req.getUrl();
            if (!HOST.equalsIgnoreCase(uri.getHost())) return null;
            String p = uri.getPath();
            if (p == null || p.isEmpty() || "/".equals(p)) p = "/index.html";
            if (p.startsWith("/api/") || p.startsWith("/api2/") || p.startsWith("/api3/")) {
                return proxyUpstream(UPSTREAM + p + (uri.getQuery() != null ? "?" + uri.getQuery() : ""));
            }
            if (p.startsWith("/")) p = p.substring(1);
            try {
                AssetManager am = getAssets();
                InputStream is = am.open(p);
                byte[] bytes = readAll(is);
                if ("index.html".equals(p)) {
                    String html = new String(bytes, "UTF-8");
                    if (!html.contains("VIVEK_NATIVE")) {
                        html = html.replace("<head>", "<head><script>window.VIVEK_NATIVE=true;</script>");
                    }
                    bytes = html.getBytes("UTF-8");
                }
                Map<String, String> hdrs = new HashMap<>();
                hdrs.put("Access-Control-Allow-Origin", "*");
                hdrs.put("Cache-Control", "no-store");
                return new WebResourceResponse(mimeFor(p), "UTF-8", 200, "OK", hdrs, new ByteArrayInputStream(bytes));
            } catch (IOException ignored) {
                return null;
            }
        }
    }

    private static WebResourceResponse proxyUpstream(String targetUrl) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(targetUrl).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(12000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("Accept", "application/json, text/plain, */*");
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36");
            int code = conn.getResponseCode();
            InputStream is = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            byte[] data = is != null ? readAll(is) : "{\"error\":\"upstream\"}".getBytes("UTF-8");
            Map<String, String> hdrs = new HashMap<>();
            hdrs.put("Access-Control-Allow-Origin", "*");
            hdrs.put("Cache-Control", "no-store");
            return new WebResourceResponse("application/json", "UTF-8", code, "OK", hdrs, new ByteArrayInputStream(data));
        } catch (Exception e) {
            try {
                byte[] err = "{\"error\":\"upstream\"}".getBytes("UTF-8");
                Map<String, String> hdrs = new HashMap<>();
                hdrs.put("Access-Control-Allow-Origin", "*");
                return new WebResourceResponse("application/json", "UTF-8", 502, "Bad Gateway", hdrs, new ByteArrayInputStream(err));
            } catch (Exception ignored) {
                return null;
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static byte[] readAll(InputStream is) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) != -1) out.write(buf, 0, n);
        is.close();
        return out.toByteArray();
    }

    private static String mimeFor(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js")) return "application/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".json")) return "application/json";
        if (path.endsWith(".webmanifest")) return "application/manifest+json";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
        if (path.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        applyBars();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) webView.destroy();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }
}
