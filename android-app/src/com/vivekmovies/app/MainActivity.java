package com.vivekmovies.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private LocalStore store;
    private FrameLayout contentHost;
    private ProgressBar globalLoader;
    private LinearLayout bottomNav;

    private int activeTab = 0; // 0=Home, 1=OTT & Genres, 2=Search, 3=Library, 4=Settings
    private final String[] tabLabels = {"Home", "Browse", "Search", "Library", "Settings"};
    private final String[] tabIcons = {"⌂", "❖", "⌕", "▤", "⚙"};
    private final TextView[] navViews = new TextView[5];

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable searchRun;
    private String activeBrowseSlug = "";
    private String activeBrowseTitle = "";
    private int browsePage = 1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setStatusBarColor(UiKit.BG);
        getWindow().setNavigationBarColor(Color.parseColor("#0B0D14"));

        store = new LocalStore(this);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(UiKit.BG);

        // Top Brand Header
        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setBackgroundColor(Color.parseColor("#0A0B10"));
        header.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 12), UiKit.dp(this, 12), UiKit.dp(this, 12));

        TextView logoBadge = new TextView(this);
        logoBadge.setText("V");
        logoBadge.setTextColor(Color.WHITE);
        logoBadge.setTextSize(16);
        logoBadge.setTypeface(null, Typeface.BOLD);
        logoBadge.setGravity(Gravity.CENTER);
        logoBadge.setBackground(UiKit.redGradientBg(this, 8));
        header.addView(logoBadge, new LinearLayout.LayoutParams(UiKit.dp(this, 30), UiKit.dp(this, 30)));

        TextView brand = new TextView(this);
        brand.setText("  VIVEK MOVIES");
        brand.setTextColor(Color.WHITE);
        brand.setTextSize(16.5f);
        brand.setTypeface(null, Typeface.BOLD);
        brand.setLetterSpacing(0.06f);
        header.addView(brand, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button tvBtn = new Button(this);
        tvBtn.setText("📺 TV Mode");
        tvBtn.setTextColor(UiKit.GOLD);
        tvBtn.setTextSize(11.5f);
        tvBtn.setAllCaps(false);
        tvBtn.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 8, UiKit.BORDER, 1));
        tvBtn.setPadding(UiKit.dp(this, 10), UiKit.dp(this, 5), UiKit.dp(this, 10), UiKit.dp(this, 5));
        tvBtn.setMinimumHeight(0);
        tvBtn.setMinHeight(0);
        tvBtn.setOnClickListener(v -> startActivity(new Intent(this, TvActivity.class)));
        header.addView(tvBtn);

        View g = new View(this);
        header.addView(g, new LinearLayout.LayoutParams(UiKit.dp(this, 8), 1));

        Button refBtn = new Button(this);
        refBtn.setText("↻");
        refBtn.setTextColor(Color.WHITE);
        refBtn.setTextSize(14);
        refBtn.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 8, UiKit.BORDER, 1));
        refBtn.setPadding(UiKit.dp(this, 10), UiKit.dp(this, 3), UiKit.dp(this, 10), UiKit.dp(this, 5));
        refBtn.setMinimumHeight(0);
        refBtn.setMinHeight(0);
        refBtn.setOnClickListener(v -> {
            ApiClient.clearCache();
            switchTab(activeTab, true);
            Toast.makeText(this, "Refreshing catalog...", Toast.LENGTH_SHORT).show();
        });
        header.addView(refBtn);
        root.addView(header);

        // Body Host
        contentHost = new FrameLayout(this);
        globalLoader = new ProgressBar(this);
        globalLoader.setVisibility(View.GONE);
        root.addView(contentHost, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // 5-Tab Bottom Navigation Bar
        bottomNav = new LinearLayout(this);
        bottomNav.setOrientation(LinearLayout.HORIZONTAL);
        bottomNav.setBackgroundColor(Color.parseColor("#0B0D14"));
        bottomNav.setPadding(0, UiKit.dp(this, 6), 0, UiKit.dp(this, 8));
        for (int i = 0; i < 5; i++) {
            final int idx = i;
            TextView tv = new TextView(this);
            tv.setText(tabIcons[i] + "\n" + tabLabels[i]);
            tv.setGravity(Gravity.CENTER);
            tv.setTextSize(11.5f);
            tv.setTypeface(null, Typeface.BOLD);
            tv.setPadding(0, UiKit.dp(this, 4), 0, UiKit.dp(this, 4));
            tv.setOnClickListener(v -> switchTab(idx, false));
            navViews[i] = tv;
            bottomNav.addView(tv, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        }
        root.addView(bottomNav);

        setContentView(root);
        switchTab(0, false);
    }

    private void updateBottomNavUi() {
        for (int i = 0; i < 5; i++) {
            navViews[i].setTextColor(i == activeTab ? UiKit.RED : UiKit.DIM);
        }
    }

    private void switchTab(int idx, boolean forceRefresh) {
        activeTab = idx;
        updateBottomNavUi();
        if (idx == 0) renderHomeTab(forceRefresh);
        else if (idx == 1) {
            if (activeBrowseSlug.isEmpty()) renderBrowseHub();
            else renderCategoryPage(activeBrowseSlug, activeBrowseTitle, 1, forceRefresh);
        }
        else if (idx == 2) renderSearchTab();
        else if (idx == 3) renderLibraryTab();
        else renderSettingsTab();
    }

    private void renderHomeTab(boolean refresh) {
        contentHost.removeAllViews();
        ScrollView sv = new ScrollView(this);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(0, 0, 0, UiKit.dp(this, 24));
        sv.addView(col);
        contentHost.addView(sv);

        ProgressBar pb = new ProgressBar(this);
        contentHost.addView(pb, new FrameLayout.LayoutParams(UiKit.dp(this, 36), UiKit.dp(this, 36), Gravity.CENTER));

        // 1. Continue Watching (from local store if any)
        List<JSONObject> cw = store.getContinueWatching();
        if (!cw.isEmpty()) {
            col.addView(UiKit.makeSectionHeader(this, "PICK UP WHERE YOU LEFT OFF", "Continue Watching", null));
            HorizontalScrollView hsv = new HorizontalScrollView(this);
            hsv.setHorizontalScrollBarEnabled(false);
            LinearLayout row = new LinearLayout(this);
            row.setPadding(UiKit.dp(this, 16), 0, UiKit.dp(this, 16), 0);
            for (JSONObject item : cw) {
                row.addView(UiKit.makePosterCard(this, item, 128, 184, false));
            }
            hsv.addView(row);
            col.addView(hsv);
        }

        // 2. Hero + Latest Releases & Trending
        LinearLayout heroHost = new LinearLayout(this);
        heroHost.setOrientation(LinearLayout.VERTICAL);
        col.addView(heroHost);

        LinearLayout shelvesHost = new LinearLayout(this);
        shelvesHost.setOrientation(LinearLayout.VERTICAL);
        col.addView(shelvesHost);

        ApiClient.getHome(1, refresh, (json, err) -> {
            pb.setVisibility(View.GONE);
            if (json == null || err != null) {
                TextView ev = new TextView(this);
                ev.setText("Unable to load catalog: " + err);
                ev.setTextColor(UiKit.DIM);
                ev.setPadding(UiKit.dp(this, 20), UiKit.dp(this, 30), UiKit.dp(this, 20), 0);
                heroHost.addView(ev);
                return;
            }
            JSONArray items = json.optJSONArray("items");
            if (items != null && items.length() > 0) {
                buildNativeHero(heroHost, items.optJSONObject(0));
                addShelfArray(shelvesHost, "HOT RIGHT NOW", "Trending Now", items, 0, Math.min(items.length(), 14),
                    () -> openBrowse("hd-movies", "Latest Movies"));
            }
        });

        // 3. Curated Shelves
        loadRemoteShelf(shelvesHost, "BLOCKBUSTERS", "Popular Movies", "/api/category/hollywood-movies?page=1",
            () -> openBrowse("hollywood-movies", "Popular Movies"));
        loadRemoteShelf(shelvesHost, "BINGE SERIES", "Popular Web Series", "/api/category/web-series?page=1",
            () -> openBrowse("web-series", "Popular Series"));
        loadRemoteShelf(shelvesHost, "CRUNCHYROLL & ANIME", "Anime Spotlight", "/api/category/crunchyroll?page=1",
            () -> openBrowse("crunchyroll", "Anime"));
        loadRemoteShelf(shelvesHost, "TELUGU · TAMIL · HINDI", "Regional Cinema", "/api/category/south-hindi-movies?page=1",
            () -> openBrowse("south-hindi-movies", "Regional Cinema"));
    }

    private void buildNativeHero(LinearLayout host, JSONObject first) {
        if (first == null) return;
        FrameLayout hero = new FrameLayout(this);
        hero.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 16, UiKit.BORDER, 1));
        hero.setClipToOutline(true);
        LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, UiKit.dp(this, 260));
        hlp.setMargins(UiKit.dp(this, 16), UiKit.dp(this, 12), UiKit.dp(this, 16), UiKit.dp(this, 4));

        ImageView bg = new ImageView(this);
        bg.setScaleType(ImageView.ScaleType.CENTER_CROP);
        hero.addView(bg, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ImageLoader.load(bg, first.optString("image", ""), 700);

        View scrim = new View(this);
        scrim.setBackgroundColor(Color.argb(175, 6, 7, 11));
        hero.addView(scrim, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout info = new LinearLayout(this);
        info.setOrientation(LinearLayout.VERTICAL);
        info.setPadding(UiKit.dp(this, 18), UiKit.dp(this, 18), UiKit.dp(this, 18), UiKit.dp(this, 18));

        TextView tag = new TextView(this);
        tag.setText("FEATURED TONIGHT" + (first.optString("year").isEmpty() ? "" : " · " + first.optString("year")));
        tag.setTextColor(UiKit.GOLD);
        tag.setTextSize(10.5f);
        tag.setTypeface(null, Typeface.BOLD);
        info.addView(tag);

        String title = first.optString("cleanTitle", first.optString("title", ""));
        TextView tvTitle = new TextView(this);
        tvTitle.setText(title);
        tvTitle.setTextColor(Color.WHITE);
        tvTitle.setTextSize(21);
        tvTitle.setTypeface(null, Typeface.BOLD);
        tvTitle.setMaxLines(2);
        tvTitle.setPadding(0, UiKit.dp(this, 4), 0, UiKit.dp(this, 6));
        info.addView(tvTitle);

        String langs = UiKit.joinLangs(first.optJSONArray("languages"), 4);
        if (!langs.isEmpty()) {
            TextView tvL = new TextView(this);
            tvL.setText(langs);
            tvL.setTextColor(UiKit.DIM);
            tvL.setTextSize(12);
            tvL.setPadding(0, 0, 0, UiKit.dp(this, 12));
            info.addView(tvL);
        }

        LinearLayout btns = new LinearLayout(this);
        btns.setOrientation(LinearLayout.HORIZONTAL);
        Button watch = new Button(this);
        watch.setText("▶  Watch / Details");
        watch.setTextColor(Color.WHITE);
        watch.setTextSize(13);
        watch.setTypeface(null, Typeface.BOLD);
        watch.setAllCaps(false);
        watch.setBackground(UiKit.redGradientBg(this, 10));
        watch.setPadding(UiKit.dp(this, 18), UiKit.dp(this, 8), UiKit.dp(this, 18), UiKit.dp(this, 8));
        watch.setMinimumHeight(0);
        watch.setMinHeight(0);
        watch.setOnClickListener(v -> openMovie(first));
        btns.addView(watch);
        info.addView(btns);

        FrameLayout.LayoutParams ilp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        hero.addView(info, ilp);
        hero.setOnClickListener(v -> openMovie(first));
        host.addView(hero, hlp);
    }

    private void loadRemoteShelf(LinearLayout host, String kicker, String title, String endpoint, Runnable seeAll) {
        LinearLayout slot = new LinearLayout(this);
        slot.setOrientation(LinearLayout.VERTICAL);
        host.addView(slot);
        ApiClient.getJson(endpoint, 90_000, false, (json, err) -> {
            if (json == null || err != null) return;
            JSONArray items = json.optJSONArray("items");
            if (items == null || items.length() == 0) return;
            addShelfArray(slot, kicker, title, items, 0, Math.min(items.length(), 14), seeAll);
        });
    }

    private void addShelfArray(LinearLayout host, String kicker, String title, JSONArray items, int start, int end, Runnable seeAll) {
        host.addView(UiKit.makeSectionHeader(this, kicker, title, seeAll));
        HorizontalScrollView hsv = new HorizontalScrollView(this);
        hsv.setHorizontalScrollBarEnabled(false);
        LinearLayout row = new LinearLayout(this);
        row.setPadding(UiKit.dp(this, 16), 0, UiKit.dp(this, 16), 0);
        for (int i = start; i < end; i++) {
            JSONObject o = items.optJSONObject(i);
            if (o != null) row.addView(UiKit.makePosterCard(this, o, 122, 178, false));
        }
        hsv.addView(row);
        host.addView(hsv);
    }

    private void openBrowse(String slug, String title) {
        activeBrowseSlug = slug;
        activeBrowseTitle = title;
        browsePage = 1;
        switchTab(1, false);
    }

    private void renderBrowseHub() {
        contentHost.removeAllViews();
        ScrollView sv = new ScrollView(this);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(0, 0, 0, UiKit.dp(this, 24));
        sv.addView(col);
        contentHost.addView(sv);

        col.addView(UiKit.makeSectionHeader(this, "DEDICATED HUBS", "OTT Platforms", null));
        String[][] otts = {
            {"netflix", "Netflix", "#E50914"},
            {"amazon-prime-video", "Prime Video", "#00A8E1"},
            {"jiohotstar", "JioHotstar", "#3B82F6"},
            {"zee5", "ZEE5", "#A855F7"},
            {"sonyliv", "SonyLIV", "#F59E0B"},
            {"crunchyroll", "Crunchyroll", "#F47521"},
            {"apple-tv", "Apple TV+", "#E5E7EB"},
            {"hbo-max", "HBO Max", "#8B5CF6"},
            {"peacock", "Peacock", "#22C55E"}
        };
        addTwoColGrid(col, otts);

        col.addView(UiKit.makeSectionHeader(this, "CURATED COLLECTIONS", "Editorial Genres", null));
        String[][] genres = {
            {"action", "Action & Adventure", "#EF4444"},
            {"crime", "Crime & Mystery", "#F59E0B"},
            {"sci-fi", "Sci-Fi Worlds", "#06B6D4"},
            {"horror", "Horror Nights", "#DC2626"},
            {"comedy", "Comedy Hits", "#10B981"},
            {"south-hindi-movies", "Indian Cinema", "#F97316"},
            {"hollywood-movies", "Hollywood", "#3B82F6"},
            {"web-series", "Web Series", "#A855F7"}
        };
        addTwoColGrid(col, genres);
    }

    private void addTwoColGrid(LinearLayout col, String[][] entries) {
        for (int i = 0; i < entries.length; i += 2) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setPadding(UiKit.dp(this, 16), 0, UiKit.dp(this, 16), UiKit.dp(this, 10));
            row.addView(makeHubTile(entries[i][0], entries[i][1], entries[i][2]),
                new LinearLayout.LayoutParams(0, UiKit.dp(this, 68), 1f));
            View g = new View(this);
            row.addView(g, new LinearLayout.LayoutParams(UiKit.dp(this, 10), 1));
            if (i + 1 < entries.length) {
                row.addView(makeHubTile(entries[i + 1][0], entries[i + 1][1], entries[i + 1][2]),
                    new LinearLayout.LayoutParams(0, UiKit.dp(this, 68), 1f));
            } else {
                row.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
            }
            col.addView(row);
        }
    }

    private View makeHubTile(String slug, String name, String hexColor) {
        LinearLayout tile = new LinearLayout(this);
        tile.setOrientation(LinearLayout.VERTICAL);
        tile.setGravity(Gravity.CENTER_VERTICAL);
        tile.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 12, Color.parseColor(hexColor), 1));
        tile.setPadding(UiKit.dp(this, 14), UiKit.dp(this, 10), UiKit.dp(this, 14), UiKit.dp(this, 10));

        TextView tv = new TextView(this);
        tv.setText(name);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(14.5f);
        tv.setTypeface(null, Typeface.BOLD);
        tile.addView(tv);

        TextView sub = new TextView(this);
        sub.setText("Tap to open hub ›");
        sub.setTextColor(UiKit.DIM);
        sub.setTextSize(11);
        tile.addView(sub);

        tile.setOnClickListener(v -> {
            activeBrowseSlug = slug;
            activeBrowseTitle = name;
            browsePage = 1;
            renderCategoryPage(slug, name, 1, false);
        });
        return tile;
    }

    private void renderCategoryPage(String slug, String title, int page, boolean refresh) {
        contentHost.removeAllViews();
        ScrollView sv = new ScrollView(this);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(0, 0, 0, UiKit.dp(this, 24));
        sv.addView(col);
        contentHost.addView(sv);

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 12), UiKit.dp(this, 16), UiKit.dp(this, 8));

        Button back = new Button(this);
        back.setText("‹ Hubs");
        back.setTextColor(Color.WHITE);
        back.setAllCaps(false);
        back.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 8, UiKit.BORDER, 1));
        back.setPadding(UiKit.dp(this, 12), UiKit.dp(this, 5), UiKit.dp(this, 12), UiKit.dp(this, 5));
        back.setMinimumHeight(0);
        back.setMinHeight(0);
        back.setOnClickListener(v -> {
            activeBrowseSlug = "";
            renderBrowseHub();
        });
        top.addView(back);

        TextView hdr = new TextView(this);
        hdr.setText("  " + title + " (Page " + page + ")");
        hdr.setTextColor(Color.WHITE);
        hdr.setTextSize(16);
        hdr.setTypeface(null, Typeface.BOLD);
        top.addView(hdr, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        col.addView(top);

        ProgressBar pb = new ProgressBar(this);
        contentHost.addView(pb, new FrameLayout.LayoutParams(UiKit.dp(this, 34), UiKit.dp(this, 34), Gravity.CENTER));

        ApiClient.getCategory(slug, page, "", refresh, (json, err) -> {
            pb.setVisibility(View.GONE);
            if (json == null || err != null) {
                Toast.makeText(this, "Error loading " + title, Toast.LENGTH_SHORT).show();
                return;
            }
            JSONArray trending = json.optJSONArray("trending");
            if (trending != null && trending.length() > 0 && page == 1) {
                addShelfArray(col, "TOP RANKED ON " + title.toUpperCase(), "Trending Now", trending, 0, trending.length(), null);
            }
            JSONArray items = json.optJSONArray("items");
            col.addView(UiKit.makeSectionHeader(this, "CATALOGUE", title + " Titles", null));
            renderPosterGrid(col, items);

            LinearLayout pager = new LinearLayout(this);
            pager.setOrientation(LinearLayout.HORIZONTAL);
            pager.setGravity(Gravity.CENTER);
            pager.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 12), UiKit.dp(this, 16), UiKit.dp(this, 8));
            if (page > 1) {
                Button prev = new Button(this);
                prev.setText("← Prev");
                prev.setTextColor(Color.WHITE);
                prev.setAllCaps(false);
                prev.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 10, UiKit.BORDER, 1));
                prev.setOnClickListener(v -> renderCategoryPage(slug, title, page - 1, false));
                pager.addView(prev);
            }
            View sp = new View(this);
            pager.addView(sp, new LinearLayout.LayoutParams(UiKit.dp(this, 14), 1));
            Button next = new Button(this);
            next.setText("Next Page →");
            next.setTextColor(Color.WHITE);
            next.setAllCaps(false);
            next.setBackground(UiKit.redGradientBg(this, 10));
            next.setOnClickListener(v -> renderCategoryPage(slug, title, page + 1, false));
            pager.addView(next);
            col.addView(pager);
        });
    }

    private void renderSearchTab() {
        contentHost.removeAllViews();
        LinearLayout wrap = new LinearLayout(this);
        wrap.setOrientation(LinearLayout.VERTICAL);

        EditText box = new EditText(this);
        box.setHint("Search movies, series, anime, Hindi, Telugu, 4K...");
        box.setHintTextColor(UiKit.FAINT);
        box.setTextColor(Color.WHITE);
        box.setTextSize(14);
        box.setSingleLine(true);
        box.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 12, UiKit.BORDER, 1));
        int p = UiKit.dp(this, 14);
        box.setPadding(p, p, p, p);
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blp.setMargins(UiKit.dp(this, 16), UiKit.dp(this, 14), UiKit.dp(this, 16), UiKit.dp(this, 8));
        wrap.addView(box, blp);

        ScrollView sv = new ScrollView(this);
        LinearLayout resCol = new LinearLayout(this);
        resCol.setOrientation(LinearLayout.VERTICAL);
        sv.addView(resCol);
        wrap.addView(sv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        contentHost.addView(wrap);

        // Quick search chips
        String[] quick = {"Pushpa", "Telugu", "Netflix", "Anime", "4K"};
        HorizontalScrollView qhsv = new HorizontalScrollView(this);
        qhsv.setHorizontalScrollBarEnabled(false);
        LinearLayout qrow = new LinearLayout(this);
        qrow.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 4), UiKit.dp(this, 16), UiKit.dp(this, 10));
        for (String term : quick) {
            Button chip = new Button(this);
            chip.setText(term);
            chip.setTextColor(UiKit.DIM);
            chip.setTextSize(12);
            chip.setAllCaps(false);
            chip.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 16, UiKit.BORDER, 1));
            chip.setPadding(UiKit.dp(this, 12), UiKit.dp(this, 4), UiKit.dp(this, 12), UiKit.dp(this, 4));
            chip.setMinimumHeight(0);
            chip.setMinHeight(0);
            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            clp.setMargins(0, 0, UiKit.dp(this, 8), 0);
            chip.setOnClickListener(v -> box.setText(term));
            qrow.addView(chip, clp);
        }
        qhsv.addView(qrow);
        resCol.addView(qhsv);

        LinearLayout gridHost = new LinearLayout(this);
        gridHost.setOrientation(LinearLayout.VERTICAL);
        resCol.addView(gridHost);

        box.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
            @Override
            public void afterTextChanged(Editable s) {
                if (searchRun != null) handler.removeCallbacks(searchRun);
                final String q = s.toString().trim();
                searchRun = () -> {
                    if (q.length() < 2) { gridHost.removeAllViews(); return; }
                    ApiClient.search(q, (json, err) -> {
                        gridHost.removeAllViews();
                        if (json == null) return;
                        JSONArray items = json.optJSONArray("items");
                        if (items == null || items.length() == 0) {
                            TextView empty = new TextView(MainActivity.this);
                            empty.setText("No matches for \"" + q + "\"");
                            empty.setTextColor(UiKit.DIM);
                            empty.setPadding(UiKit.dp(MainActivity.this, 18), UiKit.dp(MainActivity.this, 18), 0, 0);
                            gridHost.addView(empty);
                            return;
                        }
                        renderPosterGrid(gridHost, items);
                    });
                };
                handler.postDelayed(searchRun, 280);
            }
        });
    }

    private void renderLibraryTab() {
        contentHost.removeAllViews();
        ScrollView sv = new ScrollView(this);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(0, 0, 0, UiKit.dp(this, 24));
        sv.addView(col);
        contentHost.addView(sv);

        col.addView(UiKit.makeSectionHeader(this, "SAVED MOVIES", "My List", null));
        List<JSONObject> list = store.getMyList();
        if (list.isEmpty()) {
            TextView tv = new TextView(this);
            tv.setText("Your watchlist is empty. Open any movie and tap + My List.");
            tv.setTextColor(UiKit.DIM);
            tv.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 6), UiKit.dp(this, 16), UiKit.dp(this, 12));
            col.addView(tv);
        } else {
            JSONArray arr = new JSONArray();
            for (JSONObject o : list) arr.put(o);
            renderPosterGrid(col, arr);
        }

        col.addView(UiKit.makeSectionHeader(this, "DEVICE STORAGE", "Download Manager", () -> {
            startActivity(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS));
        }));
        List<JSONObject> dls = store.getDownloads();
        if (dls.isEmpty()) {
            TextView tv = new TextView(this);
            tv.setText("No native downloads recorded yet. Tap Download on any movie.");
            tv.setTextColor(UiKit.DIM);
            tv.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 6), UiKit.dp(this, 16), UiKit.dp(this, 12));
            col.addView(tv);
        } else {
            for (JSONObject d : dls) {
                TextView item = new TextView(this);
                String sz = d.optString("size", "");
                item.setText("↓  " + d.optString("title") + " (" + d.optString("quality") + (sz.isEmpty() ? "" : " · " + sz) + ")");
                item.setTextColor(UiKit.TEXT);
                item.setTextSize(13);
                item.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 10, UiKit.BORDER, 1));
                int p = UiKit.dp(this, 12);
                item.setPadding(p, p, p, p);
                LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                ilp.setMargins(UiKit.dp(this, 16), 0, UiKit.dp(this, 16), UiKit.dp(this, 8));
                item.setOnClickListener(v -> startActivity(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS)));
                col.addView(item, ilp);
            }
        }
    }

    private void renderSettingsTab() {
        contentHost.removeAllViews();
        ScrollView sv = new ScrollView(this);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 16), UiKit.dp(this, 16), UiKit.dp(this, 24));
        sv.addView(col);
        contentHost.addView(sv);

        TextView head = new TextView(this);
        head.setText("Native App Settings");
        head.setTextColor(Color.WHITE);
        head.setTextSize(20);
        head.setTypeface(null, Typeface.BOLD);
        head.setPadding(0, 0, 0, UiKit.dp(this, 14));
        col.addView(head);

        String curLang = store.getPreferLang();
        col.addView(makeSettingRow("Default Audio Language", curLang.isEmpty() ? "Auto" : curLang, () -> {
            String[] langs = {"Auto", "Telugu", "Hindi", "Tamil", "English", "Malayalam", "Kannada"};
            new android.app.AlertDialog.Builder(this, android.app.AlertDialog.THEME_DEVICE_DEFAULT_DARK)
                .setTitle("Preferred Audio Language")
                .setItems(langs, (d, which) -> {
                    store.setPreferLang(which == 0 ? "" : langs[which]);
                    renderSettingsTab();
                }).show();
        }));

        col.addView(makeSettingRow("Auto-Enable Subtitles (CC)", store.isSubEnabled() ? "ON" : "OFF", () -> {
            store.setSubEnabled(!store.isSubEnabled());
            renderSettingsTab();
        }));

        col.addView(makeSettingRow("Launch Android TV Remote Experience", "Dedicated D-Pad Leanback UI", () -> {
            startActivity(new Intent(this, TvActivity.class));
        }));

        col.addView(makeSettingRow("Clear Image & API Cache", "Free RAM & reload latest posters", () -> {
            ImageLoader.clear();
            ApiClient.clearCache();
            Toast.makeText(this, "Cache cleared", Toast.LENGTH_SHORT).show();
        }));

        col.addView(makeSettingRow("Check Live Backend Health", ApiClient.DEFAULT_BASE + "/api/health", () -> {
            ApiClient.getJson("/api/health", 0, true, (json, err) -> {
                String msg = json != null ? ("Indexed: " + json.optInt("indexed", 0) + " titles · Status OK") : ("Error: " + err);
                Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
            });
        }));

        TextView ver = new TextView(this);
        ver.setText("VIVEK MOVIES Native Android v3.0.0 · API-First Architecture (No WebView)");
        ver.setTextColor(UiKit.FAINT);
        ver.setTextSize(11.5f);
        ver.setPadding(0, UiKit.dp(this, 18), 0, 0);
        col.addView(ver);
    }

    private View makeSettingRow(String title, String value, Runnable onClick) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 12, UiKit.BORDER, 1));
        int p = UiKit.dp(this, 14);
        row.setPadding(p, p, p, p);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, 0, 0, UiKit.dp(this, 10));
        row.setLayoutParams(lp);

        TextView tvT = new TextView(this);
        tvT.setText(title);
        tvT.setTextColor(Color.WHITE);
        tvT.setTextSize(14.5f);
        tvT.setTypeface(null, Typeface.BOLD);
        row.addView(tvT);

        TextView tvV = new TextView(this);
        tvV.setText(value);
        tvV.setTextColor(UiKit.GOLD);
        tvV.setTextSize(12);
        tvV.setPadding(0, UiKit.dp(this, 4), 0, 0);
        row.addView(tvV);

        row.setOnClickListener(v -> onClick.run());
        return row;
    }

    private void renderPosterGrid(LinearLayout host, JSONArray items) {
        if (items == null) return;
        int cols = 2;
        int screenW = getResources().getDisplayMetrics().widthPixels;
        int dpW = Math.round(screenW / getResources().getDisplayMetrics().density);
        if (dpW >= 600) cols = 4;
        else if (dpW >= 410) cols = 3;
        int cardW = Math.max(96, (dpW - 32 - (cols * 10)) / cols);
        int cardH = Math.round(cardW * 1.46f);

        for (int i = 0; i < items.length(); i += cols) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setPadding(UiKit.dp(this, 16), 0, UiKit.dp(this, 6), UiKit.dp(this, 4));
            for (int c = 0; c < cols; c++) {
                JSONObject o = items.optJSONObject(i + c);
                if (o != null) {
                    row.addView(UiKit.makePosterCard(this, o, cardW, cardH, false));
                }
            }
            host.addView(row);
        }
    }

    private void openMovie(JSONObject item) {
        Intent i = new Intent(this, DetailActivity.class);
        i.putExtra(DetailActivity.EXTRA_SLUG, item.optString("slug"));
        i.putExtra(DetailActivity.EXTRA_TITLE, item.optString("cleanTitle", item.optString("title")));
        i.putExtra(DetailActivity.EXTRA_IMAGE, item.optString("image"));
        startActivity(i);
    }

    @Override
    public void onBackPressed() {
        if (activeTab == 1 && !activeBrowseSlug.isEmpty()) {
            activeBrowseSlug = "";
            renderBrowseHub();
            return;
        }
        if (activeTab != 0) {
            switchTab(0, false);
            return;
        }
        super.onBackPressed();
    }
}
