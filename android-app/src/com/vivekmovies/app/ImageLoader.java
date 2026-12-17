package com.vivekmovies.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.widget.ImageView;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class ImageLoader {
    private static final ExecutorService POOL = Executors.newFixedThreadPool(4);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final LruCache<String, Bitmap> MEM;

    static {
        final int maxKb = (int) (Runtime.getRuntime().maxMemory() / 1024);
        MEM = new LruCache<String, Bitmap>(Math.min(32768, maxKb / 6)) {
            @Override
            protected int sizeOf(String key, Bitmap bmp) {
                return bmp.getByteCount() / 1024;
            }
        };
    }

    public static void clear() {
        MEM.evictAll();
    }

    public static void load(ImageView target, String rawUrl, int maxW) {
        if (target == null) return;
        final String full = ApiClient.absUrl(rawUrl);
        target.setTag(full);
        if (full.isEmpty()) {
            target.setImageBitmap(null);
            return;
        }
        Bitmap cached = MEM.get(full);
        if (cached != null && !cached.isRecycled()) {
            target.setImageBitmap(cached);
            return;
        }
        target.setImageBitmap(null);
        POOL.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(full).openConnection();
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(15000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", "VivekMoviesAndroid/3.0");
                try (InputStream is = conn.getInputStream()) {
                    byte[] data = readBytes(is);
                    BitmapFactory.Options opt = new BitmapFactory.Options();
                    opt.inJustDecodeBounds = true;
                    BitmapFactory.decodeByteArray(data, 0, data.length, opt);
                    int sample = 1;
                    while (maxW > 0 && opt.outWidth / sample > maxW * 2) sample *= 2;
                    BitmapFactory.Options dec = new BitmapFactory.Options();
                    dec.inSampleSize = sample;
                    dec.inPreferredConfig = Bitmap.Config.RGB_565;
                    final Bitmap bmp = BitmapFactory.decodeByteArray(data, 0, data.length, dec);
                    if (bmp != null) {
                        MEM.put(full, bmp);
                        MAIN.post(() -> {
                            if (full.equals(target.getTag())) {
                                target.setImageBitmap(bmp);
                            }
                        });
                    }
                }
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private static byte[] readBytes(InputStream is) throws Exception {
        java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) baos.write(buf, 0, n);
        return baos.toByteArray();
    }
}
