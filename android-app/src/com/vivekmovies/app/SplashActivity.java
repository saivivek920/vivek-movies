package com.vivekmovies.app;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.animation.AlphaAnimation;
import android.view.animation.AnimationSet;
import android.view.animation.ScaleAnimation;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

public class SplashActivity extends Activity {
    private boolean launched = false;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private int obStep = 0;

    private final String[] obTitles = {
        "Pure Cinema.\nZero Clutter.",
        "Seamless Multi-Audio\n& Clean Quality.",
        "Offline Downloads &\nAndroid TV Ready."
    };
    private final String[] obBodies = {
        "Explore trending hits, web series, anime and regional blockbusters with large artwork and instant loading.",
        "Switch between 4K, 1080p, 720p, and 480p cleanly or toggle subtitles and native multi-language tracks.",
        "Save high-speed MKV & MP4 downloads directly to your device or switch seamlessly to Android TV remote mode."
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setStatusBarColor(UiKit.BG);
        getWindow().setNavigationBarColor(UiKit.BG);

        if (isTelevision()) {
            // TV devices launch straight into the Leanback remote experience after a brief reveal
            showSplashView(true);
            handler.postDelayed(() -> routeNext(true), 950);
            return;
        }

        LocalStore store = new LocalStore(this);
        showSplashView(false);
        handler.postDelayed(() -> {
            if (!store.isOnboardingDone()) {
                showOnboarding(store);
            } else {
                routeNext(false);
            }
        }, 1150);
    }

    private boolean isTelevision() {
        UiModeManager umm = (UiModeManager) getSystemService(Context.UI_MODE_SERVICE);
        return umm != null && umm.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
    }

    private void showSplashView(boolean isTv) {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(UiKit.BG);

        LinearLayout center = new LinearLayout(this);
        center.setOrientation(LinearLayout.VERTICAL);
        center.setGravity(Gravity.CENTER);

        TextView badge = new TextView(this);
        badge.setText("V");
        badge.setTextColor(Color.WHITE);
        badge.setTextSize(38);
        badge.setTypeface(null, Typeface.BOLD);
        badge.setGravity(Gravity.CENTER);
        badge.setBackground(UiKit.redGradientBg(this, 20));
        int sz = UiKit.dp(this, 82);
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(sz, sz);
        blp.bottomMargin = UiKit.dp(this, 18);
        center.addView(badge, blp);

        TextView brand = new TextView(this);
        brand.setText("VIVEK MOVIES");
        brand.setTextColor(Color.WHITE);
        brand.setTextSize(26);
        brand.setTypeface(null, Typeface.BOLD);
        brand.setLetterSpacing(0.14f);
        center.addView(brand);

        TextView sub = new TextView(this);
        sub.setText(isTv ? "ANDROID TV CINEMA" : "MIDNIGHT BLACK STREAMING");
        sub.setTextColor(UiKit.GOLD);
        sub.setTextSize(11);
        sub.setTypeface(null, Typeface.BOLD);
        sub.setLetterSpacing(0.22f);
        sub.setPadding(0, UiKit.dp(this, 6), 0, 0);
        center.addView(sub);

        AnimationSet anim = new AnimationSet(true);
        AlphaAnimation fade = new AlphaAnimation(0f, 1f);
        fade.setDuration(650);
        ScaleAnimation scale = new ScaleAnimation(0.90f, 1.0f, 0.90f, 1.0f,
            ScaleAnimation.RELATIVE_TO_SELF, 0.5f, ScaleAnimation.RELATIVE_TO_SELF, 0.5f);
        scale.setDuration(650);
        anim.addAnimation(fade);
        anim.addAnimation(scale);
        center.startAnimation(anim);

        root.addView(center, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        setContentView(root);
    }

    private void showOnboarding(LocalStore store) {
        if (launched || isFinishing()) return;
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(UiKit.BG);
        int pad = UiKit.dp(this, 24);
        root.setPadding(pad, UiKit.dp(this, 48), pad, UiKit.dp(this, 36));

        TextView topTag = new TextView(this);
        topTag.setText("VIVEK MOVIES");
        topTag.setTextColor(UiKit.RED);
        topTag.setTextSize(13);
        topTag.setTypeface(null, Typeface.BOLD);
        topTag.setLetterSpacing(0.18f);
        root.addView(topTag);

        View spacerTop = new View(this);
        root.addView(spacerTop, new LinearLayout.LayoutParams(1, 0, 1f));

        TextView stepLbl = new TextView(this);
        stepLbl.setTextColor(UiKit.GOLD);
        stepLbl.setTextSize(12);
        stepLbl.setTypeface(null, Typeface.BOLD);
        root.addView(stepLbl);

        TextView titleTv = new TextView(this);
        titleTv.setTextColor(Color.WHITE);
        titleTv.setTextSize(28);
        titleTv.setTypeface(null, Typeface.BOLD);
        titleTv.setPadding(0, UiKit.dp(this, 10), 0, UiKit.dp(this, 12));
        root.addView(titleTv);

        TextView bodyTv = new TextView(this);
        bodyTv.setTextColor(UiKit.DIM);
        bodyTv.setTextSize(15);
        bodyTv.setLineSpacing(UiKit.dp(this, 5), 1f);
        root.addView(bodyTv);

        View spacerBot = new View(this);
        root.addView(spacerBot, new LinearLayout.LayoutParams(1, 0, 1.2f));

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.CENTER_VERTICAL);

        Button skipBtn = new Button(this);
        skipBtn.setText("Skip");
        skipBtn.setTextColor(UiKit.DIM);
        skipBtn.setAllCaps(false);
        skipBtn.setBackground(UiKit.roundBg(this, UiKit.SURFACE, 12, UiKit.BORDER, 1));
        skipBtn.setPadding(UiKit.dp(this, 20), UiKit.dp(this, 12), UiKit.dp(this, 20), UiKit.dp(this, 12));
        skipBtn.setOnClickListener(v -> {
            store.setOnboardingDone(true);
            routeNext(false);
        });
        btnRow.addView(skipBtn);

        View gap = new View(this);
        btnRow.addView(gap, new LinearLayout.LayoutParams(0, 1, 1f));

        Button nextBtn = new Button(this);
        nextBtn.setTextColor(Color.WHITE);
        nextBtn.setAllCaps(false);
        nextBtn.setTypeface(null, Typeface.BOLD);
        nextBtn.setBackground(UiKit.redGradientBg(this, 12));
        nextBtn.setPadding(UiKit.dp(this, 28), UiKit.dp(this, 12), UiKit.dp(this, 28), UiKit.dp(this, 12));
        btnRow.addView(nextBtn);

        root.addView(btnRow);
        setContentView(root);

        Runnable render = () -> {
            stepLbl.setText("0" + (obStep + 1) + " / 03");
            titleTv.setText(obTitles[obStep]);
            bodyTv.setText(obBodies[obStep]);
            nextBtn.setText(obStep == 2 ? "Start Watching →" : "Continue →");
        };
        render.run();

        nextBtn.setOnClickListener(v -> {
            if (obStep < 2) {
                obStep++;
                render.run();
            } else {
                store.setOnboardingDone(true);
                routeNext(false);
            }
        });
    }

    private void routeNext(boolean isTv) {
        if (launched || isFinishing()) return;
        launched = true;
        Intent i = new Intent(this, isTv ? TvActivity.class : MainActivity.class);
        startActivity(i);
        finish();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
