/* ============================================================================
   VIVEK MOVIES — Premium HLS / HTML5 Cinema Player
   Real HLS.js quality & audio track switching, subtitles + SRT/VTT loader,
   speed, PiP, theatre, skip intro, resume, gestures, keyboard & auto-next.
   ============================================================================ */
(function () {
  "use strict";

  const cfg = window.__VM_PLAYER__;
  if (!cfg || (!cfg.src && !cfg.asyncStreamUrl)) return;

  const shell = document.getElementById("vmPlayerShell");
  const v = document.getElementById("v");
  if (!shell || !v) return;

  const playBtn = document.getElementById("vmPlayBtn");
  const rwBtn = document.getElementById("vmRwBtn");
  const fwBtn = document.getElementById("vmFwBtn");
  const muteBtn = document.getElementById("vmMuteBtn");
  const volRange = document.getElementById("vmVol");
  const timeLbl = document.getElementById("vmTimeLbl");
  const progWrap = document.getElementById("vmProgWrap");
  const progBuf = document.getElementById("vmProgBuf");
  const progCur = document.getElementById("vmProgCur");
  const timeTip = document.getElementById("vmTimeTip");
  const pipBtn = document.getElementById("vmPipBtn");
  const thBtn = document.getElementById("vmTheatreBtn");
  const fsBtn = document.getElementById("vmFsBtn");
  const setBtn = document.getElementById("vmSetBtn");
  const audQuickBtn = document.getElementById("vmAudQuickBtn");
  const subQuickBtn = document.getElementById("vmSubQuickBtn");
  const lockBtn = document.getElementById("vmLockBtn");
  const nativeBtn = document.getElementById("vmNativeBtn");
  const menu = document.getElementById("vmPMenu");
  const menuBody = document.getElementById("vmPMenuBody");
  const skipBtn = document.getElementById("vmSkipBtn");
  const resumeToast = document.getElementById("vmResumeToast");
  const errBox = document.getElementById("vmErrBox");
  const nextBox = document.getElementById("vmNextUp");
  const subBox = document.getElementById("vmSubBox");
  const flashL = document.getElementById("vmFlashL");
  const flashR = document.getElementById("vmFlashR");
  const plyWrap = document.getElementById("vmPlyWrap");

  let hls = null;
  let activeTab = "quality";
  let hideTimer = null;
  let mediaTries = 0;
  let netTries = 0;
  let subOffset = 0;
  let customCues = [];
  let subEnabled = false;
  let screenLocked = false;
  try {
    const pSub = getSavedPref("subOn", null);
    subEnabled = (typeof pSub === "boolean") ? pSub : (localStorage.getItem("vm_sub_on") === "1");
  } catch (_) {}
  const mkvSub = { trackNum: 0, lang: "", loadingKey: "", ranges: [] };
  let nextCancelled = false;
  let nextTimer = null;
  const subStyle = { size: 18, color: "#ffffff", bg: 0.72, bottom: 78 };

  function fmt(sec) {
    if (!isFinite(sec) || sec < 0) return "0:00";
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  }

  function showControls() {
    shell.classList.remove("controls-hidden", "idle");
    clearTimeout(hideTimer);
    if (!v.paused && !menu.classList.contains("open")) {
      hideTimer = setTimeout(() => shell.classList.add("controls-hidden", "idle"), 3000);
    }
  }
  shell.addEventListener("mousemove", showControls);
  shell.addEventListener("touchstart", showControls, { passive: true });

  let lastProgressSec = 0;
  let lastProgressAt = Date.now();
  let stallCount = 0;
  const failedSrcIndices = new Set();

  function togglePlay() {
    unlockAudioCtx();
    if (typeof mkvAudio !== "undefined" && mkvAudio.waitLock) {
      mkvAudio.waitLock = false;
      mkvAudio.waitResume = false;
      shell.classList.remove("buffering");
    }
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    showControls();
  }
  function seekBy(delta) {
    unlockAudioCtx();
    if (!isFinite(v.duration)) return;
    lastProgressAt = Date.now();
    stallCount = 0;
    v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + delta));
    const el = delta < 0 ? flashL : flashR;
    if (el) {
      el.textContent = (delta > 0 ? "+" : "") + delta + "s";
      el.classList.add("show");
      setTimeout(() => el.classList.remove("show"), 550);
    }
    showControls();
  }

  function updatePlayUI() {
    shell.classList.toggle("paused", !!v.paused);
    if (!playBtn) return;
    playBtn.innerHTML = v.paused
      ? '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
    showControls();
  }
  v.addEventListener("play", () => { updatePlayUI(); showControls(); });
  v.addEventListener("pause", () => { updatePlayUI(); shell.classList.remove("controls-hidden"); });
  v.addEventListener("waiting", () => {
    if (!v.paused && v.readyState < 3) shell.classList.add("buffering");
  });
  v.addEventListener("playing", () => {
    clearTimeout(stallTimer);
    errBox.classList.remove("show");
    if (typeof mkvAudio === "undefined" || !mkvAudio.waitLock) shell.classList.remove("buffering");
  });
  v.addEventListener("canplay", () => {
    clearTimeout(stallTimer);
    if (typeof mkvAudio === "undefined" || !mkvAudio.waitLock) shell.classList.remove("buffering");
  });

  if (playBtn) playBtn.onclick = togglePlay;
  if (rwBtn) rwBtn.onclick = () => seekBy(-10);
  if (fwBtn) fwBtn.onclick = () => seekBy(10);

  const gestureHud = document.getElementById("vmGestureHud");
  const aspectBtn = document.getElementById("vmAspectBtn");
  let hudTimer = null;
  let brightnessPct = Math.max(0, Math.min(200, parseInt(localStorage.getItem("vm_bright_pct") || "100", 10)));
  let pinchScale = 1.0;
  const ASPECT_MODES = [
    { name: "Fit", fit: "contain", ratio: "", scale: 1 },
    { name: "Fill", fit: "cover", ratio: "", scale: 1 },
    { name: "16:9", fit: "fill", ratio: "16/9", scale: 1 },
    { name: "21:9", fit: "cover", ratio: "21/9", scale: 1 },
    { name: "4:3", fit: "fill", ratio: "4/3", scale: 1 },
    { name: "Zoom", fit: "contain", ratio: "", scale: 1.25 },
  ];
  let aspectIdx = 0;

  function showGestureHud(txt) {
    if (!gestureHud) return;
    gestureHud.textContent = txt;
    gestureHud.classList.add("show");
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => gestureHud.classList.remove("show"), 950);
  }
  function setBrightnessPct(pct, persist) {
    brightnessPct = Math.max(0, Math.min(200, Math.round(pct)));
    const b = brightnessPct / 100;
    const c = brightnessPct > 100 ? (1 + ((brightnessPct - 100) / 100) * 0.14) : 1;
    v.style.setProperty("--vm-bright", b.toFixed(2));
    v.style.setProperty("--vm-contrast", c.toFixed(2));
    if (window.VMNative && typeof window.VMNative.setBrightness === "function") {
      try { window.VMNative.setBrightness(Math.max(0.04, Math.min(1.0, brightnessPct / 100))); } catch (_) {}
    }
    if (persist) {
      try { localStorage.setItem("vm_bright_pct", String(brightnessPct)); } catch (_) {}
    }
  }
  function applyVideoTransform() {
    const m = ASPECT_MODES[aspectIdx] || ASPECT_MODES[0];
    const sc = pinchScale !== 1.0 ? pinchScale : m.scale;
    v.style.objectFit = m.fit;
    v.style.transform = sc !== 1 ? `scale(${sc.toFixed(2)})` : "";
    shell.style.aspectRatio = document.fullscreenElement ? "" : (m.ratio || "");
    setBrightnessPct(brightnessPct, false);
  }
  setBrightnessPct(brightnessPct, false);
  if (aspectBtn) {
    aspectBtn.onclick = () => {
      aspectIdx = (aspectIdx + 1) % ASPECT_MODES.length;
      pinchScale = 1.0;
      applyVideoTransform();
      aspectBtn.textContent = ASPECT_MODES[aspectIdx].name;
      showGestureHud("Screen: " + ASPECT_MODES[aspectIdx].name);
    };
  }

  // Double-tap left/right + single click toggle + mobile touch gestures (brightness, volume, scrub, pinch zoom)
  let lastTap = 0;
  v.addEventListener("click", (ev) => {
    if (screenLocked) { showControls(); return; }
    const now = Date.now();
    const rect = v.getBoundingClientRect();
    const xRatio = (ev.clientX - rect.left) / Math.max(1, rect.width);
    if (now - lastTap < 280) {
      if (xRatio < 0.35) seekBy(-10);
      else if (xRatio > 0.65) seekBy(10);
      else toggleFs();
      lastTap = 0;
      return;
    }
    lastTap = now;
    setTimeout(() => { if (lastTap && Date.now() - lastTap >= 260) { togglePlay(); lastTap = 0; } }, 270);
  });

  let gMode = "", gStartX = 0, gStartY = 0, gStartVal = 0, gSeekDelta = 0, gPinchStart = 0, gPinchBase = 1;
  const dist2 = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  v.addEventListener("touchstart", (ev) => {
    showControls();
    if (screenLocked) return;
    if (ev.touches.length === 2) {
      gMode = "pinch";
      gPinchStart = dist2(ev.touches[0], ev.touches[1]);
      gPinchBase = pinchScale;
      return;
    }
    if (ev.touches.length !== 1) return;
    gMode = "";
    gSeekDelta = 0;
    gStartX = ev.touches[0].clientX;
    gStartY = ev.touches[0].clientY;
  }, { passive: true });

  v.addEventListener("touchmove", (ev) => {
    if (screenLocked) return;
    if (ev.touches.length === 2 && gMode === "pinch" && gPinchStart > 10) {
      ev.preventDefault();
      pinchScale = Math.max(1.0, Math.min(2.2, gPinchBase * (dist2(ev.touches[0], ev.touches[1]) / gPinchStart)));
      applyVideoTransform();
      showGestureHud(`🔍 Zoom ${pinchScale.toFixed(2)}x`);
      return;
    }
    if (ev.touches.length !== 1) return;
    const dx = ev.touches[0].clientX - gStartX;
    const dy = ev.touches[0].clientY - gStartY;
    if (!gMode) {
      if (Math.abs(dx) < 14 && Math.abs(dy) < 14) return;
      const rect = v.getBoundingClientRect();
      if (Math.abs(dx) > Math.abs(dy)) {
        gMode = "seek";
      } else {
        const isLeft = (gStartX - rect.left) < rect.width * 0.5;
        gMode = isLeft ? "bright" : "vol";
        gStartVal = isLeft ? brightnessPct : (v.muted ? 0 : v.volume);
      }
    }
    ev.preventDefault();
    const rect = v.getBoundingClientRect();
    if (gMode === "bright") {
      const nextPct = gStartVal - (dy / Math.max(150, rect.height)) * 200;
      setBrightnessPct(nextPct, false);
      showGestureHud(`☀ BRIGHTNESS ${brightnessPct}%`);
    } else if (gMode === "vol") {
      const nv = Math.max(0, Math.min(1, gStartVal - (dy / Math.max(140, rect.height))));
      setPlayerVolume(nv, nv === 0);
      showGestureHud(`🔊 VOLUME ${Math.round(nv * 100)}%`);
    } else if (gMode === "seek" && isFinite(v.duration)) {
      gSeekDelta = Math.round((dx / Math.max(180, rect.width)) * 90);
      showGestureHud((gSeekDelta >= 0 ? "⏩ +" : "⏪ ") + gSeekDelta + "s");
    }
  }, { passive: false });

  v.addEventListener("touchend", () => {
    if (gMode === "seek" && gSeekDelta && isFinite(v.duration)) {
      v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + gSeekDelta));
    } else if (gMode === "bright") {
      setBrightnessPct(brightnessPct, true);
    }
    gMode = "";
    gSeekDelta = 0;
  }, { passive: true });

  let userVol = 1;
  let userMuted = false;
  let audBoostPct = 125;
  try {
    const pB = getSavedPref("boostPct", null);
    const savedB = pB != null ? parseInt(pB, 10) : parseInt(localStorage.getItem("vm_aud_boost_pct") || "125", 10);
    if (isFinite(savedB)) audBoostPct = Math.max(100, Math.min(180, savedB));
  } catch (_) {}
  function effectiveAudioGain() {
    return (userMuted ? 0 : userVol) * (audBoostPct / 100);
  }
  function setAudioBoostPct(pct) {
    audBoostPct = Math.max(100, Math.min(180, Math.round(pct || 100)));
    try { localStorage.setItem("vm_aud_boost_pct", String(audBoostPct)); } catch (_) {}
    if (typeof setSavedPref === "function") setSavedPref("boostPct", audBoostPct);
    if (typeof mkvAudio !== "undefined" && mkvAudio.gain) mkvAudio.gain.gain.value = effectiveAudioGain();
  }
  function setPlayerVolume(vol, muted) {
    userVol = Math.max(0, Math.min(1, isFinite(vol) ? vol : 1));
    userMuted = !!muted;
    v.volume = userVol;
    if (typeof mkvAudio !== "undefined" && mkvAudio.active) {
      v.muted = true;
      if (mkvAudio.gain) mkvAudio.gain.gain.value = effectiveAudioGain();
    } else {
      v.muted = userMuted;
    }
    if (volRange) volRange.value = userMuted ? 0 : userVol;
    if (muteBtn) muteBtn.textContent = userMuted || userVol === 0 ? "🔇" : (userVol < 0.5 ? "🔉" : "🔊");
  }

  // Volume
  if (volRange) {
    volRange.oninput = () => { const val = parseFloat(volRange.value); setPlayerVolume(val, val === 0); };
  }
  if (muteBtn) {
    muteBtn.onclick = () => { setPlayerVolume(userVol || 1, !userMuted); };
  }
  v.addEventListener("volumechange", () => {
    if (typeof mkvAudio !== "undefined" && mkvAudio.active) return;
    userVol = v.volume;
    userMuted = v.muted;
    if (volRange) volRange.value = v.muted ? 0 : v.volume;
    if (muteBtn) muteBtn.textContent = v.muted || v.volume === 0 ? "🔇" : (v.volume < 0.5 ? "🔉" : "🔊");
  });

  // Seek bar
  function seekFromEvent(ev) {
    if (!isFinite(v.duration)) return;
    const rect = progWrap.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    v.currentTime = pct * v.duration;
  }
  if (progWrap) {
    progWrap.addEventListener("click", seekFromEvent);
    progWrap.addEventListener("mousemove", (ev) => {
      if (!isFinite(v.duration)) return;
      const rect = progWrap.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      timeTip.textContent = fmt(pct * v.duration);
      timeTip.style.left = `${pct * 100}%`;
    });
  }

  // Timeupdate: progress bar, skip intro, save resume progress, auto-next, custom subtitles
  let lastSaved = 0;
  v.addEventListener("timeupdate", () => {
    const dur = v.duration || 0;
    const cur = v.currentTime || 0;
    if (!v.paused && v.readyState >= 3 && (!mkvAudio || !mkvAudio.waitLock)) {
      if (shell.classList.contains("buffering")) shell.classList.remove("buffering");
      clearTimeout(stallTimer);
    }
    if (Math.abs(cur - lastProgressSec) > 0.04 && !v.paused) {
      lastProgressSec = cur;
      lastProgressAt = Date.now();
      stallCount = 0;
      if (mkvAudio.active && !mkvAudio.srcNode && mkvAudio.pendingSeg && !mkvAudio.waitLock && v.readyState >= 2) {
        const ps = mkvAudio.pendingSeg;
        mkvAudio.pendingSeg = null;
        playSegSegment(ps, true);
      }
    }
    if (timeLbl) timeLbl.textContent = `${fmt(cur)} / ${fmt(dur)}`;
    if (progCur && dur > 0) progCur.style.width = `${(cur / dur) * 100}%`;
    if (progBuf && v.buffered.length && dur > 0) {
      progBuf.style.width = `${(v.buffered.end(v.buffered.length - 1) / dur) * 100}%`;
    }
    if (skipBtn) skipBtn.classList.toggle("show", cur >= 10 && cur <= 105 && dur > 180);
    if (mkvAudio.active && !v.paused && mkvAudio.curSeg && (mkvAudio.curSeg.segEnd - cur) < 6) {
      prefetchNextMkvSeg();
    }

    // Save progress periodically
    if (window.VMStore && dur > 30 && Date.now() - lastSaved > 4000) {
      lastSaved = Date.now();
      window.VMStore.saveProgress({
        slug: cfg.slug,
        title: cfg.title,
        poster: cfg.poster,
        ep: cfg.ep || "",
        time: cur,
        duration: dur,
        ts: Date.now(),
      });
    }

    // Custom SRT/VTT overlay cues
    renderCustomCue(cur + subOffset);

    // Auto-next episode countdown
    if (cfg.nextEp && !nextCancelled && dur > 60 && dur - cur <= 18 && dur - cur > 0.5) {
      const prof = window.VMStore ? window.VMStore.activeProf() : null;
      if (!prof || !prof.prefs || prof.prefs.autoNext !== false) {
        showNextUp(Math.ceil(dur - cur));
      }
    }
  });

  if (skipBtn) {
    skipBtn.onclick = () => {
      if (isFinite(v.duration)) v.currentTime = Math.min(v.duration - 5, v.currentTime + 85);
      skipBtn.classList.remove("show");
    };
  }

  function showNextUp(secs) {
    if (!nextBox || !cfg.nextEp) return;
    if (!nextBox.classList.contains("show")) {
      nextBox.classList.add("show");
      let left = Math.min(10, secs);
      const upd = () => {
        nextBox.innerHTML = `<div style="font-size:11px;color:var(--gold);font-weight:700;text-transform:uppercase">Up Next in ${left}s</div>
          <div style="font-weight:700;font-size:14px">Episode ${cfg.nextEp}</div>
          <div style="display:flex;gap:8px">
            <a class="btn watch sm" href="/watch/${encodeURIComponent(cfg.slug)}?ep=${cfg.nextEp}">Play Now</a>
            <button type="button" class="btn glass sm" id="vmCancelNext">Cancel</button>
          </div>`;
        const cBtn = document.getElementById("vmCancelNext");
        if (cBtn) cBtn.onclick = () => { nextCancelled = true; clearInterval(nextTimer); nextBox.classList.remove("show"); };
      };
      upd();
      clearInterval(nextTimer);
      nextTimer = setInterval(() => {
        left--;
        if (left <= 0) {
          clearInterval(nextTimer);
          location.href = `/watch/${encodeURIComponent(cfg.slug)}?ep=${cfg.nextEp}`;
        } else upd();
      }, 1000);
    }
  }

  // Fullscreen, Theatre, PiP
  function toggleFs() {
    if (!document.fullscreenElement) {
      (shell.requestFullscreen ? shell.requestFullscreen() : v.webkitEnterFullscreen && v.webkitEnterFullscreen());
      if (screen.orientation && screen.orientation.lock) screen.orientation.lock("landscape").catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && screen.orientation && screen.orientation.unlock) {
      try { screen.orientation.unlock(); } catch (_) {}
    }
    applyVideoTransform();
    showControls();
  });
  if (fsBtn) fsBtn.onclick = toggleFs;
  if (thBtn && plyWrap) thBtn.onclick = () => { plyWrap.classList.toggle("theatre"); };
  if (pipBtn) {
    if (!document.pictureInPictureEnabled) pipBtn.style.display = "none";
    else pipBtn.onclick = () => {
      if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
      else v.requestPictureInPicture().catch(() => {});
    };
  }

  const statsTabBtn = document.querySelector(".vm-pmenu-tab[data-tab='stats']");
  let activeSourceIdx = 0;
  let refreshTries = 0;
  let stallTimer = null;
  let pendingSeek = 0;

  const LANG_MAP = {
    en: "English", eng: "English", hi: "Hindi", hin: "Hindi", te: "Telugu", tel: "Telugu",
    ta: "Tamil", tam: "Tamil", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada",
    ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", es: "Spanish", spa: "Spanish",
    fr: "French", fre: "French", fra: "French", mr: "Marathi", pa: "Punjabi", gu: "Gujarati",
  };
  function friendlyLang(code, name) {
    const k = String(code || "").toLowerCase().split("-")[0];
    return LANG_MAP[k] || name || (code ? code.toUpperCase() : "Track");
  }
  function parseAudioMeta(t) {
    const codecs = String((t && (t.audioCodec || t.codecs)) || (hls && hls.levels && hls.levels[hls.currentLevel >= 0 ? hls.currentLevel : 0]?.audioCodec) || "").toLowerCase();
    let codecLbl = "";
    if (codecs.includes("ec-3")) codecLbl = "Dolby Digital Plus (E-AC3)";
    else if (codecs.includes("ac-3")) codecLbl = "Dolby Digital (AC3)";
    else if (codecs.includes("opus")) codecLbl = "Opus";
    else if (codecs.includes("flac")) codecLbl = "FLAC";
    else if (codecs.includes("mp4a")) codecLbl = "AAC";

    let chLbl = "";
    const ch = String((t && (t.attrs?.CHANNELS || t.channels)) || "");
    if (ch.startsWith("6") || ch === "5.1") chLbl = "5.1";
    else if (ch.startsWith("8") || ch === "7.1") chLbl = "7.1";
    else if (ch === "2" || ch === "2.0") chLbl = "2.0";

    let supported = true;
    if (codecs.includes("ec-3") || codecs.includes("ac-3")) {
      const mime = `audio/mp4; codecs="${codecs.includes("ec-3") ? "ec-3" : "ac-3"}"`;
      supported = !!(window.MediaSource && MediaSource.isTypeSupported(mime)) || !!v.canPlayType(mime);
    }
    return { codecLbl, chLbl, supported };
  }

  function qLabel(lvl) {
    const h = lvl.height || 0;
    const vr = String(lvl.videoRange || "").toUpperCase();
    const vc = String(lvl.videoCodec || lvl.codecs || "").toLowerCase();
    const hdr = vr.includes("PQ") || vr.includes("HLG") || vr.includes("HDR") ? " HDR" : (vc.includes("dvhe") || vc.includes("dvh1") ? " Dolby Vision" : "");
    if (h >= 2160) return "2160p 4K" + hdr;
    if (h >= 1440) return "1440p QHD" + hdr;
    if (h >= 1080) return "1080p Full HD" + hdr;
    if (h >= 720) return "720p HD" + hdr;
    if (h >= 480) return "480p SD";
    if (h > 0) return h + "p";
    return lvl.bitrate ? Math.round(lvl.bitrate / 1000) + " kbps" : "Stream";
  }

  function getSavedPref(k, defVal) {
    const prof = window.VMStore ? window.VMStore.activeProf() : null;
    return (prof && prof.prefs && prof.prefs[k]) || defVal;
  }
  function setSavedPref(k, val) {
    if (!window.VMStore || !window.VMStore.activeProf) return;
    const prof = window.VMStore.activeProf();
    if (!prof) return;
    prof.prefs = prof.prefs || {};
    prof.prefs[k] = val;
    if (window.VMStore.save) window.VMStore.save();
  }

  function applyAudioPreference() {
    const want = String(getSavedPref("lang", "")).toLowerCase();
    if (!want || want === "all") return;
    if (hls && hls.audioTracks && hls.audioTracks.length > 1) {
      const idx = hls.audioTracks.findIndex((t) =>
        friendlyLang(t.lang, t.name).toLowerCase().includes(want) || String(t.lang || "").toLowerCase().startsWith(want.slice(0, 2))
      );
      if (idx >= 0 && hls.audioTrack !== idx) hls.audioTrack = idx;
    } else if (v.audioTracks && v.audioTracks.length > 1) {
      for (let i = 0; i < v.audioTracks.length; i++) {
        const tr = v.audioTracks[i];
        const match = friendlyLang(tr.language, tr.label).toLowerCase().includes(want);
        if (match) {
          for (let j = 0; j < v.audioTracks.length; j++) v.audioTracks[j].enabled = (j === i);
          break;
        }
      }
    }
  }

  function setMenuOpen(open) {
    if (!menu) return;
    menu.classList.toggle("open", !!open);
    if (shell) shell.classList.toggle("menu-open", !!open);
  }

  let activeMkvTrackIdx = 0;
  let audioSwitchBusy = false;
  const mkvAudio = {
    active: false,
    trackNum: 0,
    lang: "",
    ctx: null,
    comp: null,
    gain: null,
    srcNode: null,
    nextNode: null,
    curSeg: null,
    nextSeg: null,
    pendingSeg: null,
    seekTimer: null,
    segCache: [],
    fetchingKey: "",
    aheadKey: "",
    loadCtrl: null,
    prefetchCtrl: null,
    loadingSec: null,
    loadingAt: 0,
    lastErrAt: 0,
    waitTimer: null,
    waitLock: false,
    waitResume: false,
    gen: 0,
  };

  function audioCacheKey(rawUrl, trackNum) {
    return String(rawUrl || "").split("?")[0] + ":" + String(trackNum || 0);
  }

  function cacheMkvSeg(cKey, seg) {
    if (!seg || !seg.buf) return;
    const entry = { cKey, segStart: seg.segStart, segEnd: seg.segEnd, buf: seg.buf };
    mkvAudio.segCache = mkvAudio.segCache.filter((s) => !(s.cKey === cKey && Math.abs(s.segStart - seg.segStart) < 1));
    mkvAudio.segCache.push(entry);
    if (mkvAudio.segCache.length > 36) mkvAudio.segCache.shift();
  }

  function findCachedMkvSeg(cKey, sec) {
    const cands = [mkvAudio.pendingSeg, mkvAudio.curSeg, mkvAudio.nextSeg];
    for (let i = mkvAudio.segCache.length - 1; i >= 0; i--) {
      if (mkvAudio.segCache[i].cKey === cKey) cands.push(mkvAudio.segCache[i]);
    }
    for (let i = 0; i < cands.length; i++) {
      const s = cands[i];
      if (!s || !s.buf) continue;
      if (s.cKey && s.cKey !== cKey) continue;
      if (sec >= s.segStart - 0.55 && sec < s.segEnd - 0.35) return s;
    }
    return null;
  }

  let mkvSwitchSeq = 0;

  function unlockAudioCtx() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!mkvAudio.ctx) {
        mkvAudio.ctx = new AC();
        mkvAudio.gain = mkvAudio.ctx.createGain();
        let node = mkvAudio.gain;
        if (typeof mkvAudio.ctx.createBiquadFilter === "function") {
          const bass = mkvAudio.ctx.createBiquadFilter();
          bass.type = "lowshelf";
          bass.frequency.value = 115;
          bass.gain.value = 1.8;
          const dlg = mkvAudio.ctx.createBiquadFilter();
          dlg.type = "peaking";
          dlg.frequency.value = 2200;
          dlg.Q.value = 1.1;
          dlg.gain.value = 2.6;
          node.connect(bass);
          bass.connect(dlg);
          node = dlg;
        }
        if (typeof mkvAudio.ctx.createDynamicsCompressor === "function") {
          mkvAudio.comp = mkvAudio.ctx.createDynamicsCompressor();
          mkvAudio.comp.threshold.value = -12;
          mkvAudio.comp.knee.value = 16;
          mkvAudio.comp.ratio.value = 4.0;
          mkvAudio.comp.attack.value = 0.004;
          mkvAudio.comp.release.value = 0.14;
          node.connect(mkvAudio.comp);
          mkvAudio.comp.connect(mkvAudio.ctx.destination);
        } else {
          node.connect(mkvAudio.ctx.destination);
        }
        mkvAudio.ctx.onstatechange = () => {
          if (mkvAudio.ctx && mkvAudio.ctx.state === "running" && mkvAudio.active && !mkvAudio.srcNode && !v.paused) {
            syncOrLoadMkv(v.currentTime);
          }
        };
      }
      if (mkvAudio.ctx.state === "suspended" && !v.paused) mkvAudio.ctx.resume().catch(() => {});
      if (mkvAudio.gain) mkvAudio.gain.gain.value = effectiveAudioGain();
    } catch (_) {}
  }

  ["pointerdown", "touchstart", "click", "keydown"].forEach((evt) => {
    document.addEventListener(evt, unlockAudioCtx, { passive: true, capture: true });
  });

  function ensureAudioCtx() {
    unlockAudioCtx();
    if (!mkvAudio.ctx) throw new Error("WebAudio unavailable");
    return mkvAudio.ctx;
  }

  function stopMkvSrcNode() {
    if (mkvAudio.waitTimer) { clearTimeout(mkvAudio.waitTimer); mkvAudio.waitTimer = null; }
    if (mkvAudio.nextNode) {
      try { mkvAudio.nextNode.onended = null; mkvAudio.nextNode.stop(); mkvAudio.nextNode.disconnect(); } catch (_) {}
      mkvAudio.nextNode = null;
    }
    if (mkvAudio.srcNode) {
      try { mkvAudio.srcNode.onended = null; mkvAudio.srcNode.stop(); mkvAudio.srcNode.disconnect(); } catch (_) {}
      mkvAudio.srcNode = null;
    }
  }

  function stopMkvAudio(restoreVideo) {
    mkvAudio.gen++;
    mkvSwitchSeq++;
    audioSwitchBusy = false;
    if (mkvAudio.loadCtrl) { try { mkvAudio.loadCtrl.abort(); } catch (_) {} mkvAudio.loadCtrl = null; }
    if (mkvAudio.prefetchCtrl) { try { mkvAudio.prefetchCtrl.abort(); } catch (_) {} mkvAudio.prefetchCtrl = null; }
    stopMkvSrcNode();
    mkvAudio.active = false;
    mkvAudio.trackNum = 0;
    mkvAudio.lang = "";
    mkvAudio.curSeg = null;
    mkvAudio.nextSeg = null;
    mkvAudio.loadingSec = null;
    mkvAudio.loadingAt = 0;
    mkvAudio.lastErrAt = 0;
    mkvAudio.fetchingKey = "";
    activeMkvTrackIdx = 0;
    if (restoreVideo) {
      v.muted = userMuted;
      v.volume = userVol;
    }
  }

  function resolveAudioFetchSpec(trackNum, hintLang, excludeUrl) {
    let rawUrl = cfg.directUrl || "";
    let useTrack = trackNum;
    const srcs = cfg.sources || [];
    const curSrc = srcs[activeSourceIdx] || {};
    const curTracks = (curSrc.audioTracks && curSrc.audioTracks.length) ? curSrc.audioTracks : (cfg.audioTracks || []);
    const matchedCur = curTracks.find((t) => t.trackNumber === trackNum);
    const wantLang = String(hintLang || (matchedCur && matchedCur.language) || mkvAudio.lang || "").trim().toLowerCase();
    if (wantLang && srcs.length > 1) {
      const _hostPen = (u) => (/r2\.dev/i.test(u) ? 10000 : (/556138dca|\/hub3\//i.test(u) ? 3000 : 0));
      let bestScore = _hostPen(rawUrl) + cleanResOption(curSrc, activeSourceIdx).rank;
      if (excludeUrl && rawUrl === excludeUrl) bestScore = 999999;
      srcs.forEach((s, i) => {
        if (!s || !s.file || s.kind !== "file") return;
        if (excludeUrl && s.file === excludeUrl) return;
        const rnk = _hostPen(s.file) + cleanResOption(s, i).rank;
        const trs = s.audioTracks || [];
        const m = trs.find((t) => t.webSwitchable && String(t.language || "").trim().toLowerCase() === wantLang);
        if (m && rnk < bestScore) {
          bestScore = rnk;
          rawUrl = s.file;
          useTrack = m.trackNumber;
        }
      });
    }
    return { rawUrl, useTrack, cKey: audioCacheKey(rawUrl, useTrack) };
  }

  async function fetchMkvSeg(trackNum, startSec, gen, isPrefetch, customDur, excludeUrl) {
    const spec = resolveAudioFetchSpec(trackNum, "", excludeUrl);
    const rawUrl = spec.rawUrl;
    const useTrack = spec.useTrack;
    const cKey = spec.cKey;
    if (!rawUrl || !useTrack) throw new Error("Direct media source unavailable");
    const durParam = customDur || (isPrefetch ? 16 : 6);
    const segUrl = `/api/audio-seg?u=${encodeURIComponent(rawUrl)}&track=${useTrack}&start=${Math.max(0, startSec).toFixed(2)}&dur=${durParam}`;
    const ctrl = new AbortController();
    const tid = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 25000);
    if (isPrefetch) mkvAudio.prefetchCtrl = ctrl;
    else mkvAudio.loadCtrl = ctrl;
    try {
      const res = await fetch(segUrl, { signal: ctrl.signal });
      if (!res.ok) {
        if (!excludeUrl && (res.status === 429 || res.status >= 500) && (cfg.sources || []).length > 1) {
          const altSpec = resolveAudioFetchSpec(trackNum, "", rawUrl);
          if (altSpec.rawUrl && altSpec.rawUrl !== rawUrl) {
            return await fetchMkvSeg(trackNum, startSec, gen, isPrefetch, customDur, rawUrl);
          }
        }
        let msg = "HTTP " + res.status;
        try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (_) {}
        throw new Error(msg);
      }
      const segStart = parseFloat(res.headers.get("X-Seg-Start") || String(startSec));
      const segEnd = parseFloat(res.headers.get("X-Seg-End") || String(startSec + durParam));
      const arr = await res.arrayBuffer();
      const ctx = ensureAudioCtx();
      const buf = await ctx.decodeAudioData(arr);
      if (mkvAudio.gen !== gen && !isPrefetch) throw new Error("stale");
      const outSeg = { cKey, segStart, segEnd: Math.max(segEnd, segStart + buf.duration), buf };
      cacheMkvSeg(cKey, outSeg);
      return outSeg;
    } finally {
      clearTimeout(tid);
    }
  }

  function scheduleNextSeamless() {
    if (!mkvAudio.active || !mkvAudio.srcNode || !mkvAudio.curSeg || !mkvAudio.nextSeg || mkvAudio.nextNode) return;
    if (v.paused) return;
    const ctx = ensureAudioCtx();
    const seg = mkvAudio.curSeg;
    const nxt = mkvAudio.nextSeg;
    const rate = v.playbackRate || 1;
    const curRemaining = (mkvAudio.startedCtxTime || ctx.currentTime) + ((seg.segEnd - (mkvAudio.startedMediaTime || seg.segStart)) / rate) - ctx.currentTime;
    if (curRemaining < 0.03 || curRemaining > 28) return;
    const joinCtxTime = ctx.currentTime + curRemaining;
    const nxtOffset = Math.max(0, seg.segEnd - nxt.segStart);
    if (nxtOffset >= nxt.buf.duration - 0.15) return;
    try {
      const gen = mkvAudio.gen;
      const ns = ctx.createBufferSource();
      ns.buffer = nxt.buf;
      ns.playbackRate.value = rate;
      ns.connect(mkvAudio.gain);
      ns.onended = () => {
        if (!mkvAudio.active || mkvAudio.gen !== gen) return;
        if (mkvAudio.srcNode === ns) {
          mkvAudio.srcNode = null;
          const nowT = v.currentTime || 0;
          const cKey = resolveAudioFetchSpec(mkvAudio.trackNum, mkvAudio.lang).cKey;
          const fnd = findCachedMkvSeg(cKey, nowT);
          if (fnd) playSegSegment(fnd);
          else if (!v.paused) loadAndPlayMkvAt(nowT, false, 12);
        }
      };
      ns.start(joinCtxTime, nxtOffset);
      mkvAudio.nextNode = ns;
      mkvAudio.nextJoinCtx = joinCtxTime;
      mkvAudio.nextJoinMedia = nxt.segStart + nxtOffset;
    } catch (_) {}
  }

  function ensureAheadBuffer(fromSec) {
    if (!mkvAudio.active || !mkvAudio.trackNum) return;
    const spec = resolveAudioFetchSpec(mkvAudio.trackNum, mkvAudio.lang);
    let cursor = Math.max(0, fromSec || 0);
    let covered = 0;
    for (let step = 0; step < 3; step++) {
      const hit = findCachedMkvSeg(spec.cKey, cursor + 0.35);
      if (hit) {
        covered += Math.max(0, hit.segEnd - cursor);
        cursor = Math.max(cursor + 0.5, hit.segEnd - 0.18);
        if (covered >= 24) return;
      } else {
        const key = spec.cKey + ":" + cursor.toFixed(1);
        if (mkvAudio.aheadKey === key || mkvAudio.fetchingKey === key) return;
        mkvAudio.aheadKey = key;
        const gen = mkvAudio.gen;
        const tr = mkvAudio.trackNum;
        fetchMkvSeg(tr, cursor, gen, true, 12).then((seg) => {
          if (!mkvAudio.active || mkvAudio.gen !== gen || !seg) return;
          if (!mkvAudio.nextSeg && mkvAudio.curSeg && seg.segStart <= mkvAudio.curSeg.segEnd + 0.5 && seg.segEnd > mkvAudio.curSeg.segEnd) {
            mkvAudio.nextSeg = seg;
            scheduleNextSeamless();
          }
          setTimeout(() => ensureAheadBuffer(v.currentTime || cursor), 80);
        }).catch(() => {}).finally(() => {
          if (mkvAudio.aheadKey === key) mkvAudio.aheadKey = "";
        });
        return;
      }
    }
  }

  function prefetchNextMkvSeg() {
    if (!mkvAudio.active || !mkvAudio.curSeg) return;
    if (mkvAudio.nextSeg) {
      scheduleNextSeamless();
      ensureAheadBuffer(mkvAudio.nextSeg.segEnd - 0.15);
      return;
    }
    const tNext = Math.max(0, mkvAudio.curSeg.segEnd - 0.18);
    const spec = resolveAudioFetchSpec(mkvAudio.trackNum, mkvAudio.lang);
    const cached = findCachedMkvSeg(spec.cKey, tNext + 0.45);
    if (cached && cached !== mkvAudio.curSeg) {
      mkvAudio.nextSeg = cached;
      scheduleNextSeamless();
      ensureAheadBuffer(cached.segEnd - 0.18);
      return;
    }
    const key = spec.cKey + ":" + tNext.toFixed(1);
    if (mkvAudio.fetchingKey === key) return;
    mkvAudio.fetchingKey = key;
    const gen = mkvAudio.gen;
    const tr = mkvAudio.trackNum;
    fetchMkvSeg(tr, tNext, gen, true, 12).then((seg) => {
      if (mkvAudio.active && mkvAudio.gen === gen && seg) {
        mkvAudio.nextSeg = seg;
        scheduleNextSeamless();
        ensureAheadBuffer(seg.segEnd - 0.18);
      }
    }).catch(() => {}).finally(() => {
      if (mkvAudio.fetchingKey === key) mkvAudio.fetchingKey = "";
    });
  }

  function playSegSegment(seg, allowReady2) {
    if (!mkvAudio.active || !seg || !seg.buf) return;
    const gen = mkvAudio.gen;
    mkvAudio.curSeg = seg;
    const minReady = allowReady2 ? 2 : 3;
    if (v.paused || v.seeking || v.readyState < minReady) {
      mkvAudio.pendingSeg = seg;
      return;
    }
    mkvAudio.pendingSeg = null;
    stopMkvSrcNode();
    const ctx = ensureAudioCtx();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const curMedia = v.currentTime || 0;
    const offset = Math.max(0, curMedia - seg.segStart);
    const leadDelay = Math.max(0, seg.segStart - curMedia);
    if (offset >= seg.buf.duration - 0.25 || leadDelay > 2.5) {
      loadAndPlayMkvAt(curMedia, false, 8);
      return;
    }
    const targetGain = effectiveAudioGain();
    if (mkvAudio.gain) {
      try {
        mkvAudio.gain.gain.cancelScheduledValues(ctx.currentTime);
        mkvAudio.gain.gain.setValueAtTime(Math.max(0.0001, targetGain * 0.25), ctx.currentTime + leadDelay);
        mkvAudio.gain.gain.linearRampToValueAtTime(targetGain, ctx.currentTime + leadDelay + 0.015);
      } catch (_) { mkvAudio.gain.gain.value = targetGain; }
    }
    const src = ctx.createBufferSource();
    src.buffer = seg.buf;
    src.playbackRate.value = v.playbackRate || 1;
    src.connect(mkvAudio.gain);
    src.onended = () => {
      if (!mkvAudio.active || mkvAudio.gen !== gen || v.paused) return;
      if (mkvAudio.nextNode && mkvAudio.nextSeg) {
        mkvAudio.srcNode = mkvAudio.nextNode;
        mkvAudio.nextNode = null;
        mkvAudio.curSeg = mkvAudio.nextSeg;
        mkvAudio.nextSeg = null;
        mkvAudio.startedCtxTime = mkvAudio.nextJoinCtx || ctx.currentTime;
        mkvAudio.startedMediaTime = mkvAudio.nextJoinMedia || mkvAudio.curSeg.segStart;
        prefetchNextMkvSeg();
        return;
      }
      const nowT = v.currentTime || 0;
      const cKey = resolveAudioFetchSpec(mkvAudio.trackNum, mkvAudio.lang).cKey;
      const nxt = findCachedMkvSeg(cKey, nowT);
      if (nxt) {
        if (nxt === mkvAudio.nextSeg) mkvAudio.nextSeg = null;
        playSegSegment(nxt);
      } else {
        loadAndPlayMkvAt(nowT, false, 12);
      }
    };
    mkvAudio.srcNode = src;
    mkvAudio.startedCtxTime = ctx.currentTime + leadDelay;
    mkvAudio.startedMediaTime = seg.segStart + offset;
    try { src.start(ctx.currentTime + leadDelay, offset); } catch (_) {}
    prefetchNextMkvSeg();
  }

  function syncOrLoadMkv(sec) {
    if (!mkvAudio.active) return;
    const cur = isFinite(sec) ? sec : (v.currentTime || 0);
    const cKey = resolveAudioFetchSpec(mkvAudio.trackNum, mkvAudio.lang).cKey;
    const hit = findCachedMkvSeg(cKey, cur);
    if (hit) {
      if (hit === mkvAudio.nextSeg) mkvAudio.nextSeg = null;
      mkvAudio.waitLock = false;
      mkvAudio.waitResume = false;
      shell.classList.remove("buffering");
      playSegSegment(hit);
    } else {
      loadAndPlayMkvAt(cur, false, 5);
    }
  }

  async function loadAndPlayMkvAt(sec, forceRestart, customDur) {
    if (!mkvAudio.active) return;
    const cur = Math.max(0, isFinite(sec) ? sec : (v.currentTime || 0));
    if (!forceRestart && mkvAudio.loadingSec !== null && Math.abs(mkvAudio.loadingSec - cur) <= 3.0 && (Date.now() - mkvAudio.loadingAt) < 16000) {
      return;
    }
    const gen = ++mkvAudio.gen;
    if (mkvAudio.loadCtrl) { try { mkvAudio.loadCtrl.abort(); } catch (_) {} }
    stopMkvSrcNode();
    mkvAudio.nextSeg = null;
    mkvAudio.pendingSeg = null;
    mkvAudio.loadingSec = cur;
    mkvAudio.loadingAt = Date.now();
    // Hold video frame during uncached MKV audio fetch so audio never drops silently behind video
    const shouldResume = !v.paused || mkvAudio.waitLock;
    if (shouldResume) {
      mkvAudio.waitLock = true;
      mkvAudio.waitResume = true;
      shell.classList.add("buffering");
      try { if (!v.paused) v.pause(); } catch (_) {}
    }
    const firstDur = customDur || 5;
    // Dual-Stage Parallel Launch: fetch fast [cur .. cur+5] starter AND prefetch [cur+4.8 .. cur+16.8] concurrently
    const spec = resolveAudioFetchSpec(mkvAudio.trackNum, mkvAudio.lang);
    const tAhead = Math.max(0, cur + firstDur - 0.2);
    if (!findCachedMkvSeg(spec.cKey, tAhead + 0.5)) {
      const aKey = spec.cKey + ":" + tAhead.toFixed(1);
      if (mkvAudio.aheadKey !== aKey) {
        mkvAudio.aheadKey = aKey;
        fetchMkvSeg(mkvAudio.trackNum, tAhead, gen, true, 12).then((aSeg) => {
          if (mkvAudio.active && mkvAudio.gen === gen && aSeg && !mkvAudio.nextSeg) {
            mkvAudio.nextSeg = aSeg;
            scheduleNextSeamless();
          }
        }).catch(() => {}).finally(() => {
          if (mkvAudio.aheadKey === aKey) mkvAudio.aheadKey = "";
        });
      }
    }
    try {
      const seg = await fetchMkvSeg(mkvAudio.trackNum, cur, gen, false, firstDur);
      if (mkvAudio.active && mkvAudio.gen === gen) {
        mkvAudio.curSeg = seg;
        mkvAudio.lastErrAt = 0;
        const wasLocked = mkvAudio.waitLock && mkvAudio.waitResume;
        mkvAudio.waitLock = false;
        mkvAudio.waitResume = false;
        lastProgressAt = Date.now();
        stallCount = 0;
        if (v.readyState >= 3 && !v.seeking) shell.classList.remove("buffering");
        if (wasLocked) {
          if (Math.abs((v.currentTime || 0) - cur) > 0.35 && cur >= seg.segStart - 0.5 && cur < seg.segEnd - 0.25) {
            try { v.currentTime = cur; } catch (_) {}
          }
          mkvAudio.pendingSeg = seg;
          await v.play().catch(() => {});
          if (mkvAudio.pendingSeg === seg && !v.paused && !v.seeking && v.readyState >= 3 && !mkvAudio.srcNode) {
            mkvAudio.pendingSeg = null;
            playSegSegment(seg);
          }
          return;
        }
        const latestT = v.currentTime || cur;
        if (latestT >= seg.segStart - 1.5 && latestT < seg.segEnd - 0.25) {
          playSegSegment(seg);
        } else {
          mkvAudio.loadingSec = null;
          loadAndPlayMkvAt(Math.max(0, latestT), true, 5);
          return;
        }
      }
    } catch (ex) {
      if (ex && ex.name !== "AbortError" && ex.message !== "stale") {
        mkvAudio.lastErrAt = Date.now();
        if (mkvAudio.gen === gen && mkvAudio.waitLock) {
          const doRes = mkvAudio.waitResume;
          mkvAudio.waitLock = false;
          mkvAudio.waitResume = false;
          shell.classList.remove("buffering");
          if (doRes && v.paused) v.play().catch(() => {});
        }
      }
    } finally {
      if (mkvAudio.gen === gen) {
        mkvAudio.loadingSec = null;
        mkvAudio.loadingAt = 0;
      }
    }
  }

  function prewarmMkvAudio() {
    const rawUrl = cfg.directUrl || "";
    const curSrc = (cfg.sources && cfg.sources[activeSourceIdx]) || {};
    const tracks = (curSrc.audioTracks && curSrc.audioTracks.length) ? curSrc.audioTracks : (cfg.audioTracks || []);
    if (!rawUrl || !tracks.length || pendingSeek > 2) return;
    const wantLang = String(getSavedPref("lang", "")).toLowerCase();
    let targetTr = (wantLang && wantLang !== "all")
      ? tracks.find((t) => String(t.language || "").toLowerCase() === wantLang && t.webSwitchable)
      : null;
    if (!targetTr && tracks[0] && tracks[0].webSwitchable && !_isBrowserNativeCodec(tracks[0])) {
      targetTr = tracks[0];
    }
    if (!targetTr) return;
    const spec = resolveAudioFetchSpec(targetTr.trackNumber, targetTr.language || "");
    if (!findCachedMkvSeg(spec.cKey, 0)) {
      fetchMkvSeg(targetTr.trackNumber, 0, mkvAudio.gen, true, 12).catch(() => {});
    }
    if (!findCachedMkvSeg(spec.cKey, 12.5)) {
      fetchMkvSeg(targetTr.trackNumber, 11.8, mkvAudio.gen, true, 12).catch(() => {});
    }
  }

  setInterval(() => {
    if (!mkvAudio.active) {
      if (v.muted !== userMuted && !v.paused) v.muted = userMuted;
      return;
    }
    if (v.paused || v.readyState < 2 || audioSwitchBusy) return;
    try {
      const ctx = ensureAudioCtx();
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      const cur = v.currentTime || 0;
      if (!mkvAudio.srcNode) {
        if (mkvAudio.pendingSeg) {
          const pSeg = mkvAudio.pendingSeg;
          mkvAudio.pendingSeg = null;
          playSegSegment(pSeg);
          return;
        }
        if (mkvAudio.loadingSec === null && (!mkvAudio.lastErrAt || Date.now() - mkvAudio.lastErrAt > 900)) {
          syncOrLoadMkv(cur);
        }
        return;
      }
      if (mkvAudio.curSeg && !mkvAudio.nextSeg && (mkvAudio.curSeg.segEnd - cur) < 16.0) {
        prefetchNextMkvSeg();
      } else if (mkvAudio.nextSeg && !mkvAudio.nextNode) {
        scheduleNextSeamless();
      }
      ensureAheadBuffer(cur);
      const rate = v.playbackRate || 1;
      const dtCtx = ctx.currentTime - (mkvAudio.startedCtxTime || ctx.currentTime);
      if (dtCtx >= 0) {
        const expected = (mkvAudio.startedMediaTime || 0) + dtCtx * rate;
        const drift = cur - expected;
        if (Math.abs(drift) > 2.35 && mkvAudio.loadingSec === null) {
          syncOrLoadMkv(cur);
        } else if (Math.abs(drift) > 0.14) {
          // Wide smooth elastic pull without audible cutting
          const adj = Math.max(rate * 0.94, Math.min(rate * 1.06, rate + drift * 0.085));
          try { mkvAudio.srcNode.playbackRate.value = adj; } catch (_) {}
        } else {
          try { mkvAudio.srcNode.playbackRate.value = rate; } catch (_) {}
        }
      }
    } catch (_) {}
  }, 500);

  let pendingAutoLang = "";
  function _isBrowserNativeCodec(tr) {
    const c = String((tr && (tr.codecId || tr.codec)) || "").toUpperCase();
    return !c || c.includes("AAC") || c.includes("MPEG") || c.includes("MP3") || c.includes("OPUS") || c.includes("VORBIS") || c.includes("FLAC");
  }

  v.addEventListener("pause", () => {
    stopMkvSrcNode();
  });
  v.addEventListener("waiting", () => {
    if (!mkvAudio.active || mkvAudio.waitTimer || mkvAudio.waitLock) return;
    mkvAudio.waitTimer = setTimeout(() => {
      mkvAudio.waitTimer = null;
      if (mkvAudio.active && !mkvAudio.waitLock && v.readyState < 3) {
        // Re-anchor cleanly instead of accumulating clock drift during genuine stall
        stopMkvSrcNode();
      }
    }, 750);
  });
  v.addEventListener("seeking", () => {
    unlockAudioCtx();
    lastProgressAt = Date.now();
    stallCount = 0;
    if (mkvAudio.active) {
      clearTimeout(mkvAudio.seekTimer);
      mkvAudio.gen++;
      if (mkvAudio.loadCtrl) { try { mkvAudio.loadCtrl.abort(); } catch (_) {} mkvAudio.loadCtrl = null; }
      mkvAudio.loadingSec = null;
      mkvAudio.pendingSeg = null;
      stopMkvSrcNode();
    }
  });
  const handleMediaReady = () => {
    if (mkvAudio.waitTimer) { clearTimeout(mkvAudio.waitTimer); mkvAudio.waitTimer = null; }
    clearTimeout(stallTimer);
    if (!mkvAudio.waitLock) shell.classList.remove("buffering");
    unlockAudioCtx();
    if (mkvAudio.active && !v.paused && !v.seeking && !mkvAudio.srcNode) {
      if (mkvAudio.pendingSeg) {
        const ps = mkvAudio.pendingSeg;
        mkvAudio.pendingSeg = null;
        playSegSegment(ps);
      } else {
        syncOrLoadMkv(v.currentTime);
      }
    }
  };
  v.addEventListener("canplay", handleMediaReady);
  v.addEventListener("playing", () => {
    handleMediaReady();
    if (!mkvAudio.active && v.muted !== userMuted) v.muted = userMuted;
    if (!mkvAudio.active && activeMkvTrackIdx === 0) {
      const curSrc = (cfg.sources && cfg.sources[activeSourceIdx]) || {};
      const tracks = (curSrc.audioTracks && curSrc.audioTracks.length) ? curSrc.audioTracks : (cfg.audioTracks || []);
      const tr0 = tracks[0];
      if (pendingAutoLang) {
        const want = pendingAutoLang.toLowerCase();
        pendingAutoLang = "";
        const mIdx = tracks.findIndex((t) => String(t.language || "").toLowerCase() === want);
        if (mIdx >= 0 && tracks[mIdx].webSwitchable) {
          switchMkvTrack(tracks[mIdx], mIdx, !_isBrowserNativeCodec(tracks[mIdx]));
          return;
        }
      }
      if (tr0 && tr0.webSwitchable && !_isBrowserNativeCodec(tr0)) {
        const mseOk = !!(window.MediaSource && MediaSource.isTypeSupported('audio/mp4; codecs="ec-3"'));
        const spec0 = resolveAudioFetchSpec(tr0.trackNumber, tr0.language || "");
        const cached0 = findCachedMkvSeg(spec0.cKey, v.currentTime || 0);
        if (!mseOk && cached0) {
          switchMkvTrack(tr0, 0, true);
        } else {
          setTimeout(() => {
            if (!v.paused && !mkvAudio.active && activeMkvTrackIdx === 0 &&
                (!mseOk || (typeof v.webkitAudioDecodedByteCount === "number" && v.webkitAudioDecodedByteCount === 0))) {
              switchMkvTrack(tr0, 0, true);
            }
          }, 260);
        }
      }
    }
  });
  v.addEventListener("play", () => { unlockAudioCtx(); if (mkvAudio.active && !mkvAudio.srcNode) handleMediaReady(); });
  v.addEventListener("seeked", () => {
    unlockAudioCtx();
    if (!mkvAudio.active) {
      if (v.muted !== userMuted) v.muted = userMuted;
      return;
    }
    const target = v.currentTime || 0;
    const cKey = resolveAudioFetchSpec(mkvAudio.trackNum, mkvAudio.lang).cKey;
    const hit = findCachedMkvSeg(cKey, target);
    clearTimeout(mkvAudio.seekTimer);
    if (hit) {
      mkvAudio.waitLock = false;
      mkvAudio.waitResume = false;
      shell.classList.remove("buffering");
      playSegSegment(hit);
    } else {
      mkvAudio.seekTimer = setTimeout(() => {
        if (mkvAudio.active) syncOrLoadMkv(v.currentTime || target);
      }, 50);
    }
  });
  v.addEventListener("ratechange", () => {
    if (mkvAudio.srcNode) {
      try { mkvAudio.srcNode.playbackRate.value = v.playbackRate || 1; } catch (_) {}
    }
  });

  async function switchMkvTrack(tr, idx, forceEngine) {
    unlockAudioCtx();
    const mySwitch = ++mkvSwitchSeq;
    const lang = tr.language || ("Track " + (idx + 1));
    if (idx === 0 && !forceEngine && _isBrowserNativeCodec(tr)) {
      stopMkvAudio(true);
      setSavedPref("lang", lang);
      renderMenu();
      if (window.VMStore) window.VMStore.toast("♪ Audio: " + lang);
      setTimeout(() => setMenuOpen(false), 260);
      return;
    }
    if (!tr.webSwitchable) {
      if (window.VMNative && typeof window.VMNative.openNativePlayer === "function") {
        setMenuOpen(false);
        launchNativeMultiAudio(lang);
        return;
      }
      if (window.VMStore) window.VMStore.toast(`${lang} (${tr.codec || "Codec"}) is not browser-decodable on this device`);
      return;
    }
    audioSwitchBusy = true;
    const prevActive = mkvAudio.active;
    const prevTrack = mkvAudio.trackNum;
    const prevIdx = activeMkvTrackIdx;
    try {
      ensureAudioCtx();
      const gen = ++mkvAudio.gen;
      if (mkvAudio.loadCtrl) { try { mkvAudio.loadCtrl.abort(); } catch (_) {} }
      if (mkvAudio.prefetchCtrl) { try { mkvAudio.prefetchCtrl.abort(); } catch (_) {} }
      const curT = v.currentTime || 0;
      const spec = resolveAudioFetchSpec(tr.trackNumber, lang);
      const hit = findCachedMkvSeg(spec.cKey, curT);
      const seg = hit || await fetchMkvSeg(tr.trackNumber, curT, gen, false, 5);
      if (mySwitch !== mkvSwitchSeq || mkvAudio.gen !== gen) return;
      stopMkvSrcNode();
      mkvAudio.active = true;
      mkvAudio.trackNum = tr.trackNumber;
      mkvAudio.lang = lang;
      mkvAudio.nextSeg = null;
      mkvAudio.loadingSec = null;
      mkvAudio.lastErrAt = 0;
      mkvAudio.waitLock = false;
      mkvAudio.waitResume = false;
      activeMkvTrackIdx = idx;
      v.muted = true;
      if (mkvAudio.gain) mkvAudio.gain.gain.value = effectiveAudioGain();
      const nowT = v.currentTime || curT;
      if (nowT >= seg.segStart - 1.5 && nowT < seg.segEnd - 0.25) {
        playSegSegment(seg);
      } else {
        loadAndPlayMkvAt(nowT, true, 5);
      }
      setSavedPref("lang", lang);
      renderMenu();
      if (window.VMStore) window.VMStore.toast("♪ Audio switched to " + lang);
      setTimeout(() => setMenuOpen(false), 220);
    } catch (err) {
      if (mySwitch !== mkvSwitchSeq) return;
      if (!prevActive) stopMkvAudio(true);
      else { mkvAudio.trackNum = prevTrack; activeMkvTrackIdx = prevIdx; }
      renderMenu();
      if (window.VMStore && err && err.name !== "AbortError" && err.message !== "stale") {
        window.VMStore.toast("Could not switch to " + lang + ": " + err.message);
      }
    } finally {
      if (mySwitch === mkvSwitchSeq) audioSwitchBusy = false;
    }
  }

  function launchNativeMultiAudio(preferLang) {
    if (!window.VMNative || typeof window.VMNative.openNativePlayer !== "function") return false;
    const raw = cfg.directUrl || cfg.src || "";
    if (!raw) {
      if (window.VMStore) window.VMStore.toast("Loading stream URL first…");
      return false;
    }
    const playUrl = /^https?:\/\//i.test(raw) ? raw : new URL(raw, location.origin).href;
    const startSec = Math.max(0, Math.floor(v.currentTime || 0));
    const langPref = typeof preferLang === "string" ? preferLang : (getSavedPref("lang", "") || "");
    try { v.pause(); } catch (_) {}
    if (typeof window.VMNative.openNativePlayerWithLang === "function") {
      window.VMNative.openNativePlayerWithLang(playUrl, cfg.title || "VIVEK MOVIES", cfg.ep ? ("Episode " + cfg.ep) : "", startSec, langPref);
    } else {
      window.VMNative.openNativePlayer(playUrl, cfg.title || "VIVEK MOVIES", cfg.ep ? ("Episode " + cfg.ep) : "", startSec);
    }
    return true;
  }

  if (nativeBtn && window.VMNative && typeof window.VMNative.openNativePlayer === "function") {
    nativeBtn.style.display = "";
    nativeBtn.onclick = () => launchNativeMultiAudio("");
  }

  function switchDirectSource(idx, keepPos, wantLang) {
    const srcs = cfg.sources || [];
    if (!srcs[idx]) return;
    triedProxyRescue = false;
    const keepLang = wantLang || mkvAudio.lang || getSavedPref("lang", "") || "";
    stopMkvAudio(true);
    resetMkvSubs();
    pendingAutoLang = keepLang;
    const wasPlaying = !v.paused;
    const curPos = keepPos && isFinite(v.currentTime) ? v.currentTime : 0;
    activeSourceIdx = idx;
    cfg.src = srcs[idx].playlist;
    cfg.directUrl = srcs[idx].file || srcs[idx].directUrl || cfg.directUrl || "";
    cfg.audioTracks = srcs[idx].audioTracks || [];
    cfg.subtitleTracks = srcs[idx].subtitleTracks || [];
    cfg.kind = srcs[idx].kind || "file";
    pendingSeek = curPos;
    startStream(wasPlaying);
  }

  function parseSourceGb(s) {
    const txt = String((s && (s.label || s.file)) || "");
    const mGb = txt.match(/(\d+(?:\.\d+)?)\s*GB/i);
    if (mGb) return parseFloat(mGb[1]) || 0;
    const mMb = txt.match(/(\d+(?:\.\d+)?)\s*MB/i);
    if (mMb) return (parseFloat(mMb[1]) || 0) / 1024;
    return 0;
  }

  function cleanResOption(s, idx) {
    const raw = String((s && (s.quality || s.label)) || "");
    if (/2160p|\b4k\b/i.test(raw)) return { label: "2160p", rank: 2160, idx };
    if (/1440p/i.test(raw)) return { label: "1440p", rank: 1440, idx };
    if (/1080p/i.test(raw)) return { label: "1080p", rank: 1080, idx };
    if (/720p/i.test(raw)) return { label: "720p", rank: 720, idx };
    if (/480p/i.test(raw)) return { label: "480p", rank: 480, idx };
    if (/360p/i.test(raw)) return { label: "360p", rank: 360, idx };
    return { label: "HD", rank: 540, idx };
  }

  function pickAutoSourceIdx(srcs) {
    if (!Array.isArray(srcs) || srcs.length <= 1) return 0;
    const wantLang = String(getSavedPref("lang", "") || "").toLowerCase();
    const canHevc = supportsHevc();
    let bestIdx = 0;
    let bestScore = Infinity;
    srcs.forEach((s, i) => {
      if (!s) return;
      const opt = cleanResOption(s, i);
      const gb = parseSourceGb(s);
      const isHevc = /hevc|h\.?265|10.?bit/i.test(String(s.codec || "") + " " + String(s.label || ""));
      let score = 0;
      if (isHevc && !canHevc) score += 100000;
      if (s.kind !== "file") score += 0;
      else if (opt.rank >= 2160 || gb > 7.5) score += 120;
      else if (opt.rank === 1440 || (opt.rank === 1080 && gb > 4.5)) score += 80;
      else if (opt.rank === 1080) score += 10;
      else if (opt.rank === 720) score += 20;
      else if (opt.rank === 480) score += 35;
      else if (opt.rank === 360) score += 50;
      else score += 25;
      const u = String(s.file || s.m3u8 || "");
      if (/r2\.dev/i.test(u)) score += 15;
      else if (/556138dca|\/hub3\//i.test(u)) score += 6;
      if (isHevc) score += 3;
      const trs = s.audioTracks || [];
      if (wantLang && wantLang !== "all" && trs.some((t) => t.webSwitchable && String(t.language || "").toLowerCase() === wantLang)) score -= 8;
      if (trs.length && _isBrowserNativeCodec(trs[0])) score -= 2;
      score += gb * 0.5 + i * 0.01;
      if (score < bestScore) { bestScore = score; bestIdx = i; }
    });
    return bestIdx;
  }

  function renderMenu() {
    if (!menuBody) return;
    if (menu) menu.classList.toggle("wide", activeTab === "audio");
    document.querySelectorAll(".vm-pmenu-tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === activeTab));

    if (activeTab === "quality") {
      let html = `<div class="vm-pmenu-lbl" style="margin-top:0">Video quality</div>`;
      const srcs = cfg.sources || [];
      if (hls && hls.levels && hls.levels.length > 1) {
        const cur = hls.currentLevel;
        const autoLvl = hls.loadLevel >= 0 && hls.levels[hls.loadLevel] ? ` (${cleanResOption({ quality: qLabel(hls.levels[hls.loadLevel]) }, 0).label})` : "";
        html += `<button class="vm-pmenu-opt ${hls.autoLevelEnabled ? "active" : ""}" data-lvl="-1"><span>Auto${hls.autoLevelEnabled ? autoLvl : ""}</span><span>${hls.autoLevelEnabled ? "✓" : ""}</span></button>`;
        hls.levels.forEach((lvl, i) => {
          const active = !hls.autoLevelEnabled && cur === i;
          const resLbl = cleanResOption({ quality: (lvl.height || 0) + "p" }, i).label;
          html += `<button class="vm-pmenu-opt ${active ? "active" : ""}" data-lvl="${i}"><span>${resLbl}</span><span>${active ? "✓" : ""}</span></button>`;
        });
      } else if (srcs.length > 1) {
        const byRank = new Map();
        srcs.forEach((s, i) => {
          const opt = cleanResOption(s, i);
          if (!byRank.has(opt.rank) || i === activeSourceIdx) byRank.set(opt.rank, opt);
        });
        const sortedOpts = Array.from(byRank.values()).sort((a, b) => b.rank - a.rank);
        const autoPref = getSavedPref("quality", "auto") === "auto";
        const autoIdx = pickAutoSourceIdx(srcs);
        const curOpt = cleanResOption(srcs[activeSourceIdx], activeSourceIdx);
        html += `<button class="vm-pmenu-opt ${autoPref ? "active" : ""}" data-src-idx="${autoIdx}" data-auto-q="1"><span>Auto (${curOpt.label})</span><span>${autoPref ? "✓" : ""}</span></button>`;
        sortedOpts.forEach((opt) => {
          const act = !autoPref && opt.idx === activeSourceIdx;
          html += `<button class="vm-pmenu-opt ${act ? "active" : ""}" data-src-idx="${opt.idx}">
            <span>${opt.label}</span><span>${act ? "✓" : ""}</span></button>`;
        });
      } else {
        const rawSingle = (hls && hls.levels && hls.levels[0]) ? ((hls.levels[0].height || 0) + "p")
          : (v.videoHeight ? v.videoHeight + "p" : (srcs[0]?.quality || "Auto"));
        const single = cleanResOption({ quality: rawSingle }, 0).label;
        html += `<button class="vm-pmenu-opt active" type="button"><span>Auto (${single})</span><span>✓</span></button>`;
      }
      menuBody.innerHTML = html;
      menuBody.querySelectorAll("[data-lvl]").forEach((b) => {
        b.onclick = () => {
          const lvlIdx = parseInt(b.dataset.lvl, 10);
          hls.currentLevel = lvlIdx;
          setSavedPref("quality", lvlIdx < 0 ? "auto" : qLabel(hls.levels[lvlIdx]));
          renderMenu();
          if (window.VMStore) window.VMStore.toast("Quality: " + b.firstElementChild.textContent);
          setTimeout(() => setMenuOpen(false), 260);
        };
      });
      menuBody.querySelectorAll("[data-src-idx]").forEach((b) => {
        b.onclick = () => {
          const idx = parseInt(b.dataset.srcIdx, 10);
          setSavedPref("quality", b.dataset.autoQ ? "auto" : cleanResOption(srcs[idx], idx).label);
          if (idx !== activeSourceIdx) switchDirectSource(idx, true);
          renderMenu();
          if (window.VMStore) window.VMStore.toast("Quality: " + b.firstElementChild.textContent);
          setTimeout(() => setMenuOpen(false), 240);
        };
      });
    } else if (activeTab === "audio") {
      const hTracks = (hls && hls.audioTracks && hls.audioTracks.length) ? hls.audioTracks : null;
      const nTracks = (!hTracks && v.audioTracks && v.audioTracks.length) ? Array.from(v.audioTracks) : null;
      const curSrc = (cfg.sources && cfg.sources[activeSourceIdx]) || {};
      const mSubs = (curSrc.subtitleTracks && curSrc.subtitleTracks.length) ? curSrc.subtitleTracks : (cfg.subtitleTracks || []);
      const hSubs = (hls && hls.subtitleTracks) ? hls.subtitleTracks : [];

      let subColHtml = `<div class="vm-col-hd">Subtitles</div>
        <button class="vm-pmenu-opt ${!subEnabled ? "active" : ""}" data-qsub="-1"><span>Off</span><span>${!subEnabled ? "✓" : ""}</span></button>`;
      mSubs.forEach((t, i) => {
        const act = subEnabled && mkvSub.trackNum === t.trackNumber;
        const lbl = (t.language || "Subtitle " + (i + 1)) + (t.name && t.name.toLowerCase() !== (t.language || "").toLowerCase() ? " · " + t.name : "");
        subColHtml += `<button class="vm-pmenu-opt ${act ? "active" : ""}" data-qsub="${i}"><span>${lbl}</span><span>${act ? "✓" : ""}</span></button>`;
      });
      hSubs.forEach((t, i) => {
        const act = subEnabled && hls.subtitleTrack === i && !customCues.length && !mkvSub.trackNum;
        subColHtml += `<button class="vm-pmenu-opt ${act ? "active" : ""}" data-qhsub="${i}"><span>${t.name || t.lang || "Track " + (i + 1)}</span><span>${act ? "✓" : ""}</span></button>`;
      });
      subColHtml += `<button type="button" id="vmOpenSubSetsBtn" class="vm-sub-settings-link">Subtitles Settings →</button>`;

      let audColHtml = `<div class="vm-col-hd">Audio</div>`;
      if (hTracks) {
        const cur = hls.audioTrack;
        audColHtml += hTracks.map((t, i) => {
          const lbl = friendlyLang(t.lang, t.name);
          const meta = parseAudioMeta(t);
          const badges = [meta.codecLbl, meta.chLbl, !meta.supported ? "Unsupported" : ""].filter(Boolean).join(" · ");
          return `<button class="vm-pmenu-opt ${cur === i ? "active" : ""}" data-aud="${i}">
            <span>${lbl}${badges ? `<small class="vm-aud-meta">${badges}</small>` : ""}</span><span>${cur === i ? "✓" : ""}</span>
          </button>`;
        }).join("");
      } else if (nTracks && nTracks.length > 1) {
        audColHtml += nTracks.map((t, i) => {
          const lbl = friendlyLang(t.language, t.label);
          return `<button class="vm-pmenu-opt ${t.enabled ? "active" : ""}" data-naud="${i}">
            <span>${lbl}</span><span>${t.enabled ? "✓" : ""}</span>
          </button>`;
        }).join("");
      } else {
        const probed = (curSrc.audioTracks && curSrc.audioTracks.length) ? curSrc.audioTracks : (cfg.audioTracks || []);
        const hints = curSrc.audioHints || cfg.audioHints || {};
        const tracks = probed.length
          ? probed
          : (hints.languages && hints.languages.length ? hints.languages : ["Default Audio"]).map((l, i) => ({
              trackNumber: i + 1, language: l, codec: hints.codec || "", channelLayout: "", sampleRate: 0, webSwitchable: false,
            }));
        const srcs = cfg.sources || [];
        const findSourceForLang = (langName) => {
          const low = String(langName || "").toLowerCase();
          return srcs.findIndex((s, sIdx) => {
            if (sIdx === activeSourceIdx) return false;
            const tlist = s.audioTracks || [];
            if (tlist.some((t) => String(t.language || "").toLowerCase() === low && t.webSwitchable)) return true;
            const firstLang = (tlist[0]?.language) || (s.audioHints && s.audioHints.languages && s.audioHints.languages[0]) || "";
            return firstLang.toLowerCase() === low;
          });
        };
        const curLangSet = new Set(tracks.map((t) => String(t.language || "").toLowerCase()));
        const extraMirrorLangs = [];
        srcs.forEach((s, sIdx) => {
          if (sIdx === activeSourceIdx) return;
          (s.audioTracks || []).forEach((t) => {
            const l = String(t.language || ""), low = l.toLowerCase();
            if (l && t.webSwitchable && !curLangSet.has(low)) {
              curLangSet.add(low);
              extraMirrorLangs.push({ language: l, codec: t.codec || "", channelLayout: t.channelLayout || "", srcIdx: sIdx });
            }
          });
        });
        audColHtml += tracks.map((tr, idx) => {
          const lang = tr.language || "Audio";
          const metaParts = [tr.codec || "", tr.channelLayout || ""].filter(Boolean).join(" · ");
          const srcMatch = findSourceForLang(lang);
          const act = idx === activeMkvTrackIdx;
          return `<button class="vm-pmenu-opt ${act ? "active" : ""}" data-ctrack="${idx}" data-lang="${lang}" data-src="${srcMatch}">
            <span>${lang}${metaParts ? `<small class="vm-aud-meta">${metaParts}</small>` : ""}</span><span>${act ? "✓" : ""}</span>
          </button>`;
        }).join("");
        if (extraMirrorLangs.length) {
          audColHtml += extraMirrorLangs.map((ex) => {
            const metaParts = [ex.codec, ex.channelLayout].filter(Boolean).join(" · ");
            return `<button class="vm-pmenu-opt" data-xlang="${ex.language}" data-xsrc="${ex.srcIdx}">
              <span>${ex.language}${metaParts ? `<small class="vm-aud-meta">${metaParts}</small>` : ""}</span><span style="opacity:.7">⇄</span>
            </button>`;
          }).join("");
        }
      }

      const boostPresets = [
        [100, "Original (100%)"],
        [125, "Dialogue Boost: Medium (125%)"],
        [150, "Dialogue Boost: High (150%)"],
        [175, "Max Safe Limiter (175%)"],
      ];
      audColHtml += `<div class="vm-pmenu-lbl" style="margin-top:12px">Dialogue Clarity</div>` +
        boostPresets.map(([pct, lbl]) => `<button class="vm-pmenu-opt ${Math.abs(audBoostPct - pct) <= 5 ? "active" : ""}" data-boost="${pct}"><span>${lbl}</span><span>${Math.abs(audBoostPct - pct) <= 5 ? "✓" : ""}</span></button>`).join("");

      menuBody.innerHTML = `<div class="vm-subaud-cols"><div class="vm-subaud-col">${subColHtml}</div><div class="vm-subaud-col">${audColHtml}</div></div>`;

      menuBody.querySelectorAll("[data-boost]").forEach((b) => {
        b.onclick = () => {
          const pct = parseInt(b.dataset.boost, 10) || 125;
          setAudioBoostPct(pct);
          renderMenu();
          if (window.VMStore) window.VMStore.toast("🔊 Audio Clarity: " + pct + "%");
        };
      });
      const openSubBtn = document.getElementById("vmOpenSubSetsBtn");
      if (openSubBtn) openSubBtn.onclick = () => { activeTab = "sub"; renderMenu(); };
      menuBody.querySelectorAll("[data-qsub]").forEach((b) => {
        b.onclick = () => {
          const idx = parseInt(b.dataset.qsub, 10);
          resetMkvSubs();
          if (idx < 0) { toggleSubtitles(false); return; }
          const tr = mSubs[idx];
          if (!tr) return;
          subEnabled = true;
          try { localStorage.setItem("vm_sub_on", "1"); } catch (_) {}
          mkvSub.trackNum = tr.trackNumber;
          mkvSub.lang = tr.language || "Subtitle";
          if (hls) hls.subtitleTrack = -1;
          syncSubUi();
          loadMkvSubAt(v.currentTime || 0, tr.trackNumber);
          renderMenu();
          if (window.VMStore) window.VMStore.toast("CC Subtitles ON (" + mkvSub.lang + ")");
          setTimeout(() => setMenuOpen(false), 220);
        };
      });
      menuBody.querySelectorAll("[data-qhsub]").forEach((b) => {
        b.onclick = () => {
          const idx = parseInt(b.dataset.qhsub, 10);
          resetMkvSubs();
          subEnabled = true;
          try { localStorage.setItem("vm_sub_on", "1"); } catch (_) {}
          if (hls) hls.subtitleTrack = idx;
          syncSubUi();
          renderMenu();
          setTimeout(() => setMenuOpen(false), 220);
        };
      });
      if (hTracks) {
        menuBody.querySelectorAll("[data-aud]").forEach((b) => {
          b.onclick = () => {
            const idx = parseInt(b.dataset.aud, 10);
            const tr = hTracks[idx];
            const chosen = friendlyLang(tr.lang, tr.name);
            hls.audioTrack = idx;
            setSavedPref("lang", chosen);
            renderMenu();
            if (window.VMStore) window.VMStore.toast("♪ Audio: " + chosen);
            setTimeout(() => setMenuOpen(false), 240);
          };
        });
      } else if (nTracks && nTracks.length > 1) {
        menuBody.querySelectorAll("[data-naud]").forEach((b) => {
          b.onclick = () => {
            const idx = parseInt(b.dataset.naud, 10);
            const chosen = friendlyLang(nTracks[idx].language, nTracks[idx].label);
            for (let j = 0; j < v.audioTracks.length; j++) v.audioTracks[j].enabled = (j === idx);
            setSavedPref("lang", chosen);
            renderMenu();
            if (window.VMStore) window.VMStore.toast("♪ Audio: " + chosen);
            setTimeout(() => setMenuOpen(false), 240);
          };
        });
      } else {
        const curSrcTracks = (curSrc.audioTracks && curSrc.audioTracks.length) ? curSrc.audioTracks : (cfg.audioTracks || []);
        const curHints = curSrc.audioHints || cfg.audioHints || {};
        const fallbackTracks = curSrcTracks.length
          ? curSrcTracks
          : (curHints.languages && curHints.languages.length ? curHints.languages : ["Default Audio"]).map((l, i) => ({
              trackNumber: i + 1, language: l, codec: curHints.codec || "", webSwitchable: false,
            }));
        menuBody.querySelectorAll("[data-ctrack]").forEach((b) => {
          b.onclick = () => {
            const idx = parseInt(b.dataset.ctrack, 10);
            const tr = fallbackTracks[idx] || { language: b.dataset.lang, trackNumber: idx + 1 };
            const altSrc = parseInt(b.dataset.src, 10);
            if (idx > 0 && !tr.webSwitchable && altSrc >= 0) {
              setSavedPref("lang", tr.language || "");
              setMenuOpen(false);
              switchDirectSource(altSrc, true, tr.language || "");
              if (window.VMStore) window.VMStore.toast("♪ Switching source for " + (tr.language || ""));
              return;
            }
            switchMkvTrack(tr, idx, false);
          };
        });
        menuBody.querySelectorAll("[data-xsrc]").forEach((b) => {
          b.onclick = () => {
            const sIdx = parseInt(b.dataset.xsrc, 10);
            const wantLang = b.dataset.xlang || "";
            setSavedPref("lang", wantLang);
            setMenuOpen(false);
            switchDirectSource(sIdx, true, wantLang);
            if (window.VMStore) window.VMStore.toast("♪ Switching to " + wantLang + " audio…");
          };
        });
      }
    } else if (activeTab === "sub") {
      const hSubs = (hls && hls.subtitleTracks) ? hls.subtitleTracks : [];
      const curSrc = (cfg.sources && cfg.sources[activeSourceIdx]) || {};
      const mSubs = (curSrc.subtitleTracks && curSrc.subtitleTracks.length) ? curSrc.subtitleTracks : (cfg.subtitleTracks || []);
      let html = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
          <span class="vm-pmenu-lbl" style="margin:0">Subtitles</span>
          <button type="button" id="vmSubToggleBtn" class="btn ${subEnabled ? "watch" : "glass"} sm">${subEnabled ? "Subtitles: ON (Turn OFF)" : "Subtitles: OFF (Turn ON)"}</button>
        </div>
        <button class="vm-pmenu-opt ${!subEnabled ? "active" : ""}" data-sub="-1"><span>Off</span><span>${!subEnabled ? "✓" : ""}</span></button>`;
      mSubs.forEach((t, i) => {
        const act = subEnabled && mkvSub.trackNum === t.trackNumber;
        const lbl = (t.language || "Subtitle " + (i + 1)) + (t.name && t.name.toLowerCase() !== (t.language || "").toLowerCase() ? " · " + t.name : "");
        html += `<button class="vm-pmenu-opt ${act ? "active" : ""}" data-csub="${i}">
          <span class="vm-aud-left"><span class="vm-aud-dot"></span><span>${lbl}<small class="vm-aud-meta">${t.codec || "MKV"} embedded</small></span></span>
          <span class="vm-aud-badge">${act ? "Active" : "Select"}</span></button>`;
      });
      hSubs.forEach((t, i) => {
        const act = subEnabled && hls.subtitleTrack === i && !customCues.length && !mkvSub.trackNum;
        html += `<button class="vm-pmenu-opt ${act ? "active" : ""}" data-sub="${i}"><span>${t.name || t.lang || "Track " + (i + 1)}</span><span>${act ? "✓" : ""}</span></button>`;
      });
      html += `
        <label class="vm-pmenu-lbl">Load Local Subtitle (.srt / .vtt)</label>
        <input type="file" id="vmSubFile" accept=".srt,.vtt" style="font-size:11.5px;width:100%">
        <label class="vm-pmenu-lbl">Sync Offset: <b id="vmSubOffVal">${subOffset.toFixed(1)}s</b></label>
        <div style="display:flex;gap:6px">
          <button type="button" class="btn glass sm" id="vmSubMinus">-0.5s</button>
          <button type="button" class="btn glass sm" id="vmSubReset">0s</button>
          <button type="button" class="btn glass sm" id="vmSubPlus">+0.5s</button>
        </div>
        <label class="vm-pmenu-lbl">Subtitle Size (${subStyle.size}px)</label>
        <input type="range" min="14" max="30" value="${subStyle.size}" id="vmSubSize" style="width:100%">
        <label class="vm-pmenu-lbl">Color &amp; Background</label>
        <div style="display:flex;gap:6px">
          <button type="button" class="btn glass sm js-sc" data-c="#ffffff">White</button>
          <button type="button" class="btn glass sm js-sc" data-c="#fde047">Yellow</button>
          <button type="button" class="btn glass sm js-sc" data-c="#67e8f9">Cyan</button>
        </div>`;
      menuBody.innerHTML = html;
      const togBtn = document.getElementById("vmSubToggleBtn");
      if (togBtn) togBtn.onclick = () => toggleSubtitles();
      menuBody.querySelectorAll("[data-csub]").forEach((b) => {
        b.onclick = () => {
          const idx = parseInt(b.dataset.csub, 10);
          const tr = mSubs[idx];
          if (!tr) return;
          resetMkvSubs();
          subEnabled = true;
          try { localStorage.setItem("vm_sub_on", "1"); } catch (_) {}
          mkvSub.trackNum = tr.trackNumber;
          mkvSub.lang = tr.language || "Subtitle";
          if (hls) hls.subtitleTrack = -1;
          syncSubUi();
          loadMkvSubAt(v.currentTime || 0, tr.trackNumber);
          renderMenu();
          if (window.VMStore) window.VMStore.toast("CC Subtitles ON (" + mkvSub.lang + ")");
          setTimeout(() => setMenuOpen(false), 240);
        };
      });
      menuBody.querySelectorAll("[data-sub]").forEach((b) => {
        b.onclick = () => {
          const idx = parseInt(b.dataset.sub, 10);
          resetMkvSubs();
          if (idx < 0) {
            toggleSubtitles(false);
          } else {
            subEnabled = true;
            try { localStorage.setItem("vm_sub_on", "1"); } catch (_) {}
            if (hls) hls.subtitleTrack = idx;
            syncSubUi();
            renderMenu();
          }
        };
      });
      const fInp = document.getElementById("vmSubFile");
      if (fInp) fInp.onchange = (ev) => {
        const f = ev.target.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          resetMkvSubs();
          customCues = parseSrtVtt(String(r.result || ""));
          subEnabled = true;
          try { localStorage.setItem("vm_sub_on", "1"); } catch (_) {}
          if (hls) hls.subtitleTrack = -1;
          syncSubUi();
          renderCustomCue((v.currentTime || 0) + subOffset);
          renderMenu();
          if (window.VMStore) window.VMStore.toast(`Loaded ${customCues.length} subtitle cues`);
        };
        r.readAsText(f);
      };
      const ov = document.getElementById("vmSubOffVal");
      document.getElementById("vmSubMinus").onclick = () => { subOffset -= 0.5; ov.textContent = subOffset.toFixed(1) + "s"; };
      document.getElementById("vmSubReset").onclick = () => { subOffset = 0; ov.textContent = "0.0s"; };
      document.getElementById("vmSubPlus").onclick = () => { subOffset += 0.5; ov.textContent = subOffset.toFixed(1) + "s"; };
      document.getElementById("vmSubSize").oninput = (e) => { subStyle.size = parseInt(e.target.value, 10); applySubStyle(); };
      menuBody.querySelectorAll(".js-sc").forEach((b) => { b.onclick = () => { subStyle.color = b.dataset.c; applySubStyle(); }; });
    } else if (activeTab === "speed") {
      const rates = [0.5, 0.75, 1, 1.25, 1.5, 2];
      menuBody.innerHTML = rates.map((r) => `
        <button class="vm-pmenu-opt ${v.playbackRate === r ? "active" : ""}" data-rate="${r}">
          <span>${r === 1 ? "Normal (1x)" : r + "x"}</span><span>${v.playbackRate === r ? "✓" : ""}</span>
        </button>`).join("");
      menuBody.querySelectorAll("[data-rate]").forEach((b) => {
        b.onclick = () => { v.playbackRate = parseFloat(b.dataset.rate); renderMenu(); };
      });
    } else if (activeTab === "stats") {
      const curSrc = (cfg.sources && cfg.sources[activeSourceIdx]) || {};
      let bufAhead = 0;
      try {
        for (let i = 0; i < v.buffered.length; i++) {
          if (v.buffered.start(i) <= v.currentTime && v.buffered.end(i) >= v.currentTime) {
            bufAhead = Math.max(0, v.buffered.end(i) - v.currentTime);
            break;
          }
        }
      } catch (_) {}
      const resStr = v.videoWidth ? `${v.videoWidth} × ${v.videoHeight}` : (curSrc.quality || "Resolving…");
      menuBody.innerHTML = `
        <label class="vm-pmenu-lbl" style="margin-top:0">Video Brightness Boost: <b id="vmBrightVal" style="color:var(--gold)">${brightnessPct}%</b> <span style="opacity:.7">(0–200%)</span></label>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
          <input type="range" min="0" max="200" step="5" value="${brightnessPct}" id="vmBrightRange" style="flex:1;accent-color:var(--gold)">
          <button type="button" class="btn glass sm" id="vmBrightReset">100%</button>
        </div>
        <label class="vm-pmenu-lbl" style="margin-top:4px">Safe Audio Volume Boost: <b id="vmAudBoostVal" style="color:var(--gold)">${audBoostPct}%</b> <span style="opacity:.7">(+Dialogue EQ)</span></label>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
          <input type="range" min="100" max="180" step="5" value="${audBoostPct}" id="vmAudBoostRange" style="flex:1;accent-color:var(--acc)">
          <button type="button" class="btn glass sm" id="vmAudBoostReset">125%</button>
        </div>
        <div class="vm-stats-list" style="font-size:12px;display:grid;gap:6px;padding:6px 2px;border-top:1px solid var(--line)">
          <div style="display:flex;justify-content:space-between"><span style="color:var(--dim)">Engine</span><b>${hls ? "HLS.js Adaptive" : "HTML5 Range"}</b></div>
          <div style="display:flex;justify-content:space-between"><span style="color:var(--dim)">Resolution</span><b>${resStr}</b></div>
          <div style="display:flex;justify-content:space-between"><span style="color:var(--dim)">Video Codec</span><b>${curSrc.codec || (hls ? "H.264 / AAC" : "Auto")}</b></div>
          <div style="display:flex;justify-content:space-between"><span style="color:var(--dim)">Buffer Ahead</span><b>${bufAhead.toFixed(1)}s</b></div>
          <div style="display:flex;justify-content:space-between"><span style="color:var(--dim)">Network</span><b style="color:${navigator.onLine ? "#4ade80" : "#f87171"}">${navigator.onLine ? "Online" : "Offline"}</b></div>
        </div>
        <button type="button" class="btn watch sm" id="vmForceRefreshBtn" style="width:100%;margin-top:10px">↻ Force Refresh Source</button>`;
      const brRng = document.getElementById("vmBrightRange");
      const brVal = document.getElementById("vmBrightVal");
      const brRst = document.getElementById("vmBrightReset");
      const bstRng = document.getElementById("vmAudBoostRange");
      const bstVal = document.getElementById("vmAudBoostVal");
      const bstRst = document.getElementById("vmAudBoostReset");
      if (bstRng) {
        bstRng.oninput = () => {
          setAudioBoostPct(parseInt(bstRng.value, 10));
          if (bstVal) bstVal.textContent = audBoostPct + "%";
        };
      }
      if (bstRst) {
        bstRst.onclick = () => {
          setAudioBoostPct(125);
          if (bstRng) bstRng.value = "125";
          if (bstVal) bstVal.textContent = "125%";
          if (window.VMStore) window.VMStore.toast("🔊 Audio Clarity Boost 125%");
        };
      }
      if (brRng) {
        brRng.oninput = () => {
          setBrightnessPct(parseInt(brRng.value, 10), true);
          if (brVal) brVal.textContent = brightnessPct + "%";
        };
      }
      if (brRst) {
        brRst.onclick = () => {
          setBrightnessPct(100, true);
          if (brRng) brRng.value = "100";
          if (brVal) brVal.textContent = "100%";
        };
      }
      const fr = document.getElementById("vmForceRefreshBtn");
      if (fr) fr.onclick = () => { menu.classList.remove("open"); pendingSeek = v.currentTime || 0; resolveAndStart(true, true); };
    }
  }

  function syncSubUi() {
    if (subQuickBtn) {
      subQuickBtn.classList.toggle("active", !!subEnabled);
      subQuickBtn.title = subEnabled ? "Subtitles: ON (Click to turn OFF)" : "Subtitles: OFF (Click to turn ON)";
    }
    const togBtn = document.getElementById("vmSubToggleBtn");
    if (togBtn) {
      togBtn.textContent = subEnabled ? "Subtitles: ON (Click to Turn OFF)" : "Subtitles: OFF (Click to Turn ON)";
      togBtn.className = "btn " + (subEnabled ? "watch" : "glass") + " sm";
    }
  }

  function resetMkvSubs() {
    mkvSub.trackNum = 0;
    mkvSub.lang = "";
    mkvSub.loadingKey = "";
    mkvSub.ranges = [];
    customCues = [];
  }

  function resolveSubFetchSpec(tnum) {
    let rawUrl = cfg.directUrl || "";
    let useTrack = tnum;
    const srcs = cfg.sources || [];
    const curSrc = srcs[activeSourceIdx] || {};
    const curSubs = (curSrc.subtitleTracks && curSrc.subtitleTracks.length) ? curSrc.subtitleTracks : (cfg.subtitleTracks || []);
    const matched = curSubs.find((s) => s.trackNumber === tnum);
    const wantLang = String((matched && matched.language) || mkvSub.lang || "").trim().toLowerCase();
    if (wantLang && srcs.length > 1) {
      let bestScore = (/r2\.dev/i.test(rawUrl) ? 10000 : 0) + cleanResOption(curSrc, activeSourceIdx).rank;
      srcs.forEach((s, i) => {
        if (!s || !s.file || s.kind !== "file") return;
        const rnk = (/r2\.dev/i.test(s.file) ? 10000 : 0) + cleanResOption(s, i).rank;
        const subs = s.subtitleTracks || [];
        const m = subs.find((sb) => String(sb.language || "").trim().toLowerCase() === wantLang);
        if (m && rnk < bestScore) {
          bestScore = rnk;
          rawUrl = s.file;
          useTrack = m.trackNumber;
        }
      });
    }
    return { rawUrl, useTrack };
  }

  async function loadMkvSubAt(tSec, forceTrack) {
    const tnum = forceTrack || mkvSub.trackNum;
    const subSpec = resolveSubFetchSpec(tnum);
    const rawUrl = subSpec.rawUrl;
    const useTrack = subSpec.useTrack;
    if (!useTrack || !rawUrl || !rawUrl.startsWith("http")) return;
    const start = Math.max(0, Math.floor(tSec / 180) * 180);
    if (mkvSub.ranges.some((r) => tSec >= r.s && tSec <= r.e - 10)) return;
    const key = useTrack + ":" + start;
    if (mkvSub.loadingKey === key) return;
    mkvSub.loadingKey = key;
    try {
      const url = `/api/sub-seg?u=${encodeURIComponent(rawUrl)}&track=${encodeURIComponent(useTrack)}&start=${start}&dur=240`;
      const res = await fetch(url);
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.ok && Array.isArray(data.cues)) {
        mkvSub.ranges.push({ s: data.start, e: data.end });
        const seen = new Set(customCues.map((c) => c.start + "|" + c.txt));
        data.cues.forEach((c) => {
          const k = c.start + "|" + c.txt;
          if (!seen.has(k)) { seen.add(k); customCues.push(c); }
        });
        customCues.sort((a, b) => a.start - b.start);
        renderCustomCue((v.currentTime || 0) + subOffset);
      }
    } catch (_) {
    } finally {
      if (mkvSub.loadingKey === key) mkvSub.loadingKey = "";
    }
  }

  function toggleSubtitles(explicitState) {
    const next = typeof explicitState === "boolean" ? explicitState : !subEnabled;
    subEnabled = next;
    setSavedPref("subOn", subEnabled);
    try { localStorage.setItem("vm_sub_on", subEnabled ? "1" : "0"); } catch (_) {}
    if (!subEnabled) {
      if (hls) hls.subtitleTrack = -1;
      if (v.textTracks) {
        for (let i = 0; i < v.textTracks.length; i++) v.textTracks[i].mode = "disabled";
      }
      if (subBox) subBox.style.display = "none";
      syncSubUi();
      if (menu && menu.classList.contains("open") && activeTab === "sub") renderMenu();
      if (window.VMStore) window.VMStore.toast("CC Subtitles OFF");
      return;
    }
    const curSrc = (cfg.sources && cfg.sources[activeSourceIdx]) || {};
    const mSubs = (curSrc.subtitleTracks && curSrc.subtitleTracks.length) ? curSrc.subtitleTracks : (cfg.subtitleTracks || []);
    const hSubs = (hls && hls.subtitleTracks) ? hls.subtitleTracks : [];
    if (!customCues.length && !mkvSub.trackNum) {
      if (hSubs.length) {
        if (hls.subtitleTrack < 0) hls.subtitleTrack = 0;
        if (window.VMStore) window.VMStore.toast("CC Subtitles ON (" + (hSubs[hls.subtitleTrack]?.name || hSubs[hls.subtitleTrack]?.lang || "Track 1") + ")");
      } else if (mSubs.length) {
        const eng = mSubs.find((s) => /eng/i.test(s.language || "") && !/forced/i.test(s.name || "")) || mSubs.find((s) => /eng/i.test(s.language || "")) || mSubs[0];
        mkvSub.trackNum = eng.trackNumber;
        mkvSub.lang = eng.language || "Subtitle";
        loadMkvSubAt(v.currentTime || 0, eng.trackNumber);
        if (window.VMStore) window.VMStore.toast("CC Subtitles ON (" + mkvSub.lang + ")");
      } else if (v.textTracks && v.textTracks.length) {
        v.textTracks[0].mode = "showing";
        if (window.VMStore) window.VMStore.toast("CC Subtitles ON");
      } else {
        if (window.VMStore) window.VMStore.toast("CC ON — upload .SRT/.VTT in ⚙ Subtitles if not embedded");
      }
    } else {
      if (mkvSub.trackNum) loadMkvSubAt(v.currentTime || 0, mkvSub.trackNum);
      if (window.VMStore) window.VMStore.toast("CC Subtitles ON");
    }
    syncSubUi();
    renderCustomCue((v.currentTime || 0) + subOffset);
    if (menu && menu.classList.contains("open") && activeTab === "sub") renderMenu();
  }

  function applySubStyle() {
    if (!subBox) return;
    subBox.style.fontSize = subStyle.size + "px";
    subBox.style.color = subStyle.color;
    subBox.style.background = `rgba(0,0,0,${subStyle.bg})`;
  }
  applySubStyle();
  syncSubUi();

  function parseSrtVtt(text) {
    const cues = [];
    const blocks = text.replace(/\r/g, "").split(/\n\n+/);
    const toSec = (t) => {
      const m = t.trim().match(/(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})/);
      if (!m) return 0;
      return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000;
    };
    blocks.forEach((blk) => {
      const lines = blk.split("\n");
      const timeLine = lines.find((l) => l.includes("-->"));
      if (!timeLine) return;
      const parts = timeLine.split("-->");
      const start = toSec(parts[0]), end = toSec(parts[1]);
      const idx = lines.indexOf(timeLine);
      const txt = lines.slice(idx + 1).join("\n").replace(/<[^>]+>/g, "").trim();
      if (txt) cues.push({ start, end, txt });
    });
    return cues;
  }

  function renderCustomCue(t) {
    if (subEnabled && mkvSub.trackNum) loadMkvSubAt(t);
    if (!subBox || !subEnabled || !customCues.length) {
      if (subBox) subBox.style.display = "none";
      return;
    }
    const hit = customCues.find((c) => t >= c.start && t <= c.end);
    if (hit) { subBox.textContent = hit.txt; subBox.style.display = "block"; }
    else subBox.style.display = "none";
  }

  if (subQuickBtn) {
    subQuickBtn.onclick = () => toggleSubtitles();
  }
  if (lockBtn) {
    lockBtn.onclick = () => {
      screenLocked = !screenLocked;
      shell.classList.toggle("locked", screenLocked);
      lockBtn.textContent = screenLocked ? "🔒" : "🔓";
      lockBtn.classList.toggle("active", screenLocked);
      lockBtn.title = screenLocked ? "Unlock Touch Controls" : "Lock Touch Controls";
      if (screenLocked) setMenuOpen(false);
      if (window.VMStore) window.VMStore.toast(screenLocked ? "🔒 Screen Locked — Tap 🔒 to Unlock" : "🔓 Screen Unlocked");
    };
  }

  if (setBtn && menu) {
    setBtn.onclick = () => { setMenuOpen(!menu.classList.contains("open")); renderMenu(); };
    if (audQuickBtn) {
      audQuickBtn.onclick = () => {
        const wasOpenAud = menu.classList.contains("open") && activeTab === "audio";
        activeTab = "audio";
        setMenuOpen(!wasOpenAud);
        renderMenu();
      };
    }
    document.querySelectorAll(".vm-pmenu-tab").forEach((t) => {
      t.onclick = () => { activeTab = t.dataset.tab; renderMenu(); };
    });
    document.addEventListener("click", (ev) => {
      if (!ev.target.closest("#vmPMenu") && !ev.target.closest("#vmSetBtn") && !ev.target.closest("#vmAudQuickBtn") && !ev.target.closest("#vmSubQuickBtn") && !ev.target.closest("#vmLockBtn")) {
        setMenuOpen(false);
      }
    });
  }

  window.__VM_PLAYER_API__ = { togglePlay, seekBy, toggleFs };

  document.addEventListener("keydown", (ev) => {
    if (/input|textarea|select/i.test(document.activeElement.tagName)) return;
    const k = ev.key.toLowerCase();
    const inPlayerCtrl = !!document.activeElement.closest("#vmPlayerShell");
    if (k === " " || k === "k" || k === "mediaplaypause" || (k === "enter" && !inPlayerCtrl && document.fullscreenElement)) { ev.preventDefault(); togglePlay(); }
    else if (k === "mediaplay" && v.paused) { ev.preventDefault(); v.play().catch(() => {}); }
    else if (k === "mediapause" && !v.paused) { ev.preventDefault(); v.pause(); }
    else if (k === "j" || k === "mediarewind" || (k === "arrowleft" && (document.fullscreenElement || document.activeElement === document.body || document.activeElement === v))) { ev.preventDefault(); seekBy(-10); }
    else if (k === "l" || k === "mediafastforward" || (k === "arrowright" && (document.fullscreenElement || document.activeElement === document.body || document.activeElement === v))) { ev.preventDefault(); seekBy(10); }
    else if (k === "arrowup" && document.fullscreenElement) { ev.preventDefault(); setPlayerVolume(Math.min(1, userVol + 0.1), false); showGestureHud(`🔊 Volume ${Math.round(userVol * 100)}%`); }
    else if (k === "arrowdown" && document.fullscreenElement) { ev.preventDefault(); setPlayerVolume(Math.max(0, userVol - 0.1), userVol - 0.1 <= 0); showGestureHud(`🔊 Volume ${Math.round(userVol * 100)}%`); }
    else if (k === "m") setPlayerVolume(userVol || 1, !userMuted);
    else if (k === "f") toggleFs();
    else if (k === "z" && aspectBtn) aspectBtn.click();
    else if (k === "t" && plyWrap) plyWrap.classList.toggle("theatre");
    else if (k === "p" && pipBtn && pipBtn.style.display !== "none") pipBtn.click();
    else if (k === "s" && skipBtn && skipBtn.classList.contains("show")) skipBtn.click();
    else if (/^[0-9]$/.test(k) && isFinite(v.duration)) v.currentTime = (parseInt(k, 10) / 10) * v.duration;
  });

  function checkResume() {
    if (pendingSeek > 5 && isFinite(v.duration) && pendingSeek < v.duration - 2) {
      v.currentTime = pendingSeek;
      pendingSeek = 0;
      return;
    }
    if (!window.VMStore || !resumeToast) return;
    const saved = window.VMStore.getProgress(cfg.slug, cfg.ep || "");
    if (saved && saved.time > 15 && saved.duration > 60 && saved.time / saved.duration < 0.94) {
      resumeToast.classList.add("show");
      resumeToast.innerHTML = `<span>Resume from <b>${fmt(saved.time)}</b>?</span>
        <button type="button" class="btn watch sm" id="vmResGo">Resume</button>
        <button type="button" class="btn glass sm" id="vmResNo">Start Over</button>`;
      document.getElementById("vmResGo").onclick = () => { v.currentTime = saved.time; resumeToast.classList.remove("show"); };
      document.getElementById("vmResNo").onclick = () => { v.currentTime = 0; resumeToast.classList.remove("show"); };
      setTimeout(() => resumeToast.classList.remove("show"), 11000);
    }
  }

  function destroyActivePlayer() {
    clearTimeout(stallTimer);
    stopMkvAudio(false);
    if (hls) {
      try { hls.destroy(); } catch (_) {}
      hls = null;
    }
  }

  function supportsHevc() {
    try {
      return !!(v.canPlayType('video/mp4; codecs="hvc1.1.6.L150.B0"') || v.canPlayType('video/mp4; codecs="hev1.1.6.L150.B0"'));
    } catch (_) { return false; }
  }

  let triedProxyRescue = false;
  function tryFailoverOrRefresh(reason, skipHevc) {
    const srcs = cfg.sources || [];
    failedSrcIndices.add(activeSourceIdx);
    const candidates = srcs.map((s, i) => ({ s, i })).filter(({ s, i }) => {
      if (!s || failedSrcIndices.has(i)) return false;
      if (skipHevc && /hevc|h\.?265|10.?bit/i.test(String(s.codec || "") + " " + String(s.label || ""))) return false;
      return true;
    });
    if (candidates.length) {
      candidates.sort((a, b) => {
        const penaltyA = (cleanResOption(a.s, a.i).rank >= 2160 || parseSourceGb(a.s) > 7.5 ? 100 : 0) + (a.i < activeSourceIdx ? 10 : 0);
        const penaltyB = (cleanResOption(b.s, b.i).rank >= 2160 || parseSourceGb(b.s) > 7.5 ? 100 : 0) + (b.i < activeSourceIdx ? 10 : 0);
        return penaltyA - penaltyB || a.i - b.i;
      });
      const nextIdx = candidates[0].i;
      pendingSeek = Math.max(pendingSeek, v.currentTime || 0);
      if (window.VMStore) window.VMStore.toast(reason || "Switching to smoother backup stream…");
      return switchDirectSource(nextIdx, true);
    }
    if (refreshTries < 1 && cfg.asyncStreamUrl) {
      refreshTries++;
      pendingSeek = Math.max(pendingSeek, v.currentTime || 0);
      if (window.VMStore) window.VMStore.toast("Refreshing expired stream link…");
      return resolveAndStart(true, true);
    }
    shell.classList.remove("buffering");
    const errP = errBox.querySelector("p");
    if (errP && reason) errP.textContent = reason;
    errBox.classList.add("show");
  }

  setInterval(() => {
    if (v.paused || errBox.classList.contains("show") || !cfg.src || !navigator.onLine) return;
    const now = Date.now();
    if (v.seeking || audioSwitchBusy || (typeof mkvAudio !== "undefined" && mkvAudio.waitLock)) {
      lastProgressAt = now;
      return;
    }
    if (Math.abs((v.currentTime || 0) - lastProgressSec) > 0.05) {
      lastProgressSec = v.currentTime || 0;
      lastProgressAt = now;
      stallCount = 0;
      if (v.readyState >= 3 && shell.classList.contains("buffering")) shell.classList.remove("buffering");
      return;
    }
    if (v.readyState < 3 && now - lastProgressAt > 11000) {
      lastProgressAt = now;
      stallCount++;
      if (hls) {
        try { hls.startLoad(); } catch (_) {}
      } else if (stallCount >= 2 && failedSrcIndices.size + 1 < (cfg.sources || []).length) {
        stallCount = 0;
        tryFailoverOrRefresh("Network too slow for this quality — switching smoothly…");
      } else if (v.buffered && v.buffered.length) {
        try { v.currentTime = Math.max(0, v.currentTime + 0.05); v.play().catch(() => {}); } catch (_) {}
      }
    }
  }, 3000);

  let initialPickDone = false;
  function startStream(autoPlay) {
    if (!cfg.src) return resolveAndStart(false, autoPlay);
    if (!initialPickDone) {
      initialPickDone = true;
      const srcs = cfg.sources || [];
      if (srcs.length > 1) {
        const savedQual = String(getSavedPref("quality", "auto") || "auto").toLowerCase();
        const canHevc = supportsHevc();
        let pickIdx = -1;
        if (savedQual && savedQual !== "auto") {
          pickIdx = srcs.findIndex((s, i) => {
            const lbl = cleanResOption(s, i).label.toLowerCase();
            const isHevc = /hevc|h\.?265|10.?bit/i.test(String(s.codec || "") + " " + String(s.label || ""));
            return lbl === savedQual && (!isHevc || canHevc);
          });
        }
        if (pickIdx < 0) pickIdx = pickAutoSourceIdx(srcs);
        if (pickIdx >= 0 && srcs[pickIdx] && pickIdx !== activeSourceIdx) {
          activeSourceIdx = pickIdx;
          cfg.src = srcs[pickIdx].playlist;
          cfg.directUrl = srcs[pickIdx].file || srcs[pickIdx].directUrl || cfg.directUrl || "";
          cfg.audioTracks = srcs[pickIdx].audioTracks || [];
          cfg.subtitleTracks = srcs[pickIdx].subtitleTracks || [];
          cfg.kind = srcs[pickIdx].kind || "file";
        }
      }
    }
    destroyActivePlayer();
    shell.classList.add("buffering");
    errBox.classList.remove("show");
    lastProgressAt = Date.now();
    stallCount = 0;

    clearTimeout(stallTimer);
    const initGraceMs = cfg.kind !== "file" ? 14000 : 18000;
    const armInitTimeout = (ms) => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        if (!shell.classList.contains("buffering") || !navigator.onLine) return;
        if (v.readyState >= 3 && !v.paused && (!mkvAudio || !mkvAudio.waitLock)) {
          shell.classList.remove("buffering");
          return;
        }
        if (v.paused || audioSwitchBusy || (mkvAudio && mkvAudio.waitLock)) return;
        if (v.networkState === 2 && v.buffered && v.buffered.length && v.buffered.end(v.buffered.length - 1) > (v.currentTime || 0) + 0.5) {
          return armInitTimeout(8000);
        }
        tryFailoverOrRefresh("Stream host timed out — switching to backup quality…");
      }, ms);
    };
    armInitTimeout(initGraceMs);

    if (cfg.kind !== "file" && window.Hls && Hls.isSupported()) {
      hls = new Hls({
        maxBufferLength: 45,
        enableWorker: false,
        startLevel: -1,
        manifestLoadingTimeOut: 20000,
        levelLoadingTimeOut: 20000,
        fragLoadingTimeOut: 25000,
        fragLoadingMaxRetry: 3,
      });
      hls.loadSource(cfg.src);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        clearTimeout(stallTimer);
        shell.classList.remove("buffering");
        applyAudioPreference();
        if (subEnabled && hls.subtitleTracks && hls.subtitleTracks.length && hls.subtitleTrack < 0) hls.subtitleTrack = 0;
        checkResume();
        renderMenu();
        if (autoPlay !== false) v.play().catch(() => {});
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, renderMenu);
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, renderMenu);
      hls.on(Hls.Events.ERROR, (ev, data) => {
        if (!data || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netTries++ < 2) {
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaTries++ < 2) {
          hls.recoverMediaError();
          return;
        }
        clearTimeout(stallTimer);
        tryFailoverOrRefresh("HLS host error (" + (data.details || "network") + "). Try Refresh or Download below.");
      });
    } else {
      v.pause();
      v.removeAttribute("src");
      try { v.load(); } catch (_) {}
      v.src = cfg.src;
      prewarmMkvAudio();
      const applySeekSafe = () => {
        if (pendingSeek > 2 && isFinite(v.duration) && v.seekable && v.seekable.length > 0) {
          const target = Math.min(pendingSeek, Math.max(0, v.duration - 2));
          pendingSeek = 0;
          try { v.currentTime = target; } catch (_) {}
          return true;
        }
        return false;
      };
      const onMeta = () => {
        clearTimeout(stallTimer);
        shell.classList.remove("buffering");
        applyAudioPreference();
        if (!applySeekSafe()) checkResume();
        if (subEnabled && !mkvSub.trackNum && !customCues.length) {
          const curS = (cfg.sources && cfg.sources[activeSourceIdx]) || {};
          const mS = (curS.subtitleTracks && curS.subtitleTracks.length) ? curS.subtitleTracks : (cfg.subtitleTracks || []);
          if (mS.length) {
            const eT = mS.find((s) => /eng/i.test(s.language || "") && !/forced/i.test(s.name || "")) || mS.find((s) => /eng/i.test(s.language || "")) || mS[0];
            mkvSub.trackNum = eT.trackNumber;
            mkvSub.lang = eT.language || "Subtitle";
            loadMkvSubAt(v.currentTime || 0, eT.trackNumber);
          }
        }
        renderMenu();
        if (autoPlay !== false) v.play().catch(() => {});
      };
      const onCanPlay = () => {
        clearTimeout(stallTimer);
        shell.classList.remove("buffering");
        applySeekSafe();
        if (autoPlay !== false && v.paused) v.play().catch(() => {});
      };
      const onErr = () => {
        clearTimeout(stallTimer);
        const code = v.error ? v.error.code : 0;
        const curSrc = (cfg.sources && cfg.sources[activeSourceIdx]) || {};
        const isHevc = /hevc|h\.?265|10.?bit/i.test(String(curSrc.codec || "") + " " + String(curSrc.label || ""));
        if (code === 4 && !triedProxyRescue && cfg.src && cfg.src.includes("/stream-file") && !cfg.src.includes("proxy=1") && !isHevc) {
          triedProxyRescue = true;
          cfg.src = cfg.src + "&proxy=1";
          pendingSeek = Math.max(pendingSeek, v.currentTime || 0);
          return startStream(autoPlay);
        }
        const msg = (code === 4 && isHevc)
          ? "Browser cannot natively decode 10-bit HEVC. Switching to a compatible H.264 mirror…"
          : (code === 4
            ? "Upstream stream failed or host returned an unavailable file. Switching to backup mirror…"
            : "Stream link expired or CDN unreachable. Refreshing source…");
        tryFailoverOrRefresh(msg, isHevc);
      };
      v.removeEventListener("loadedmetadata", v._vmMeta);
      v.removeEventListener("canplay", v._vmCan);
      v.removeEventListener("error", v._vmErr);
      v._vmMeta = onMeta;
      v._vmCan = onCanPlay;
      v._vmErr = onErr;
      v.addEventListener("loadedmetadata", onMeta, { once: true });
      v.addEventListener("canplay", onCanPlay, { once: true });
      v.addEventListener("error", onErr, { once: true });
      v.play().catch(() => {});
    }
  }

  async function resolveAndStart(forceRefresh, autoPlay) {
    shell.classList.add("buffering");
    errBox.classList.remove("show");
    try {
      const sep = cfg.asyncStreamUrl.includes("?") ? "&" : "?";
      const url = cfg.asyncStreamUrl + (forceRefresh ? sep + "refresh=1" : "");
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      const data = await res.json();
      if (data && data.ok && data.playlist) {
        cfg.sources = Array.isArray(data.sources) && data.sources.length ? data.sources : [{ playlist: data.playlist, kind: data.kind || "hls", file: data.file || "", quality: data.quality, codec: data.codec, audioHints: data.audioHints, audioTracks: data.audioTracks || [], subtitleTracks: data.subtitleTracks || [] }];
        if (data.audioHints) cfg.audioHints = data.audioHints;
        activeSourceIdx = 0;
        failedSrcIndices.clear();
        initialPickDone = false;
        cfg.src = cfg.sources[0].playlist;
        cfg.directUrl = cfg.sources[0].file || data.file || data.m3u8 || "";
        cfg.audioTracks = cfg.sources[0].audioTracks || data.audioTracks || [];
        cfg.subtitleTracks = cfg.sources[0].subtitleTracks || data.subtitleTracks || [];
        cfg.kind = cfg.sources[0].kind || data.kind || "hls";
        return startStream(autoPlay);
      }
      shell.classList.remove("buffering");
      const errDetail = (data && data.error) ? data.error : "Upstream host files are currently unavailable or download-only.";
      errBox.innerHTML = `<div><b style="font-size:18px;display:block;margin-bottom:6px">Stream Unavailable</b>
        <p style="color:var(--dim);margin:0 0 14px;font-size:13.5px">${errDetail}</p>
        <a class="btn watch" href="#dl">View Download Options ↓</a></div>`;
      errBox.classList.add("show");
    } catch (_) {
      shell.classList.remove("buffering");
      errBox.classList.add("show");
    }
  }

  window.addEventListener("online", () => {
    if (errBox.classList.contains("show")) {
      if (window.VMStore) window.VMStore.toast("Connection restored — resuming playback");
      resolveAndStart(false, true);
    }
  });
  window.addEventListener("offline", () => {
    if (window.VMStore) window.VMStore.toast("Network offline — waiting for connection");
  });
  window.addEventListener("beforeunload", destroyActivePlayer);

  const retryBtn = document.getElementById("vmRetryBtn");
  if (retryBtn) {
    retryBtn.onclick = () => {
      netTries = 0; mediaTries = 0; refreshTries = 0; activeSourceIdx = 0;
      failedSrcIndices.clear();
      initialPickDone = false;
      pendingSeek = v.currentTime || 0;
      resolveAndStart(true, true);
    };
  }

  startStream(true);
})();
