package com.vivekmovies.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;

public class DetailActivity extends Activity {
    public static final String EXTRA_SLUG = "slug";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_IMAGE = "image";

    private String slug = "";
    private String titleHint = "";
    private String imageHint = "";
    private JSONObject movieData = null;
    private LocalStore store;

    private LinearLayout bodyLayout;
    private ProgressBar loadingBar;
    private Button listBtn;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setStatusBarColor(UiKit.BG);
        getWindow().setNavigationBarColor(UiKit.BG);

        store = new LocalStore(this);
        slug = getIntent().getStringExtra(EXTRA_SLUG);
        titleHint = getIntent().getStringExtra(EXTRA_TITLE);
        imageHint = getIntent().getStringExtra(EXTRA_IMAGE);
        if (slug == null) slug = "";
        if (titleHint == null) titleHint = "Loading...";
        if (imageHint == null) imageHint = "";

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(UiKit.BG);

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        bodyLayout = new LinearLayout(this);
        bodyLayout.setOrientation(LinearLayout.VERTICAL);
        bodyLayout.setPadding(0, 0, 0, UiKit.dp(this, 36));
        scroll.addView(bodyLayout);
        root.addView(scroll);

        loadingBar = new ProgressBar(this);
        root.addView(loadingBar, new FrameLayout.LayoutParams(
            UiKit.dp(this, 38), UiKit.dp(this, 38), Gravity.CENTER));

