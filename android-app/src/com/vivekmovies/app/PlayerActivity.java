package com.vivekmovies.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

public class PlayerActivity extends Activity implements SurfaceHolder.Callback {
    public static final String EXTRA_URL = "url";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_SUB = "sub";
    public static final String EXTRA_START_SEC = "start_sec";
    public static final String EXTRA_PREFER_LANG = "prefer_lang";
    public static final String EXTRA_SLUG = "slug";
    public static final String EXTRA_EP = "ep";
    public static final String EXTRA_IMAGE = "image";
    public static final String EXTRA_SOURCES_JSON = "sources_json";

    private FrameLayout root;
    private SurfaceView surfaceView;
    private SurfaceHolder surfaceHolder;
    private MediaPlayer mp;
    private ProgressBar spinner;
    private LinearLayout topBar;
    private LinearLayout bottomBar;
    private TextView titleView;
    private TextView hudView;
    private TextView subtitleView;
    private TextView timeView;
    private SeekBar seekBar;
    private Button playBtn;
    private Button qualBtn;
    private Button audioBtn;
    private Button subBtn;
    private Button lockBtn;
    private Button fitBtn;
    private Button speedBtn;

    private String streamUrl = "";
    private String movieTitle = "VIVEK MOVIES";
    private String subTitle = "";
    private String preferLang = "";
    private String slug = "";
    private String ep = "";
    private String imageUrl = "";
    private int startSec = 0;

    private int videoW = 16;
    private int videoH = 9;
    private int fitMode = 0;
    private final String[] fitLabels = { "Fit", "Fill", "16:9", "4:3", "Zoom" };
    private float zoomScale = 1.0f;
    private float playbackSpeed = 1.0f;
    private int selectedAudioIdx = -1;
    private int selectedSubIdx = -1;
    private boolean isPrepared = false;
    private boolean surfaceReady = false;
    private boolean controlsVisible = true;
    private boolean userSeeking = false;
    private boolean screenLocked = false;
    private int errorRetries = 0;
    private int activeSourceIdx = 0;

    private LocalStore store;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private GestureDetector gestureDetector;
    private ScaleGestureDetector scaleDetector;
    private AudioManager audioManager;
    private int maxVol = 15;
    private int dragMode = 0;
    private float downX, downY;
    private float startBright = 0.6f;
    private int startVol = 7;
    private int startSeekMs = 0;

    private static class TrackItem {
        final int index;
        final int type;
        final String label;
        TrackItem(int index, int type, String label) {
            this.index = index;
            this.type = type;
            this.label = label;
        }
    }

    private static class SourceItem {
        final String cleanLabel;
        final int rank;
        final String playUrl;
        final String fileUrl;
        final List<SubSource> subTracks = new ArrayList<>();
        SourceItem(String l, int r, String p, String f) {
            cleanLabel = l; rank = r; playUrl = p; fileUrl = f;
        }
    }

    private static class SubSource {
        final int trackNumber;
        final String lang;
        SubSource(int n, String l) { trackNumber = n; lang = l; }
    }

    private static class SubCue {
        final double start;
        final double end;
        final String text;
        SubCue(double s, double e, String t) { start = s; end = e; text = t; }
    }

    private final List<TrackItem> audioTracks = new ArrayList<>();
    private final List<TrackItem> subTracks = new ArrayList<>();
    private final List<SourceItem> sources = new ArrayList<>();
    private final List<SubCue> mkvCues = new ArrayList<>();
    private int activeMkvSubTrack = -1;
    private double loadedSubUntil = -1;
    private boolean subLoading = false;

    private final Runnable hideControlsRun = () -> setControlsVisible(false);
    private final Runnable hideHudRun = () -> { if (hudView != null) hudView.setVisibility(View.GONE); };
    private final Runnable tickRun = new Runnable() {
        @Override
        public void run() {
            updateProgressUi();
            handler.postDelayed(this, 450);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        applyImmersive();

        store = new LocalStore(this);
        streamUrl = getIntent().getStringExtra(EXTRA_URL);
        if (streamUrl == null) streamUrl = "";
        String t = getIntent().getStringExtra(EXTRA_TITLE);
        if (t != null && !t.isEmpty()) movieTitle = t;
        String s = getIntent().getStringExtra(EXTRA_SUB);
        if (s != null) subTitle = s;
        String pl = getIntent().getStringExtra(EXTRA_PREFER_LANG);
        if (pl != null) preferLang = pl.trim();
        String sg = getIntent().getStringExtra(EXTRA_SLUG);
        if (sg != null) slug = sg;
        String epS = getIntent().getStringExtra(EXTRA_EP);
        if (epS != null) ep = epS;
        String im = getIntent().getStringExtra(EXTRA_IMAGE);
        if (im != null) imageUrl = im;
        startSec = Math.max(0, getIntent().getIntExtra(EXTRA_START_SEC, 0));

        parseSourcesJson(getIntent().getStringExtra(EXTRA_SOURCES_JSON));

        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager != null) {
            maxVol = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            startVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        }

        buildUi();
        setupGestures();
    }

