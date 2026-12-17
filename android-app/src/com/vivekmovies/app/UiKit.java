package com.vivekmovies.app;

import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;

public class UiKit {
    public static final int BG = Color.parseColor("#06070B");
    public static final int SURFACE = Color.parseColor("#11131D");
    public static final int SURFACE_HI = Color.parseColor("#191C2B");
    public static final int BORDER = Color.argb(36, 255, 255, 255);
    public static final int RED = Color.parseColor("#E50914");
    public static final int RED_DARK = Color.parseColor("#B20710");
    public static final int GOLD = Color.parseColor("#F5B942");
    public static final int TEXT = Color.WHITE;
    public static final int DIM = Color.parseColor("#B2B6C9");
    public static final int FAINT = Color.parseColor("#757A94");

    public static int dp(Context c, int v) {
        return Math.round(v * c.getResources().getDisplayMetrics().density);
    }

    public static GradientDrawable roundBg(Context c, int color, int radiusDp, int strokeColor, int strokeDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(c, radiusDp));
        if (strokeDp > 0) d.setStroke(dp(c, strokeDp), strokeColor);
        return d;
    }

    public static GradientDrawable redGradientBg(Context c, int radiusDp) {
        GradientDrawable d = new GradientDrawable(
            GradientDrawable.Orientation.TL_BR, new int[]{RED, RED_DARK});
        d.setCornerRadius(dp(c, radiusDp));
        return d;
    }

    public static StateListDrawable tvFocusableBg(Context c, int normalColor, int radiusDp) {
        StateListDrawable st = new StateListDrawable();
        GradientDrawable focused = roundBg(c, SURFACE_HI, radiusDp, GOLD, 2);
        GradientDrawable normal = roundBg(c, normalColor, radiusDp, BORDER, 1);
        st.addState(new int[]{android.R.attr.state_focused}, focused);
        st.addState(new int[]{android.R.attr.state_selected}, focused);
        st.addState(new int[]{}, normal);
        return st;
    }

    public static View makePosterCard(Context c, JSONObject item, int widthDp, int heightDp, boolean tvFocusable) {
        LinearLayout card = new LinearLayout(c);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setClickable(true);
        card.setFocusable(true);
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(dp(c, widthDp), ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.setMargins(0, 0, dp(c, 10), dp(c, 10));
        card.setLayoutParams(clp);
        if (tvFocusable) {
            card.setBackground(tvFocusableBg(c, Color.TRANSPARENT, 12));
            int p = dp(c, 4);
            card.setPadding(p, p, p, p);
            card.setOnFocusChangeListener((v, hasFocus) -> {
                v.animate().scaleX(hasFocus ? 1.06f : 1.0f).scaleY(hasFocus ? 1.06f : 1.0f).setDuration(140).start();
            });
        }

        FrameLayout imgWrap = new FrameLayout(c);
        imgWrap.setBackground(roundBg(c, SURFACE, 10, BORDER, 1));
        imgWrap.setClipToOutline(true);
        LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(c, heightDp));
        imgWrap.setLayoutParams(ilp);

        ImageView iv = new ImageView(c);
        iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
        imgWrap.addView(iv, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ImageLoader.load(iv, item.optString("image", ""), widthDp * 2);

        String yr = item.optString("year", "");
        if (!yr.isEmpty()) {
            TextView yBadge = new TextView(c);
            yBadge.setText(yr);
            yBadge.setTextColor(TEXT);
            yBadge.setTextSize(10);
            yBadge.setTypeface(null, Typeface.BOLD);
            yBadge.setBackground(roundBg(c, Color.argb(190, 8, 9, 14), 5, BORDER, 1));
            yBadge.setPadding(dp(c, 5), dp(c, 2), dp(c, 5), dp(c, 2));
            FrameLayout.LayoutParams ylp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.END);
            ylp.setMargins(dp(c, 6), dp(c, 6), dp(c, 6), dp(c, 6));
            imgWrap.addView(yBadge, ylp);
        }

        card.addView(imgWrap);

        TextView title = new TextView(c);
        String name = item.optString("cleanTitle", "").isEmpty()
            ? item.optString("title", "Untitled") : item.optString("cleanTitle");
        title.setText(name);
        title.setTextColor(TEXT);
        title.setTextSize(12.5f);
        title.setTypeface(null, Typeface.BOLD);
        title.setMaxLines(2);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setPadding(dp(c, 2), dp(c, 6), dp(c, 2), 0);
        card.addView(title);

        String sub = joinLangs(item.optJSONArray("languages"), 2);
        if (!sub.isEmpty()) {
            TextView lang = new TextView(c);
            lang.setText(sub);
            lang.setTextColor(GOLD);
            lang.setTextSize(10.5f);
            lang.setMaxLines(1);
            lang.setEllipsize(TextUtils.TruncateAt.END);
            lang.setPadding(dp(c, 2), dp(c, 2), dp(c, 2), 0);
            card.addView(lang);
        }

        card.setOnClickListener(v -> {
            Intent i = new Intent(c, DetailActivity.class);
            i.putExtra(DetailActivity.EXTRA_SLUG, item.optString("slug"));
            i.putExtra(DetailActivity.EXTRA_TITLE, name);
            i.putExtra(DetailActivity.EXTRA_IMAGE, item.optString("image"));
            c.startActivity(i);
        });
        return card;
    }

    public static String joinLangs(JSONArray arr, int max) {
        if (arr == null || arr.length() == 0) return "";
        StringBuilder sb = new StringBuilder();
        int n = Math.min(arr.length(), max);
        for (int i = 0; i < n; i++) {
            String s = arr.optString(i);
            if (s.isEmpty()) continue;
            if (sb.length() > 0) sb.append(" · ");
            sb.append(s);
        }
        if (arr.length() > max) sb.append(" +").append(arr.length() - max);
        return sb.toString();
    }

    public static LinearLayout makeSectionHeader(Context c, String kicker, String title, Runnable onSeeAll) {
        LinearLayout row = new LinearLayout(c);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(c, 16), dp(c, 18), dp(c, 16), dp(c, 8));

        View bar = new View(c);
        bar.setBackground(redGradientBg(c, 2));
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(dp(c, 3), dp(c, 20));
        blp.setMargins(0, 0, dp(c, 10), 0);
        row.addView(bar, blp);

        LinearLayout col = new LinearLayout(c);
        col.setOrientation(LinearLayout.VERTICAL);
        if (kicker != null && !kicker.isEmpty()) {
            TextView kv = new TextView(c);
            kv.setText(kicker.toUpperCase());
            kv.setTextColor(FAINT);
            kv.setTextSize(9.5f);
            kv.setTypeface(null, Typeface.BOLD);
            col.addView(kv);
        }
        TextView tv = new TextView(c);
        tv.setText(title);
        tv.setTextColor(TEXT);
        tv.setTextSize(17);
        tv.setTypeface(null, Typeface.BOLD);
        col.addView(tv);
        row.addView(col, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        if (onSeeAll != null) {
            TextView more = new TextView(c);
            more.setText("See All ›");
            more.setTextColor(DIM);
            more.setTextSize(12);
            more.setTypeface(null, Typeface.BOLD);
            more.setPadding(dp(c, 10), dp(c, 6), dp(c, 4), dp(c, 6));
            more.setOnClickListener(v -> onSeeAll.run());
            row.addView(more);
        }
        return row;
    }
}
