package com.vivekmovies.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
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
import org.json.JSONArray;
import org.json.JSONObject;

public class TvActivity extends Activity {
    private LinearLayout contentCol;
    private ProgressBar loader;
    private final String[][] navItems = {
        {"home", "Home"},
        {"netflix", "Netflix"},
        {"amazon-prime-video", "Prime Video"},
        {"jiohotstar", "JioHotstar"},
        {"zee5", "ZEE5"},
        {"crunchyroll", "Anime"},
        {"web-series", "Series"},
        {"south-hindi-movies", "Regional"},
        {"mylist", "My List"}
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setStatusBarColor(UiKit.BG);
        getWindow().setNavigationBarColor(UiKit.BG);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.HORIZONTAL);
        root.setBackgroundColor(UiKit.BG);

        // Left D-Pad Navigation Rail
        ScrollView railScroll = new ScrollView(this);
        railScroll.setBackgroundColor(Color.parseColor("#0A0B11"));
        LinearLayout rail = new LinearLayout(this);
        rail.setOrientation(LinearLayout.VERTICAL);
        rail.setPadding(UiKit.dp(this, 14), UiKit.dp(this, 20), UiKit.dp(this, 14), UiKit.dp(this, 20));

        TextView brand = new TextView(this);
        brand.setText("VIVEK\nTV");
        brand.setTextColor(UiKit.RED);
        brand.setTextSize(20);
        brand.setTypeface(null, Typeface.BOLD);
        brand.setPadding(UiKit.dp(this, 8), 0, 0, UiKit.dp(this, 18));
        rail.addView(brand);

        for (int i = 0; i < navItems.length; i++) {
            final String slug = navItems[i][0];
            final String name = navItems[i][1];
            Button b = new Button(this);
            b.setText(name);
            b.setTextColor(Color.WHITE);
            b.setTextSize(15);
            b.setTypeface(null, Typeface.BOLD);
            b.setAllCaps(false);
            b.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            b.setFocusable(true);
            b.setBackground(UiKit.tvFocusableBg(this, UiKit.SURFACE, 10));
            b.setPadding(UiKit.dp(this, 14), UiKit.dp(this, 10), UiKit.dp(this, 14), UiKit.dp(this, 10));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                UiKit.dp(this, 165), ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.bottomMargin = UiKit.dp(this, 8);
            b.setOnClickListener(v -> loadTvSection(slug, name));
            rail.addView(b, lp);
        }
        railScroll.addView(rail);
        root.addView(railScroll, new LinearLayout.LayoutParams(
            UiKit.dp(this, 195), ViewGroup.LayoutParams.MATCH_PARENT));

        // Right Main Widescreen Content Area
        FrameLayout rightFrame = new FrameLayout(this);
        ScrollView bodyScroll = new ScrollView(this);
        contentCol = new LinearLayout(this);
        contentCol.setOrientation(LinearLayout.VERTICAL);
        contentCol.setPadding(UiKit.dp(this, 10), UiKit.dp(this, 10), UiKit.dp(this, 16), UiKit.dp(this, 24));
        bodyScroll.addView(contentCol);
        rightFrame.addView(bodyScroll);