        setContentView(root);
        fetchMovie();
    }

    private void fetchMovie() {
        loadingBar.setVisibility(View.VISIBLE);
        ApiClient.getMovie(slug, (json, err) -> {
            loadingBar.setVisibility(View.GONE);
            if (json == null || err != null) {
                Toast.makeText(this, "Failed to load details: " + (err == null ? "error" : err), Toast.LENGTH_LONG).show();
                renderFallback();
                return;
            }
            movieData = json;
            renderDetails();
        });
    }

    private void renderFallback() {
        bodyLayout.removeAllViews();
        addBackRow(titleHint);
        Button retry = makeActionBtn("Retry", true);
        retry.setOnClickListener(v -> fetchMovie());
        LinearLayout box = new LinearLayout(this);
        box.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 24), UiKit.dp(this, 16), 0);
        box.addView(retry);
        bodyLayout.addView(box);
    }

    private void addBackRow(String title) {
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(UiKit.dp(this, 12), UiKit.dp(this, 12), UiKit.dp(this, 12), UiKit.dp(this, 8));

        Button back = new Button(this);
        back.setText("‹ Back");
        back.setTextColor(Color.WHITE);
        back.setAllCaps(false);
        back.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 10, UiKit.BORDER, 1));
        back.setPadding(UiKit.dp(this, 14), UiKit.dp(this, 6), UiKit.dp(this, 14), UiKit.dp(this, 6));
        back.setOnClickListener(v -> finish());
        top.addView(back);

        TextView tv = new TextView(this);
        tv.setText(title);
        tv.setTextColor(UiKit.DIM);
        tv.setTextSize(13);
        tv.setSingleLine(true);
        tv.setPadding(UiKit.dp(this, 12), 0, 0, 0);
        top.addView(tv, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        bodyLayout.addView(top);
    }

    private void renderDetails() {
        bodyLayout.removeAllViews();
        String title = movieData.optString("cleanTitle", movieData.optString("title", titleHint));
        String poster = movieData.optString("image", imageHint);
        addBackRow(title);

        // Hero Banner Poster + Backdrop
        FrameLayout banner = new FrameLayout(this);
        banner.setBackgroundColor(UiKit.SURFACE);
        ImageView bg = new ImageView(this);
        bg.setScaleType(ImageView.ScaleType.CENTER_CROP);
        bg.setAlpha(0.32f);
        banner.addView(bg, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, UiKit.dp(this, 240)));
        ImageLoader.load(bg, poster, 600);

        LinearLayout headContent = new LinearLayout(this);
        headContent.setOrientation(LinearLayout.HORIZONTAL);
        headContent.setGravity(Gravity.CENTER_VERTICAL);
        headContent.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 18), UiKit.dp(this, 16), UiKit.dp(this, 18));

        ImageView pv = new ImageView(this);
        pv.setScaleType(ImageView.ScaleType.CENTER_CROP);
        pv.setBackground(UiKit.roundBg(this, UiKit.SURFACE_HI, 10, UiKit.BORDER, 1));
        pv.setClipToOutline(true);
        headContent.addView(pv, new LinearLayout.LayoutParams(UiKit.dp(this, 118), UiKit.dp(this, 174)));
        ImageLoader.load(pv, poster, 300);

        LinearLayout meta = new LinearLayout(this);
        meta.setOrientation(LinearLayout.VERTICAL);
        meta.setPadding(UiKit.dp(this, 14), 0, 0, 0);

        TextView tvTitle = new TextView(this);
        tvTitle.setText(title);
        tvTitle.setTextColor(Color.WHITE);
        tvTitle.setTextSize(20);
        tvTitle.setTypeface(null, Typeface.BOLD);
        meta.addView(tvTitle);

        String yr = movieData.optString("year", "");
        String imdb = movieData.optString("imdbRating", "");
        String type = movieData.optString("type", "Movie");
        StringBuilder chipStr = new StringBuilder();
        if (!yr.isEmpty()) chipStr.append(yr);
        if (!type.isEmpty()) chipStr.append(chipStr.length() > 0 ? "  ·  " : "").append(type);
        if (!imdb.isEmpty()) chipStr.append(chipStr.length() > 0 ? "  ·  " : "").append("★ IMDb ").append(imdb);
        if (chipStr.length() > 0) {
            TextView tvMeta = new TextView(this);
            tvMeta.setText(chipStr.toString());
            tvMeta.setTextColor(UiKit.GOLD);
            tvMeta.setTextSize(12.5f);
            tvMeta.setTypeface(null, Typeface.BOLD);
            tvMeta.setPadding(0, UiKit.dp(this, 5), 0, 0);
            meta.addView(tvMeta);
        }

        String langs = UiKit.joinLangs(movieData.optJSONArray("languages"), 5);
        if (!langs.isEmpty()) {
            TextView tvLang = new TextView(this);
            tvLang.setText("Audio: " + langs);
            tvLang.setTextColor(UiKit.TEXT);
            tvLang.setTextSize(12);
            tvLang.setPadding(0, UiKit.dp(this, 5), 0, 0);
            meta.addView(tvLang);
        }

        String genre = movieData.optString("genre", "");
        if (!genre.isEmpty()) {
            TextView tvGenre = new TextView(this);
            tvGenre.setText(genre);
            tvGenre.setTextColor(UiKit.DIM);
            tvGenre.setTextSize(12);
            tvGenre.setPadding(0, UiKit.dp(this, 4), 0, 0);
            meta.addView(tvGenre);
        }

        headContent.addView(meta, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        banner.addView(headContent);
        bodyLayout.addView(banner);

        // Action Buttons Row
        LinearLayout actRow = new LinearLayout(this);
        actRow.setOrientation(LinearLayout.HORIZONTAL);
        actRow.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 14), UiKit.dp(this, 16), UiKit.dp(this, 8));

        Button watchBtn = makeActionBtn("▶  Watch Now", true);
        watchBtn.setOnClickListener(v -> launchStream(null));
        actRow.addView(watchBtn, new LinearLayout.LayoutParams(0, UiKit.dp(this, 46), 1.4f));

        View g1 = new View(this);
        actRow.addView(g1, new LinearLayout.LayoutParams(UiKit.dp(this, 10), 1));

        listBtn = makeActionBtn(store.isInMyList(slug) ? "✓ In List" : "+ My List", false);
        listBtn.setOnClickListener(v -> {
            boolean added = store.toggleMyList(movieData);
            listBtn.setText(added ? "✓ In List" : "+ My List");
            Toast.makeText(this, added ? "Added to My List" : "Removed from My List", Toast.LENGTH_SHORT).show();
        });
        actRow.addView(listBtn, new LinearLayout.LayoutParams(0, UiKit.dp(this, 46), 1f));
        bodyLayout.addView(actRow);

        // Plot & Cast
        String plot = movieData.optString("plot", "");
        if (!plot.isEmpty()) {
            TextView tvPlot = new TextView(this);
            tvPlot.setText(plot);
            tvPlot.setTextColor(UiKit.DIM);
            tvPlot.setTextSize(13.5f);
            tvPlot.setLineSpacing(UiKit.dp(this, 4), 1f);
            tvPlot.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 10), UiKit.dp(this, 16), UiKit.dp(this, 6));
            bodyLayout.addView(tvPlot);
        }

        String stars = movieData.optString("stars", "");
        String dir = movieData.optString("director", "");
        if (!stars.isEmpty() || !dir.isEmpty()) {
            LinearLayout castBox = new LinearLayout(this);
            castBox.setOrientation(LinearLayout.VERTICAL);
            castBox.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 12, UiKit.BORDER, 1));
            int p = UiKit.dp(this, 12);
            castBox.setPadding(p, p, p, p);
            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            clp.setMargins(UiKit.dp(this, 16), UiKit.dp(this, 8), UiKit.dp(this, 16), UiKit.dp(this, 8));
            if (!dir.isEmpty()) {
                TextView dv = new TextView(this);
                dv.setText("Director: " + dir);
                dv.setTextColor(UiKit.TEXT);
                dv.setTextSize(12.5f);
                castBox.addView(dv);
            }
            if (!stars.isEmpty()) {
                TextView sv = new TextView(this);
                sv.setText("Cast: " + stars);
                sv.setTextColor(UiKit.DIM);
                sv.setTextSize(12.5f);
                sv.setPadding(0, UiKit.dp(this, 4), 0, 0);
                castBox.addView(sv);
            }
            bodyLayout.addView(castBox, clp);
        }

        // Episodes Section (for Web Series)
        JSONArray eps = movieData.optJSONArray("episodes");
        if (eps != null && eps.length() > 0) {
            bodyLayout.addView(UiKit.makeSectionHeader(this, "SERIES EPISODES", "Episodes (" + eps.length() + ")", null));
            for (int i = 0; i < eps.length(); i++) {
                JSONObject ep = eps.optJSONObject(i);
                if (ep == null) continue;
                final String epNum = String.valueOf(ep.optInt("episode", i + 1));
                LinearLayout row = new LinearLayout(this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 10, UiKit.BORDER, 1));
                int p = UiKit.dp(this, 12);
                row.setPadding(p, p, p, p);
                LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                rlp.setMargins(UiKit.dp(this, 16), 0, UiKit.dp(this, 16), UiKit.dp(this, 8));

                TextView epTitle = new TextView(this);
                String lbl = ep.optString("label", "");
                epTitle.setText("Episode " + epNum + (lbl.isEmpty() ? "" : (" · " + lbl)));
                epTitle.setTextColor(Color.WHITE);
                epTitle.setTextSize(13.5f);
                epTitle.setTypeface(null, Typeface.BOLD);
                row.addView(epTitle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

                Button pBtn = makeActionBtn("▶ Play", true);
                pBtn.setOnClickListener(v -> launchStream(epNum));
                row.addView(pBtn);

                View g = new View(this);
                row.addView(g, new LinearLayout.LayoutParams(UiKit.dp(this, 6), 1));

                Button dBtn = makeActionBtn("↓", false);
                dBtn.setOnClickListener(v -> enqueueDownload(title + " EP" + epNum, "EP" + epNum, "",
                    ApiClient.absUrl(ep.optString("download_endpoint"))));
                row.addView(dBtn);
                bodyLayout.addView(row, rlp);
            }
        }

        // Download Section (WITH accurate file sizes ONLY in Downloads!)
        JSONArray quals = movieData.optJSONArray("qualities");
        if (quals != null && quals.length() > 0) {
            bodyLayout.addView(UiKit.makeSectionHeader(this, "OFFLINE DOWNLOADS", "Download Files & Sizes", null));
            for (int i = 0; i < quals.length(); i++) {
                JSONObject q = quals.optJSONObject(i);
                if (q == null) continue;
                String qName = q.optString("quality", "HD");
                JSONArray files = q.optJSONArray("files");
                String sz = "";
                String dlEp = "/api/download/" + Uri.encode(slug) + "?q=" + Uri.encode(qName);
                String dlLabel = qName;
                if (files != null && files.length() > 0) {
                    JSONObject f0 = files.optJSONObject(0);
                    if (f0 != null) {
                        sz = f0.optString("size", "");
                        String l = f0.optString("label", "");
                        if (!l.isEmpty()) dlLabel = l;
                        if (!f0.optString("endpoint", "").isEmpty()) dlEp = f0.optString("endpoint");
                    }
                }
                LinearLayout dlRow = new LinearLayout(this);
                dlRow.setOrientation(LinearLayout.HORIZONTAL);
                dlRow.setGravity(Gravity.CENTER_VERTICAL);
                dlRow.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 12, UiKit.BORDER, 1));
                int p = UiKit.dp(this, 12);
                dlRow.setPadding(p, p, p, p);
                LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                dlp.setMargins(UiKit.dp(this, 16), 0, UiKit.dp(this, 16), UiKit.dp(this, 8));

                LinearLayout infoCol = new LinearLayout(this);
                infoCol.setOrientation(LinearLayout.VERTICAL);
                TextView qv = new TextView(this);
                qv.setText(qName + (sz.isEmpty() ? "" : (" · " + sz)));
                qv.setTextColor(Color.WHITE);
                qv.setTextSize(14);
                qv.setTypeface(null, Typeface.BOLD);
                infoCol.addView(qv);

                TextView lv = new TextView(this);
                lv.setText(dlLabel);
                lv.setTextColor(UiKit.DIM);
                lv.setTextSize(11.5f);
                infoCol.addView(lv);
                dlRow.addView(infoCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

                final String finalEp = ApiClient.absUrl(dlEp);
                final String finalSz = sz;
                Button dlBtn = makeActionBtn("↓ Download", false);
                dlBtn.setOnClickListener(v -> enqueueDownload(title, qName, finalSz, finalEp));
                dlRow.addView(dlBtn);
                bodyLayout.addView(dlRow, dlp);
            }
        }

        // Screenshots horizontal strip
        JSONArray shots = movieData.optJSONArray("screenshots");
        if (shots != null && shots.length() > 0) {
            bodyLayout.addView(UiKit.makeSectionHeader(this, "PREVIEW", "Screenshots", null));
            HorizontalScrollView hsv = new HorizontalScrollView(this);
            hsv.setHorizontalScrollBarEnabled(false);
            LinearLayout strip = new LinearLayout(this);
            strip.setOrientation(LinearLayout.HORIZONTAL);
            strip.setPadding(UiKit.dp(this, 16), 0, UiKit.dp(this, 16), UiKit.dp(this, 8));
            for (int i = 0; i < Math.min(shots.length(), 8); i++) {
                String sUrl = shots.optString(i);
                if (sUrl.isEmpty()) continue;
                ImageView iv = new ImageView(this);
                iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
                iv.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 10, UiKit.BORDER, 1));
                iv.setClipToOutline(true);
                LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(UiKit.dp(this, 220), UiKit.dp(this, 124));
                ilp.setMargins(0, 0, UiKit.dp(this, 10), 0);
                strip.addView(iv, ilp);
                ImageLoader.load(iv, "/img?u=" + Uri.encode(sUrl), 440);
            }
            hsv.addView(strip);
            bodyLayout.addView(hsv);
        }
    }

    private Button makeActionBtn(String text, boolean primary) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextColor(Color.WHITE);
        b.setTextSize(13.5f);
        b.setTypeface(null, Typeface.BOLD);
        b.setAllCaps(false);
        b.setBackground(primary ? UiKit.redGradientBg(this, 10) : UiKit.roundBg(this, UiKit.SURFACE_HI, 10, UiKit.BORDER, 1));
        b.setPadding(UiKit.dp(this, 14), UiKit.dp(this, 8), UiKit.dp(this, 14), UiKit.dp(this, 8));
        b.setMinimumHeight(0);
        b.setMinHeight(0);
        return b;
    }

    private void launchStream(String ep) {
        if (movieData == null) return;
        JSONArray eps = movieData.optJSONArray("episodes");
        if ((ep == null || ep.isEmpty()) && eps != null && eps.length() > 0) {
            String watch = movieData.optJSONObject("stream") != null ? movieData.optJSONObject("stream").optString("watch") : "";
            if (watch.isEmpty()) ep = String.valueOf(eps.optJSONObject(0).optInt("episode", 1));
        }
        final String useEp = ep == null ? "" : ep;
        loadingBar.setVisibility(View.VISIBLE);
        ApiClient.getStream(slug, useEp, false, (json, err) -> {
            loadingBar.setVisibility(View.GONE);
            if (json == null || err != null || !json.optBoolean("ok", false)) {
                Toast.makeText(this, "Stream unavailable: " + (err != null ? err : "Use Download below"), Toast.LENGTH_LONG).show();
                return;
            }
            String title = movieData.optString("cleanTitle", movieData.optString("title", titleHint));
            String fileUrl = json.optString("file", "");
            String playUrl = !fileUrl.isEmpty() ? fileUrl : ApiClient.absUrl(json.optString("playlist", ""));
            int resumeSec = store.getSavedProgressSec(slug, useEp);

            Intent intent = new Intent(this, PlayerActivity.class);
            intent.putExtra(PlayerActivity.EXTRA_URL, playUrl);
            intent.putExtra(PlayerActivity.EXTRA_TITLE, title + (useEp.isEmpty() ? "" : (" · EP " + useEp)));
            intent.putExtra(PlayerActivity.EXTRA_SUB, movieData.optString("year", "") + " · " + UiKit.joinLangs(movieData.optJSONArray("languages"), 3));
            intent.putExtra(PlayerActivity.EXTRA_SLUG, slug);
            intent.putExtra(PlayerActivity.EXTRA_EP, useEp);
            intent.putExtra(PlayerActivity.EXTRA_IMAGE, movieData.optString("image", imageHint));
            intent.putExtra(PlayerActivity.EXTRA_START_SEC, resumeSec);
            intent.putExtra(PlayerActivity.EXTRA_PREFER_LANG, store.getPreferLang());
            intent.putExtra(PlayerActivity.EXTRA_SOURCES_JSON, json.toString());
            startActivity(intent);
        });
    }

    private void enqueueDownload(String title, String quality, String size, String url) {
        try {
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            String safeName = (title + "_" + quality).replaceAll("[^a-zA-Z0-9._-]+", "_") + ".mkv";
            req.setTitle(title + " (" + quality + (size.isEmpty() ? "" : " · " + size) + ")");
            req.setDescription("VIVEK MOVIES Download");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "VivekMovies/" + safeName);
            req.allowScanningByMediaScanner();
            if (dm != null) {
                dm.enqueue(req);
                store.recordDownload(title, quality, size, url);
                Toast.makeText(this, "Downloading " + quality + (size.isEmpty() ? "" : " (" + size + ")") + " to Downloads/VivekMovies", Toast.LENGTH_LONG).show();
            }
        } catch (Exception ex) {
            new AlertDialog.Builder(this, AlertDialog.THEME_DEVICE_DEFAULT_DARK)
                .setTitle("Download Failed")
                .setMessage("Could not queue download: " + ex.getMessage())
                .setPositiveButton("Open in Browser", (d, w) -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))))
                .setNegativeButton("Close", null).show();
        }
    }
}
