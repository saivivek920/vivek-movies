package com.vivekmovies.app;

import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public class ApiClient {
    public static final String DEFAULT_BASE = "https://vivekmovies.vercel.app";
    private static final ExecutorService POOL = Executors.newFixedThreadPool(4);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final LruCache<String, CacheEntry> CACHE = new LruCache<>(64);

    private static final class CacheEntry {
        final JSONObject data;
        final long expiresAt;
        CacheEntry(JSONObject d, long ttlMs) { data = d; expiresAt = System.currentTimeMillis() + ttlMs; }
    }

    public interface Callback {
        void onResult(JSONObject json, String err);
    }

    public static String absUrl(String relOrAbs) {
        if (relOrAbs == null || relOrAbs.isEmpty()) return "";
        if (relOrAbs.startsWith("http://") || relOrAbs.startsWith("https://")) return relOrAbs;
        return DEFAULT_BASE + (relOrAbs.startsWith("/") ? relOrAbs : "/" + relOrAbs);
    }

    public static void clearCache() {
        CACHE.evictAll();
    }

    public static void getJson(String pathOrUrl, long ttlMs, boolean bypassCache, Callback cb) {
        final String fullUrl = absUrl(pathOrUrl);
        if (!bypassCache && ttlMs > 0) {
            CacheEntry hit = CACHE.get(fullUrl);
            if (hit != null && hit.expiresAt > System.currentTimeMillis()) {
                MAIN.post(() -> cb.onResult(hit.data, null));
                return;
            }
        }
        POOL.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL u = new URL(fullUrl);
                conn = (HttpURLConnection) u.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("User-Agent", "VivekMoviesAndroid/3.0");
                int code = conn.getResponseCode();
                BufferedReader br = new BufferedReader(new InputStreamReader(
                    code >= 400 ? conn.getErrorStream() : conn.getInputStream(), StandardCharsets.UTF_8));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
                br.close();
                JSONObject obj = new JSONObject(sb.toString());
                if (code >= 400 || !obj.optBoolean("ok", true)) {
                    String err = obj.optString("error", "HTTP " + code);
                    MAIN.post(() -> cb.onResult(obj, err));
                    return;
                }
                if (ttlMs > 0) CACHE.put(fullUrl, new CacheEntry(obj, ttlMs));
                MAIN.post(() -> cb.onResult(obj, null));
            } catch (Exception ex) {
                MAIN.post(() -> cb.onResult(null, ex.getMessage() != null ? ex.getMessage() : "Network error"));
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    public static void getHome(int page, boolean refresh, Callback cb) {
        getJson("/api/home?page=" + Math.max(1, page) + (refresh ? "&refresh=1" : ""), 60_000, refresh, cb);
    }

    public static void getCategory(String slug, int page, String mode, boolean refresh, Callback cb) {
        StringBuilder q = new StringBuilder("/api/category/").append(slug).append("?page=").append(Math.max(1, page));
        if (mode != null && !mode.isEmpty()) q.append("&mode=").append(mode);
        if (refresh) q.append("&refresh=1");
        getJson(q.toString(), 60_000, refresh, cb);
    }

    public static void search(String query, Callback cb) {
        try {
            String enc = URLEncoder.encode(query == null ? "" : query.trim(), "UTF-8");
            getJson("/api/search?q=" + enc + "&limit=48", 45_000, false, cb);
        } catch (Exception e) {
            cb.onResult(null, e.getMessage());
        }
    }

    public static void getMovie(String slug, Callback cb) {
        getJson("/api/movie/" + slug, 180_000, false, cb);
    }

    public static void getStream(String slug, String ep, boolean refresh, Callback cb) {
        StringBuilder q = new StringBuilder("/api/stream/").append(slug).append("?json=1");
        if (ep != null && !ep.isEmpty()) q.append("&ep=").append(ep);
        if (refresh) q.append("&refresh=1");
        getJson(q.toString(), 30_000, refresh, cb);
    }

    public static void getSubSeg(String mediaUrl, int trackNum, int startSec, int durSec, Callback cb) {
        try {
            String enc = URLEncoder.encode(mediaUrl, "UTF-8");
            String url = "/api/sub-seg?u=" + enc + "&track=" + trackNum + "&start=" + startSec + "&dur=" + durSec;
            getJson(url, 300_000, false, cb);
        } catch (Exception e) {
            cb.onResult(null, e.getMessage());
        }
    }
}