        loader = new ProgressBar(this);
        loader.setVisibility(View.GONE);
        rightFrame.addView(loader, new FrameLayout.LayoutParams(
            UiKit.dp(this, 44), UiKit.dp(this, 44), Gravity.CENTER));
        root.addView(rightFrame, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f));

        setContentView(root);
        loadTvSection("home", "Home");
    }

    private void loadTvSection(String slug, String name) {
        contentCol.removeAllViews();
        loader.setVisibility(View.VISIBLE);

        if ("mylist".equals(slug)) {
            loader.setVisibility(View.GONE);
            LocalStore st = new LocalStore(this);
            JSONArray arr = new JSONArray();
            for (JSONObject o : st.getMyList()) arr.put(o);
            if (arr.length() == 0) {
                TextView empty = new TextView(this);
                empty.setText("My List is empty.");
                empty.setTextColor(UiKit.DIM);
                empty.setTextSize(18);
                empty.setPadding(UiKit.dp(this, 20), UiKit.dp(this, 30), 0, 0);
                contentCol.addView(empty);
                return;
            }
            addTvShelf("SAVED", "My List", arr);
            return;
        }

        if ("home".equals(slug)) {
            ApiClient.getHome(1, false, (json, err) -> {
                loader.setVisibility(View.GONE);
                if (json == null) return;
                JSONArray items = json.optJSONArray("items");
                if (items != null && items.length() > 0) {
                    buildTvBillboard(items.optJSONObject(0));
                    addTvShelf("LATEST & TRENDING", "Trending Now", items);
                }
                loadTvExtraShelf("BLOCKBUSTERS", "Popular Movies", "/api/category/hollywood-movies?page=1");
                loadTvExtraShelf("ORIGINALS", "Web Series", "/api/category/web-series?page=1");
                loadTvExtraShelf("ANIME", "Anime Spotlight", "/api/category/crunchyroll?page=1");
            });
        } else {
            ApiClient.getCategory(slug, 1, "", false, (json, err) -> {
                loader.setVisibility(View.GONE);
                if (json == null) return;
                JSONArray tr = json.optJSONArray("trending");
                if (tr != null && tr.length() > 0) addTvShelf(name.toUpperCase(), "Trending on " + name, tr);
                JSONArray items = json.optJSONArray("items");
                if (items != null && items.length() > 0) {
                    buildTvBillboard(items.optJSONObject(0));
                    addTvShelf("CATALOGUE", name + " Collection", items);
                }
            });
        }
    }

    private void buildTvBillboard(JSONObject item) {
        if (item == null) return;
        FrameLayout box = new FrameLayout(this);
        box.setBackground(UiKit.tvFocusableBg(this, UiKit.SURFACE, 14));
        box.setFocusable(true);
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, UiKit.dp(this, 215));
        blp.setMargins(UiKit.dp(this, 16), UiKit.dp(this, 6), UiKit.dp(this, 16), UiKit.dp(this, 10));

        ImageView bg = new ImageView(this);
        bg.setScaleType(ImageView.ScaleType.CENTER_CROP);
        bg.setAlpha(0.38f);
        box.addView(bg, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ImageLoader.load(bg, item.optString("image", ""), 800);

        LinearLayout info = new LinearLayout(this);
        info.setOrientation(LinearLayout.VERTICAL);
        info.setGravity(Gravity.BOTTOM);
        info.setPadding(UiKit.dp(this, 24), UiKit.dp(this, 18), UiKit.dp(this, 24), UiKit.dp(this, 18));

        TextView tag = new TextView(this);
        tag.setText("FEATURED ON VIVEK TV · " + item.optString("year", ""));
        tag.setTextColor(UiKit.GOLD);
        tag.setTextSize(13);
        tag.setTypeface(null, Typeface.BOLD);
        info.addView(tag);

        String title = item.optString("cleanTitle", item.optString("title", ""));
        TextView tv = new TextView(this);
        tv.setText(title);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(26);
        tv.setTypeface(null, Typeface.BOLD);
        tv.setMaxLines(2);
        tv.setPadding(0, UiKit.dp(this, 4), 0, UiKit.dp(this, 10));
        info.addView(tv);

        Button play = new Button(this);
        play.setText("▶  Open & Play");
        play.setTextColor(Color.WHITE);
        play.setTextSize(15);
        play.setTypeface(null, Typeface.BOLD);
        play.setAllCaps(false);
        play.setFocusable(true);
        play.setBackground(UiKit.redGradientBg(this, 10));
        play.setPadding(UiKit.dp(this, 22), UiKit.dp(this, 10), UiKit.dp(this, 22), UiKit.dp(this, 10));
        play.setOnClickListener(v -> openMovie(item));
        info.addView(play, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        box.addView(info);
        box.setOnClickListener(v -> openMovie(item));
        contentCol.addView(box, blp);
    }

    private void loadTvExtraShelf(String kicker, String title, String endpoint) {
        ApiClient.getJson(endpoint, 90_000, false, (json, err) -> {
            if (json == null) return;
            JSONArray items = json.optJSONArray("items");
            if (items != null && items.length() > 0) addTvShelf(kicker, title, items);
        });
    }

    private void addTvShelf(String kicker, String title, JSONArray items) {
        contentCol.addView(UiKit.makeSectionHeader(this, kicker, title, null));
        HorizontalScrollView hsv = new HorizontalScrollView(this);
        hsv.setHorizontalScrollBarEnabled(false);
        LinearLayout row = new LinearLayout(this);
        row.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 4), UiKit.dp(this, 16), UiKit.dp(this, 8));
        for (int i = 0; i < Math.min(items.length(), 15); i++) {
            JSONObject o = items.optJSONObject(i);
            if (o != null) row.addView(UiKit.makePosterCard(this, o, 148, 212, true));
        }
        hsv.addView(row);
        contentCol.addView(hsv);
    }

    private void openMovie(JSONObject item) {
        Intent i = new Intent(this, DetailActivity.class);
        i.putExtra(DetailActivity.EXTRA_SLUG, item.optString("slug"));
        i.putExtra(DetailActivity.EXTRA_TITLE, item.optString("cleanTitle", item.optString("title")));
        i.putExtra(DetailActivity.EXTRA_IMAGE, item.optString("image"));
        startActivity(i);
    }
}