    private void parseSourcesJson(String raw) {
        sources.clear();
        if (raw == null || raw.isEmpty()) return;
        try {
            JSONObject obj = new JSONObject(raw);
            JSONArray arr = obj.optJSONArray("sources");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject so = arr.optJSONObject(i);
                    if (so == null) continue;
                    String qRaw = so.optString("quality", "HD");
                    String[] cleaned = cleanQualityLabel(qRaw);
                    String fileU = so.optString("file", "");
                    String plU = ApiClient.absUrl(so.optString("playlist", ""));
                    String useU = !fileU.isEmpty() ? fileU : plU;
                    if (useU.isEmpty()) continue;
                    SourceItem item = new SourceItem(cleaned[0], Integer.parseInt(cleaned[1]), useU, fileU);
                    JSONArray subs = so.optJSONArray("subtitleTracks");
                    if (subs == null || subs.length() == 0) subs = obj.optJSONArray("subtitleTracks");
                    if (subs != null) {
                        for (int j = 0; j < subs.length(); j++) {
                            JSONObject subO = subs.optJSONObject(j);
                            if (subO == null) continue;
                            int tn = subO.optInt("trackNumber", 0);
                            if (tn > 0) {
                                String l = subO.optString("language", "Subtitle");
                                item.subTracks.add(new SubSource(tn, l.isEmpty() ? "Track " + tn : l));
                            }
                        }
                    }
                    sources.add(item);
                }
            }
        } catch (Exception ignored) {}
    }

    private static String[] cleanQualityLabel(String raw) {
        String s = raw == null ? "" : raw.toLowerCase(Locale.ROOT);
        if (s.contains("2160") || s.contains("4k")) return new String[]{"2160p · 4K", "2160"};
        if (s.contains("1440")) return new String[]{"1440p", "1440"};
        if (s.contains("1080")) return new String[]{"1080p", "1080"};
        if (s.contains("720")) return new String[]{"720p", "720"};
        if (s.contains("480")) return new String[]{"480p", "480"};
        if (s.contains("360")) return new String[]{"360p", "360"};
        return new String[]{"HD", "540"};
    }

    @SuppressWarnings("deprecation")
    private void applyImmersive() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
    }

    private void buildUi() {
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        surfaceView = new SurfaceView(this);
        root.addView(surfaceView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        surfaceHolder = surfaceView.getHolder();
        surfaceHolder.addCallback(this);

        spinner = new ProgressBar(this);
        root.addView(spinner, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        subtitleView = new TextView(this);
        subtitleView.setTextColor(Color.WHITE);
        subtitleView.setTextSize(17);
        subtitleView.setTypeface(null, Typeface.BOLD);
        subtitleView.setGravity(Gravity.CENTER);
        subtitleView.setPadding(24, 10, 24, 10);
        subtitleView.setBackgroundColor(Color.argb(185, 0, 0, 0));
        subtitleView.setVisibility(View.GONE);
        FrameLayout.LayoutParams subLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        subLp.bottomMargin = UiKit.dp(this, 78);
        root.addView(subtitleView, subLp);

        hudView = new TextView(this);
        hudView.setTextColor(Color.WHITE);
        hudView.setTextSize(16);
        hudView.setPadding(36, 18, 36, 18);
        hudView.setBackgroundColor(Color.argb(200, 14, 16, 26));
        hudView.setVisibility(View.GONE);
        root.addView(hudView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        // Top Bar
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.argb(175, 6, 7, 12));
        topBar.setPadding(20, 16, 20, 16);

        Button backBtn = makePillButton("← Back");
        backBtn.setOnClickListener(v -> finish());
        topBar.addView(backBtn);

        titleView = new TextView(this);
        titleView.setText(subTitle.isEmpty() ? movieTitle : (movieTitle + " — " + subTitle));
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(14.5f);
        titleView.setSingleLine(true);
        LinearLayout.LayoutParams tLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        tLp.setMargins(16, 0, 10, 0);
        topBar.addView(titleView, tLp);

        qualBtn = makePillButton(sources.isEmpty() ? "Auto" : sources.get(0).cleanLabel);
        qualBtn.setOnClickListener(v -> showQualityDialog());
        topBar.addView(qualBtn);

        audioBtn = makePillButton("♪ Audio");
        audioBtn.setTextColor(Color.parseColor("#f5c451"));
        audioBtn.setOnClickListener(v -> showAudioDialog());
        topBar.addView(audioBtn);

        subBtn = makePillButton("CC");
        subBtn.setOnClickListener(v -> showSubDialog());
        topBar.addView(subBtn);

        lockBtn = makePillButton("🔓");
        lockBtn.setOnClickListener(v -> toggleLock());
        topBar.addView(lockBtn);

        root.addView(topBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

        // Bottom Controls Bar
        bottomBar = new LinearLayout(this);
        bottomBar.setOrientation(LinearLayout.VERTICAL);
        bottomBar.setBackgroundColor(Color.argb(190, 6, 7, 12));
        bottomBar.setPadding(24, 12, 24, 20);

        seekBar = new SeekBar(this);
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar sb, int progress, boolean fromUser) {
                if (fromUser && mp != null && isPrepared) {
                    timeView.setText(fmtTime(progress) + " / " + fmtTime(mp.getDuration()));
                }
            }
            @Override
            public void onStartTrackingTouch(SeekBar sb) {
                userSeeking = true;
                handler.removeCallbacks(hideControlsRun);
            }
            @Override
            public void onStopTrackingTouch(SeekBar sb) {
                userSeeking = false;
                if (mp != null && isPrepared) {
                    mp.seekTo(sb.getProgress());
                    checkMkvSubWindow();
                }
                scheduleHide();
            }
        });
        bottomBar.addView(seekBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, 8, 0, 0);

        playBtn = makePillButton("❚❚");
        playBtn.setOnClickListener(v -> togglePlay());
        row.addView(playBtn);

        Button rwBtn = makePillButton("-10s");
        rwBtn.setOnClickListener(v -> seekBy(-10000));
        row.addView(rwBtn);

        Button fwBtn = makePillButton("+10s");
        fwBtn.setOnClickListener(v -> seekBy(10000));
        row.addView(fwBtn);

        timeView = new TextView(this);
        timeView.setText("0:00 / 0:00");
        timeView.setTextColor(Color.LTGRAY);
        timeView.setTextSize(13);
        LinearLayout.LayoutParams tmLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        tmLp.setMargins(12, 0, 8, 0);
        row.addView(timeView, tmLp);

        speedBtn = makePillButton("1.0x");
        speedBtn.setOnClickListener(v -> showSpeedDialog());
        row.addView(speedBtn);

        fitBtn = makePillButton("Fit");
        fitBtn.setOnClickListener(v -> cycleFitMode());
        row.addView(fitBtn);

        bottomBar.addView(row);
        root.addView(bottomBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        setContentView(root);
        root.setFocusable(true);
        root.requestFocus();
    }

    private void toggleLock() {
        screenLocked = !screenLocked;
        lockBtn.setText(screenLocked ? "🔒" : "🔓");
        lockBtn.setBackgroundColor(screenLocked ? UiKit.RED : Color.argb(110, 255, 255, 255));
        int vis = screenLocked ? View.GONE : View.VISIBLE;
        bottomBar.setVisibility(vis);
        qualBtn.setVisibility(vis);
        audioBtn.setVisibility(vis);
        subBtn.setVisibility(vis);
        showHud(screenLocked ? "🔒 Screen Locked" : "🔓 Unlocked");
    }

    private Button makePillButton(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextColor(Color.WHITE);
        b.setTextSize(12.5f);
        b.setAllCaps(false);
        b.setBackgroundColor(Color.argb(110, 255, 255, 255));
        b.setPadding(20, 8, 20, 8);
        b.setMinimumHeight(0);
        b.setMinHeight(0);
        b.setMinimumWidth(0);
        b.setMinWidth(0);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(5, 0, 5, 0);
        b.setLayoutParams(lp);
        return b;
    }

    private void setupGestures() {
        scaleDetector = new ScaleGestureDetector(this, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override
            public boolean onScale(ScaleGestureDetector d) {
                if (screenLocked) return false;
                zoomScale = Math.max(0.8f, Math.min(2.6f, zoomScale * d.getScaleFactor()));
                applySurfaceSize();
                showHud("Zoom " + Math.round(zoomScale * 100) + "%");
                return true;
            }
        });

        gestureDetector = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onSingleTapConfirmed(MotionEvent e) {
                setControlsVisible(!controlsVisible);
                return true;
            }

            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (screenLocked) return false;
                int w = root.getWidth();
                if (e.getX() < w * 0.45f) {
                    seekBy(-10000);
                    showHud("⟲ -10s");
                } else {
                    seekBy(10000);
                    showHud("+10s ⟳");
                }
                return true;
            }
        });

        root.setOnTouchListener((v, ev) -> {
            scaleDetector.onTouchEvent(ev);
            if (ev.getPointerCount() > 1) return true;
            gestureDetector.onTouchEvent(ev);
            if (screenLocked) return true;

            int action = ev.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                downX = ev.getX();
                downY = ev.getY();
                dragMode = 0;
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                startBright = lp.screenBrightness < 0 ? 0.5f : lp.screenBrightness;
                startVol = audioManager != null ? audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) : 7;
                startSeekMs = (mp != null && isPrepared) ? mp.getCurrentPosition() : 0;
            } else if (action == MotionEvent.ACTION_MOVE) {
                float dx = ev.getX() - downX;
                float dy = ev.getY() - downY;
                if (dragMode == 0 && (Math.abs(dx) > 36 || Math.abs(dy) > 36)) {
                    if (Math.abs(dx) > Math.abs(dy) * 1.25f) dragMode = 3;
                    else dragMode = downX < root.getWidth() * 0.5f ? 1 : 2;
                }
                if (dragMode == 1) {
                    float nb = Math.max(0.05f, Math.min(1.0f, startBright - dy / (root.getHeight() * 0.75f)));
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    lp.screenBrightness = nb;
                    getWindow().setAttributes(lp);
                    showHud("☀ Brightness " + Math.round(nb * 100) + "%");
                } else if (dragMode == 2 && audioManager != null) {
                    int nv = Math.max(0, Math.min(maxVol, Math.round(startVol - (dy / (root.getHeight() * 0.7f)) * maxVol)));
                    audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, nv, 0);
                    showHud("🔊 Volume " + Math.round((nv * 100f) / maxVol) + "%");
                } else if (dragMode == 3 && mp != null && isPrepared) {
                    int delta = Math.round((dx / Math.max(300, root.getWidth())) * 180000f);
                    int target = Math.max(0, Math.min(mp.getDuration(), startSeekMs + delta));
                    showHud((delta >= 0 ? "⏩ +" : "⏪ ") + Math.round(delta / 1000f) + "s (" + fmtTime(target) + ")");
                }
            } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                if (dragMode == 3 && mp != null && isPrepared) {
                    float dx = ev.getX() - downX;
                    int delta = Math.round((dx / Math.max(300, root.getWidth())) * 180000f);
                    int target = Math.max(0, Math.min(mp.getDuration(), startSeekMs + delta));
                    mp.seekTo(target);
                    checkMkvSubWindow();
                }
                dragMode = 0;
            }
            return true;
        });
    }

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        surfaceReady = true;
        initPlayer();
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        applySurfaceSize();
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        surfaceReady = false;
        releasePlayer();
    }

    private void initPlayer() {
        if (!surfaceReady || streamUrl.isEmpty()) return;
        releasePlayer();
        spinner.setVisibility(View.VISIBLE);
        isPrepared = false;
        try {
            mp = new MediaPlayer();
            mp.setDisplay(surfaceHolder);
            mp.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
                .build());
            mp.setOnVideoSizeChangedListener((player, w, h) -> {
                if (w > 0 && h > 0) {
                    videoW = w;
                    videoH = h;
                    applySurfaceSize();
                }
            });
            mp.setOnTimedTextListener((player, text) -> runOnUiThread(() -> {
                if (text != null && text.getText() != null && !text.getText().trim().isEmpty()) {
                    subtitleView.setText(text.getText().trim());
                    subtitleView.setVisibility(View.VISIBLE);
                } else if (activeMkvSubTrack < 0) {
                    subtitleView.setVisibility(View.GONE);
                }
            }));
            mp.setOnPreparedListener(player -> {
                isPrepared = true;
                errorRetries = 0;
                spinner.setVisibility(View.GONE);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                    try {
                        android.media.audiofx.LoudnessEnhancer le = new android.media.audiofx.LoudnessEnhancer(player.getAudioSessionId());
                        le.setTargetGain(350);
                        le.setEnabled(true);
                    } catch (Exception ignored) {}
                }
                int dur = Math.max(0, player.getDuration());
                seekBar.setMax(dur);
                if (startSec > 2 && dur > startSec * 1000) {
                    player.seekTo(startSec * 1000);
                    startSec = 0;
                }
                inspectTracks();
                applySurfaceSize();
                player.start();
                playBtn.setText("❚❚");
                handler.post(tickRun);
                scheduleHide();
                if (store.isSubEnabled() && activeMkvSubTrack < 0 && selectedSubIdx < 0) {
                    autoEnableDefaultSubtitle();
                }
            });
            mp.setOnInfoListener((player, what, extra) -> {
                if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) spinner.setVisibility(View.VISIBLE);
                else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END) spinner.setVisibility(View.GONE);
                return false;
            });
            mp.setOnErrorListener((player, what, extra) -> {
                spinner.setVisibility(View.GONE);
                if (isPrepared) startSec = Math.max(startSec, mp.getCurrentPosition() / 1000);
                if (activeSourceIdx + 1 < sources.size()) {
                    activeSourceIdx++;
                    SourceItem nextSrc = sources.get(activeSourceIdx);
                    streamUrl = nextSrc.playUrl;
                    qualBtn.setText(nextSrc.cleanLabel);
                    showHud("Switching to " + nextSrc.cleanLabel + "...");
                    handler.postDelayed(this::initPlayer, 600);
                    return true;
                }
                if (errorRetries < 2) {
                    errorRetries++;
                    showHud("Reconnecting stream (" + errorRetries + "/2)...");
                    handler.postDelayed(this::initPlayer, 1500L * errorRetries);
                    return true;
                }
                Toast.makeText(this, "Stream error (" + what + "/" + extra + ")", Toast.LENGTH_LONG).show();
                return true;
            });
            mp.setDataSource(this, Uri.parse(streamUrl));
            mp.prepareAsync();
        } catch (Exception ex) {
            spinner.setVisibility(View.GONE);
            Toast.makeText(this, "Cannot open stream: " + ex.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private void autoEnableDefaultSubtitle() {
        if (!sources.isEmpty() && activeSourceIdx < sources.size()) {
            SourceItem cur = sources.get(activeSourceIdx);
            if (!cur.subTracks.isEmpty() && !cur.fileUrl.isEmpty()) {
                activeMkvSubTrack = cur.subTracks.get(0).trackNumber;
                checkMkvSubWindow();
                return;
            }
        }
        if (!subTracks.isEmpty() && mp != null) {
            try {
                selectedSubIdx = subTracks.get(0).index;
                mp.selectTrack(selectedSubIdx);
            } catch (Exception ignored) {}
        }
    }

    private void checkMkvSubWindow() {
        if (activeMkvSubTrack <= 0 || subLoading || sources.isEmpty() || activeSourceIdx >= sources.size()) return;
        SourceItem cur = sources.get(activeSourceIdx);
        if (cur.fileUrl.isEmpty()) return;
        int curSec = (mp != null && isPrepared) ? Math.max(0, mp.getCurrentPosition() / 1000) : 0;
        if (curSec >= loadedSubUntil - 20 || curSec < Math.max(0, loadedSubUntil - 240)) {
            subLoading = true;
            int winStart = Math.max(0, curSec - 5);
            ApiClient.getSubSeg(cur.fileUrl, activeMkvSubTrack, winStart, 210, (json, err) -> {
                subLoading = false;
                if (json == null || !json.optBoolean("ok", false)) return;
                JSONArray cues = json.optJSONArray("cues");
                if (cues == null) return;
                mkvCues.clear();
                for (int i = 0; i < cues.length(); i++) {
                    JSONObject c = cues.optJSONObject(i);
                    if (c == null) continue;
                    String txt = c.optString("text", c.optString("txt", "")).trim();
                    if (!txt.isEmpty()) {
                        mkvCues.add(new SubCue(c.optDouble("start", 0), c.optDouble("end", 0), txt));
                    }
                }
                loadedSubUntil = json.optDouble("end", winStart + 210);
            });
        }
    }

    private boolean isAudioMimeSupported(String mime) {
        if (mime == null || mime.isEmpty()) return true;
        String m = mime.toLowerCase(Locale.ROOT);
        if (m.contains("aac") || m.contains("mp4a") || m.contains("mpeg") || m.contains("opus") || m.contains("vorbis") || m.contains("flac")) {
            return true;
        }
        try {
            MediaCodecList list = new MediaCodecList(MediaCodecList.ALL_CODECS);
            for (MediaCodecInfo info : list.getCodecInfos()) {
                if (info.isEncoder()) continue;
                for (String type : info.getSupportedTypes()) {
                    if (type.equalsIgnoreCase(mime)) return true;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    private void inspectTracks() {
        audioTracks.clear();
        subTracks.clear();
        if (mp == null || !isPrepared) return;
        try {
            MediaPlayer.TrackInfo[] infos = mp.getTrackInfo();
            int aNum = 1, sNum = 1;
            int matchedIdx = -1;
            String matchedLbl = "";
            for (int i = 0; i < infos.length; i++) {
                MediaPlayer.TrackInfo info = infos[i];
                int t = info.getTrackType();
                String lang = friendlyLang(info.getLanguage());
                String fmt = "";
                boolean decOk = true;
                MediaFormat mf = info.getFormat();
                if (mf != null) {
                    String mime = mf.containsKey(MediaFormat.KEY_MIME) ? mf.getString(MediaFormat.KEY_MIME) : "";
                    int ch = mf.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? mf.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 0;
                    fmt = describeCodec(mime, ch);
                    decOk = isAudioMimeSupported(mime);
                }
                if (t == MediaPlayer.TrackInfo.MEDIA_TRACK_TYPE_AUDIO) {
                    String lbl = (aNum++) + ". " + (lang.isEmpty() ? "Audio" : lang)
                        + (fmt.isEmpty() ? "" : (" · " + fmt))
                        + (!decOk ? " (Decoder N/A)" : "");
                    audioTracks.add(new TrackItem(i, t, lbl));
                    if (selectedAudioIdx < 0) selectedAudioIdx = i;
                    if (!preferLang.isEmpty() && matchedIdx < 0 && lbl.toLowerCase(Locale.ROOT).contains(preferLang.toLowerCase(Locale.ROOT))) {
                        matchedIdx = i;
                        matchedLbl = lbl;
                    }
                } else if (t == MediaPlayer.TrackInfo.MEDIA_TRACK_TYPE_TIMEDTEXT) {
                    String lbl = "Subtitle " + (sNum++) + (lang.isEmpty() ? "" : (" · " + lang));
                    subTracks.add(new TrackItem(i, t, lbl));
                }
            }
            if (matchedIdx >= 0 && matchedIdx != selectedAudioIdx) {
                try {
                    mp.selectTrack(matchedIdx);
                    selectedAudioIdx = matchedIdx;
                    showHud("♪ " + matchedLbl);
                } catch (Exception ignored) {}
            }
            if (audioTracks.size() > 1) {
                audioBtn.setText("♪ Audio (" + audioTracks.size() + ")");
            }
        } catch (Exception ignored) {}
    }

    private String describeCodec(String mime, int ch) {
        if (mime == null) mime = "";
        String m = mime.toLowerCase(Locale.ROOT);
        String c = "";
        if (m.contains("eac3")) c = "Dolby Digital Plus";
        else if (m.contains("ac3")) c = "Dolby Digital";
        else if (m.contains("aac") || m.contains("mp4a")) c = "AAC";
        else if (m.contains("opus")) c = "Opus";
        else if (m.contains("flac")) c = "FLAC";
        else if (m.contains("dts")) c = "DTS";
        else if (!m.isEmpty()) c = m.replace("audio/", "").toUpperCase(Locale.ROOT);
        String chLbl = ch >= 8 ? "7.1" : (ch >= 6 ? "5.1" : (ch == 2 ? "Stereo" : (ch > 0 ? ch + "ch" : "")));
        if (!c.isEmpty() && !chLbl.isEmpty()) return c + " " + chLbl;
        return c.isEmpty() ? chLbl : c;
    }

    private String friendlyLang(String code) {
        if (code == null) return "";
        String c = code.trim().toLowerCase(Locale.ROOT);
        if (c.equals("und") || c.isEmpty()) return "Default";
        if (c.startsWith("hi")) return "Hindi";
        if (c.startsWith("en")) return "English";
        if (c.startsWith("te")) return "Telugu";
        if (c.startsWith("ta")) return "Tamil";
        if (c.startsWith("ml")) return "Malayalam";
        if (c.startsWith("kn")) return "Kannada";
        if (c.startsWith("ja") || c.startsWith("jp")) return "Japanese";
        if (c.startsWith("ko")) return "Korean";
        return c.toUpperCase(Locale.ROOT);
    }

    private void showQualityDialog() {
        if (sources.isEmpty()) {
            Toast.makeText(this, "Single adaptive stream active (" + videoH + "p)", Toast.LENGTH_SHORT).show();
            return;
        }
        String[] labels = new String[sources.size()];
        for (int i = 0; i < sources.size(); i++) labels[i] = sources.get(i).cleanLabel;
        new AlertDialog.Builder(this, AlertDialog.THEME_DEVICE_DEFAULT_DARK)
            .setTitle("Video Quality")
            .setSingleChoiceItems(labels, activeSourceIdx, (dlg, which) -> {
                if (which != activeSourceIdx) {
                    activeSourceIdx = which;
                    SourceItem sel = sources.get(which);
                    if (mp != null && isPrepared) startSec = Math.max(0, mp.getCurrentPosition() / 1000);
                    streamUrl = sel.playUrl;
                    qualBtn.setText(sel.cleanLabel);
                    showHud("Quality: " + sel.cleanLabel);
                    initPlayer();
                }
                dlg.dismiss();
            })
            .setNegativeButton("Close", null)
            .show();
    }

    private void showAudioDialog() {
        if (mp == null || !isPrepared) return;
        inspectTracks();
        if (audioTracks.isEmpty()) {
            Toast.makeText(this, "No switchable audio tracks detected in this stream", Toast.LENGTH_SHORT).show();
            return;
        }
        String[] names = new String[audioTracks.size()];
        int checked = 0;
        for (int i = 0; i < audioTracks.size(); i++) {
            names[i] = audioTracks.get(i).label;
            if (audioTracks.get(i).index == selectedAudioIdx) checked = i;
        }
        new AlertDialog.Builder(this, AlertDialog.THEME_DEVICE_DEFAULT_DARK)
            .setTitle("Select Audio Track")
            .setSingleChoiceItems(names, checked, (dlg, which) -> {
                TrackItem item = audioTracks.get(which);
                try {
                    mp.selectTrack(item.index);
                    selectedAudioIdx = item.index;
                    showHud("♪ " + item.label);
                } catch (Exception ex) {
                    Toast.makeText(this, "Cannot switch track: " + ex.getMessage(), Toast.LENGTH_SHORT).show();
                }
                dlg.dismiss();
            })
            .setNegativeButton("Close", null)
            .show();
    }

    private void showSubDialog() {
        if (mp == null || !isPrepared) return;
        inspectTracks();
        List<String> names = new ArrayList<>();
        List<Integer> types = new ArrayList<>(); // 0=off, 1=timedtext, 2=mkvseg
        List<Integer> ids = new ArrayList<>();
        names.add("Off"); types.add(0); ids.add(-1);
        int checked = 0;

        for (TrackItem tt : subTracks) {
            if (tt.index == selectedSubIdx && activeMkvSubTrack < 0) checked = names.size();
            names.add(tt.label); types.add(1); ids.add(tt.index);
        }
        if (!sources.isEmpty() && activeSourceIdx < sources.size()) {
            for (SubSource ss : sources.get(activeSourceIdx).subTracks) {
                if (ss.trackNumber == activeMkvSubTrack) checked = names.size();
                names.add(ss.lang + " (SRT Sync)"); types.add(2); ids.add(ss.trackNumber);
            }
        }

        new AlertDialog.Builder(this, AlertDialog.THEME_DEVICE_DEFAULT_DARK)
            .setTitle("Subtitles")
            .setSingleChoiceItems(names.toArray(new String[0]), checked, (dlg, which) -> {
                int kind = types.get(which);
                int id = ids.get(which);
                try {
                    if (kind == 0) {
                        if (selectedSubIdx >= 0) mp.deselectTrack(selectedSubIdx);
                        selectedSubIdx = -1;
                        activeMkvSubTrack = -1;
                        mkvCues.clear();
                        subtitleView.setVisibility(View.GONE);
                        store.setSubEnabled(false);
                        showHud("Subtitles Off");
                    } else if (kind == 1) {
                        activeMkvSubTrack = -1;
                        mkvCues.clear();
                        mp.selectTrack(id);
                        selectedSubIdx = id;
                        store.setSubEnabled(true);
                        showHud("CC " + names.get(which));
                    } else {
                        if (selectedSubIdx >= 0) mp.deselectTrack(selectedSubIdx);
                        selectedSubIdx = -1;
                        activeMkvSubTrack = id;
                        loadedSubUntil = -1;
                        store.setSubEnabled(true);
                        checkMkvSubWindow();
                        showHud("CC " + names.get(which));
                    }
                } catch (Exception ex) {
                    Toast.makeText(this, "Subtitle switch failed", Toast.LENGTH_SHORT).show();
                }
                dlg.dismiss();
            })
            .setNegativeButton("Close", null)
            .show();
    }

    private void showSpeedDialog() {
        final String[] lbls = { "0.75x", "1.0x (Normal)", "1.25x", "1.5x", "2.0x" };
        final float[] vals = { 0.75f, 1.0f, 1.25f, 1.5f, 2.0f };
        new AlertDialog.Builder(this, AlertDialog.THEME_DEVICE_DEFAULT_DARK)
            .setTitle("Playback Speed")
            .setItems(lbls, (dlg, which) -> {
                playbackSpeed = vals[which];
                speedBtn.setText(playbackSpeed + "x");
                if (mp != null && isPrepared && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    try {
                        PlaybackParams pp = mp.getPlaybackParams();
                        pp.setSpeed(playbackSpeed);
                        mp.setPlaybackParams(pp);
                    } catch (Exception ignored) {}
                }
            })
            .show();
    }

    private void cycleFitMode() {
        fitMode = (fitMode + 1) % fitLabels.length;
        zoomScale = (fitMode == 4) ? 1.25f : 1.0f;
        fitBtn.setText(fitLabels[fitMode]);
        applySurfaceSize();
        showHud("Screen: " + fitLabels[fitMode]);
    }

    private void applySurfaceSize() {
        if (root == null || surfaceView == null) return;
        int rw = root.getWidth();
        int rh = root.getHeight();
        if (rw <= 0 || rh <= 0) return;

        float targetAspect;
        if (fitMode == 2) targetAspect = 16f / 9f;
        else if (fitMode == 3) targetAspect = 4f / 3f;
        else targetAspect = (float) videoW / Math.max(1, videoH);

        int w, h;
        if (fitMode == 1) {
            if ((float) rw / rh > targetAspect) { w = rw; h = Math.round(rw / targetAspect); }
            else { h = rh; w = Math.round(rh * targetAspect); }
        } else {
            if ((float) rw / rh > targetAspect) { h = rh; w = Math.round(rh * targetAspect); }
            else { w = rw; h = Math.round(rw / targetAspect); }
        }
        w = Math.round(w * zoomScale);
        h = Math.round(h * zoomScale);
        surfaceView.setLayoutParams(new FrameLayout.LayoutParams(w, h, Gravity.CENTER));
    }

    private void togglePlay() {
        if (mp == null || !isPrepared) return;
        if (mp.isPlaying()) {
            mp.pause();
            playBtn.setText("▶");
            setControlsVisible(true);
            handler.removeCallbacks(hideControlsRun);
        } else {
            mp.start();
            playBtn.setText("❚❚");
            scheduleHide();
        }
    }

    private void seekBy(int deltaMs) {
        if (mp == null || !isPrepared) return;
        int pos = Math.max(0, Math.min(mp.getDuration(), mp.getCurrentPosition() + deltaMs));
        mp.seekTo(pos);
        checkMkvSubWindow();
        updateProgressUi();
    }

    private void updateProgressUi() {
        if (mp == null || !isPrepared || userSeeking) return;
        int pos = Math.max(0, mp.getCurrentPosition());
        int dur = Math.max(0, mp.getDuration());
        seekBar.setProgress(pos);
        timeView.setText(fmtTime(pos) + " / " + fmtTime(dur));
        if (activeMkvSubTrack > 0) {
            checkMkvSubWindow();
            double sec = pos / 1000.0;
            String found = "";
            for (SubCue c : mkvCues) {
                if (sec >= c.start && sec <= c.end) { found = c.text; break; }
            }
            if (!found.isEmpty()) {
                subtitleView.setText(found);
                subtitleView.setVisibility(View.VISIBLE);
            } else {
                subtitleView.setVisibility(View.GONE);
            }
        }
    }

    private void setControlsVisible(boolean show) {
        controlsVisible = show;
        topBar.setVisibility(show ? View.VISIBLE : View.GONE);
        bottomBar.setVisibility((show && !screenLocked) ? View.VISIBLE : View.GONE);
        if (show) scheduleHide();
    }

    private void scheduleHide() {
        handler.removeCallbacks(hideControlsRun);
        if (mp != null && isPrepared && mp.isPlaying()) {
            handler.postDelayed(hideControlsRun, 3800);
        }
    }

    private void showHud(String msg) {
        hudView.setText(msg);
        hudView.setVisibility(View.VISIBLE);
        handler.removeCallbacks(hideHudRun);
        handler.postDelayed(hideHudRun, 1100);
    }

    private static String fmtTime(int ms) {
        int sec = Math.max(0, ms / 1000);
        int h = sec / 3600;
        int m = (sec % 3600) / 60;
        int s = sec % 60;
        if (h > 0) return String.format(Locale.ROOT, "%d:%02d:%02d", h, m, s);
        return String.format(Locale.ROOT, "%d:%02d", m, s);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || keyCode == KeyEvent.KEYCODE_DPAD_CENTER) {
            togglePlay();
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT || keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
            seekBy(10000);
            showHud("+10s ⟳");
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_MEDIA_REWIND) {
            seekBy(-10000);
            showHud("⟲ -10s");
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_DPAD_UP || keyCode == KeyEvent.KEYCODE_DPAD_DOWN) {
            setControlsVisible(true);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    private void saveCurrentProgress() {
        if (!slug.isEmpty() && mp != null && isPrepared && store != null) {
            store.saveProgress(slug, ep, movieTitle, imageUrl, mp.getCurrentPosition() / 1000, mp.getDuration() / 1000);
        }
    }

    private void releasePlayer() {
        saveCurrentProgress();
        handler.removeCallbacks(tickRun);
        handler.removeCallbacks(hideControlsRun);
        isPrepared = false;
        if (mp != null) {
            try { mp.stop(); } catch (Exception ignored) {}
            try { mp.release(); } catch (Exception ignored) {}
            mp = null;
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        saveCurrentProgress();
        if (mp != null && isPrepared && mp.isPlaying()) {
            mp.pause();
            playBtn.setText("▶");
        }
    }

    @Override
    protected void onDestroy() {
        releasePlayer();
        super.onDestroy();
    }
}
