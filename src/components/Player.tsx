import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import {
  Captions,
  Check,
  ChevronLeft,
  Gauge,
  Languages,
  Lock,
  Maximize,
  Minimize,
  Monitor,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Scaling,
  Settings2,
  Sun,
  Unlock,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { fetchSubtitleBlobUrl, type Track } from '../lib/sources';

interface HlsAudioTrack {
  name?: string;
  lang?: string;
  language?: string;
}

interface HlsLevel {
  height?: number;
  width?: number;
  bitrate?: number;
  name?: string;
}

interface HlsSubtitleTrack {
  name?: string;
  lang?: string;
}

interface HlsErrorData {
  fatal?: boolean;
  type?: string;
  details?: string;
}

interface HlsLike {
  loadSource(url: string): void;
  attachMedia(el: HTMLVideoElement): void;
  destroy(): void;
  recoverMediaError(): void;
  startLoad?(startPosition?: number): void;
  stopLoad?(): void;
  audioTracks?: HlsAudioTrack[];
  audioTrack?: number;
  levels?: HlsLevel[];
  currentLevel?: number;
  subtitleTracks?: HlsSubtitleTrack[];
  subtitleTrack?: number;
  on(event: string, cb: (event: unknown, data?: HlsErrorData) => void): void;
}

interface HlsCtor {
  isSupported(): boolean;
  new (config?: Record<string, unknown>): HlsLike;
}

declare global {
  interface Window {
    Hls?: HlsCtor;
  }
}

export interface AudioGroupOption {
  key: string;
  label: string;
}

export type FitMode = 'contain' | 'cover' | 'none';

interface PlayerProps {
  src: string;
  kind: 'mp4' | 'hls';
  poster?: string;
  tracks: Track[];
  startAt?: number;
  onProgress?: (pos: number, dur: number) => void;
  onEnded?: () => void;
  /** Called once when this candidate cannot recover — parent fails over to next candidate. */
  onError?: () => void;
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  audioGroups?: AudioGroupOption[];
  audioKey?: string;
  onAudioGroup?: (key: string) => void;
  qualities?: number[];
  quality?: string;
  onQuality?: (quality: string) => void;
  onResolve?: () => void;
}

type PanelTab = 'audio' | 'quality' | 'subs' | 'speed' | 'display';

interface TabDef {
  id: PanelTab;
  label: string;
  Icon: LucideIcon;
}

interface FlashState {
  id: number;
  text: string;
  side: 'left' | 'right' | 'top';
}

interface PlayerPrefs {
  brightness: number;
  fit: FitMode;
}

interface OptionRowProps {
  label: string;
  hint?: string;
  active?: boolean;
  onClick: () => void;
}

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const ZOOM_LEVELS = [1, 1.25, 1.5, 2];
const PREFS_KEY = 'vm.player.prefs';

function readPrefs(): PlayerPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PlayerPrefs>;
      const value = Number(parsed.brightness);
      const fit: FitMode =
        parsed.fit === 'cover' || parsed.fit === 'none' ? parsed.fit : 'contain';
      return {
        brightness: Number.isFinite(value) && value > 0 ? Math.min(1.6, Math.max(0.4, value)) : 1,
        fit,
      };
    }
  } catch {
    // Fallback to defaults
  }
  return { brightness: 1, fit: 'contain' };
}

function writePrefs(prefs: PlayerPrefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota
  }
}

function formatQualityBadge(height: number): string {
  if (height >= 2160) return '2160p 4K';
  if (height >= 1440) return '1440p QHD';
  if (height >= 1080) return '1080p FHD';
  if (height >= 720) return '720p HD';
  if (height > 0) return `${height}p`;
  return 'HD';
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec % 60);
  const m = Math.floor(sec / 60) % 60;
  const h = Math.floor(sec / 3600);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

function OptionRow({ label, hint, active = false, onClick }: OptionRowProps) {
  return (
    <button type="button" className={`nf-option ${active ? 'is-on' : ''}`} onClick={onClick}>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[0.84rem] font-medium text-white">{label}</span>
        {hint ? <span className="block truncate text-[0.68rem] text-white/55">{hint}</span> : null}
      </span>
      {active ? <Check size={16} className="shrink-0 text-primary-light" /> : null}
    </button>
  );
}

export function Player({
  src,
  kind,
  poster,
  tracks,
  startAt,
  onProgress,
  onEnded,
  onError,
  title,
  subtitle,
  onBack,
  audioGroups,
  audioKey,
  onAudioGroup,
  qualities,
  quality,
  onQuality,
  onResolve,
}: PlayerProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<HlsLike | null>(null);

  const initialStartRef = useRef<number>(startAt ?? 0);
  const hasMountedSrcRef = useRef(false);
  const resumeAtRef = useRef<number>(startAt ?? 0);
  const userPausedRef = useRef<boolean>(false);
  const rateRef = useRef<number>(1);
  const volRef = useRef<number>(1);
  const mutedRef = useRef<boolean>(false);
  const subLangRef = useRef<string | null>(null);
  const draggingRef = useRef(false);
  const panDragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });
  const errorCbRef = useRef<(() => void) | undefined>(onError);
  useEffect(() => {
    errorCbRef.current = onError;
  }, [onError]);
  const flashTimerRef = useRef<number | undefined>(undefined);

  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [subIndex, setSubIndex] = useState(-1);
  const [blobMap, setBlobMap] = useState<Record<string, string>>({});
  const [audioList, setAudioList] = useState<HlsAudioTrack[]>([]);
  const [audioIdx, setAudioIdx] = useState(0);
  const [hlsLevels, setHlsLevels] = useState<HlsLevel[]>([]);
  const [hlsLevelIdx, setHlsLevelIdx] = useState(-1);
  const [controlsOn, setControlsOn] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [screenLocked, setScreenLocked] = useState(false);
  const [panel, setPanel] = useState<PanelTab | null>(null);
  const [prefs, setPrefs] = useState<PlayerPrefs>(() => readPrefs());
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [flash, setFlash] = useState<FlashState | null>(null);
  const [hover, setHover] = useState<{ x: number; time: number } | null>(null);
  const [activity, setActivity] = useState(0);

  const brightness = prefs.brightness;
  const fit = prefs.fit;
  const effectivePan = zoom <= 1 ? { x: 0, y: 0 } : pan;
  const showControls = !screenLocked && (controlsOn || !playing || panel !== null);

  useEffect(() => {
    writePrefs(prefs);
  }, [prefs]);

  const showFlash = useCallback((text: string, side: FlashState['side']) => {
    setFlash({ id: Date.now(), text, side });
    window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setFlash(null), 700);
  }, []);

  const bumpControls = useCallback(() => {
    setControlsOn(true);
    setActivity((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!playing || panel !== null || screenLocked) return;
    const timer = window.setTimeout(() => setControlsOn(false), 3200);
    return () => window.clearTimeout(timer);
  }, [playing, panel, screenLocked, activity]);

  useEffect(() => {
    return () => window.clearTimeout(flashTimerRef.current);
  }, []);

  // Lock page scroll while pseudo/native fullscreen is active
  useEffect(() => {
    if (!fullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [fullscreen]);

  useEffect(() => {
    if (!hasMountedSrcRef.current && startAt && startAt > 2) {
      initialStartRef.current = startAt;
      resumeAtRef.current = startAt;
    }
  }, [startAt]);

  // Lazy load only selected subtitle track via Blob URL
  useEffect(() => {
    if (subIndex < 0 || subIndex >= tracks.length) return;
    const track = tracks[subIndex];
    if (!track || blobMap[track.url]) return;
    let cancelled = false;
    void fetchSubtitleBlobUrl(track.url)
      .then((blobUrl) => {
        if (!cancelled) {
          setBlobMap((prev) => ({ ...prev, [track.url]: blobUrl }));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [subIndex, tracks, blobMap]);

  const activeTracks = useMemo<Array<Track & { blobUrl?: string }>>(
    () =>
      tracks.map((t) => ({
        ...t,
        blobUrl: blobMap[t.url],
      })),
    [tracks, blobMap],
  );

  // Release media decoder & HLS instance cleanly on full unmount
  useEffect(() => {
    const video = videoRef.current;
    return () => {
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {
          // ignore
        }
        hlsRef.current = null;
      }
      if (!video) return;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore
      }
    };
  }, []);

  // Media pipeline with failover & state/position preservation
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    if (hasMountedSrcRef.current) {
      const liveTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      if (liveTime > 0.5) resumeAtRef.current = liveTime;
    } else {
      hasMountedSrcRef.current = true;
      userPausedRef.current = false;
      resumeAtRef.current = initialStartRef.current;
    }

    setLoading(true);
    setAudioList([]);
    setAudioIdx(0);
    setHlsLevels([]);
    setHlsLevelIdx(-1);

    let hls: HlsLike | null = null;
    let failed = false;
    let netRetries = 0;
    let mediaRetries = 0;
    let stallTimer: number | undefined;
    let watchdog: number | undefined;
    let disposed = false;

    const fail = () => {
      if (failed || disposed) return;
      failed = true;
      errorCbRef.current?.();
    };

    const clearTimers = () => {
      window.clearTimeout(watchdog);
      window.clearTimeout(stallTimer);
    };

    const armWatchdog = () => {
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(() => {
        if (!disposed && video.readyState < 2 && !userPausedRef.current) fail();
      }, 15000);
    };

    const media = video as HTMLVideoElement & { referrerPolicy?: string };
    if (typeof media.referrerPolicy === 'string') media.referrerPolicy = 'no-referrer';

    let seekApplied = false;
    const applyResumeAndSettings = () => {
      video.volume = volRef.current;
      video.muted = mutedRef.current;
      if (video.playbackRate !== rateRef.current) {
        video.playbackRate = rateRef.current;
      }
      const target = resumeAtRef.current;
      if (!seekApplied && target > 0.5 && Number.isFinite(video.duration) && target < video.duration - 2) {
        seekApplied = true;
        try {
          video.currentTime = target;
          setCurrent(target);
        } catch {
          seekApplied = false;
        }
      }
    };

    const syncPlaybackState = () => {
      applyResumeAndSettings();
      if (!userPausedRef.current) {
        void video.play().catch(() => {
          setPlaying(false);
          setLoading(false);
        });
      } else {
        video.pause();
        setPlaying(false);
        setLoading(false);
      }
    };

    if (kind === 'hls' && window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startPosition: resumeAtRef.current > 0.5 ? resumeAtRef.current : -1,
        maxBufferLength: 35,
        maxMaxBufferLength: 600,
        maxBufferSize: 80 * 1000 * 1000,
        backBufferLength: 45,
        frontBufferFlushThreshold: 90,
        startFragPrefetch: true,
        testBandwidth: true,
        abrEwmaDefaultEstimate: 2500000,
        fragLoadingMaxRetry: 4,
        manifestLoadingMaxRetry: 3,
      });
      hlsRef.current = hls;

      hls.on('hlsManifestParsed', () => {
        if (disposed) return;
        const lvls = hls?.levels;
        if (lvls && lvls.length > 0) {
          setHlsLevels(lvls.map((l) => ({ height: l.height, width: l.width, bitrate: l.bitrate, name: l.name })));
          setHlsLevelIdx(hls?.currentLevel ?? -1);
        }
        const aList = hls?.audioTracks;
        if (aList && aList.length > 0) {
          setAudioList(aList.map((t) => ({ name: t.name, lang: t.lang || t.language })));
          const def = aList.findIndex((t) => /default|english|en/i.test(`${t.name || ''} ${t.lang || ''}`));
          const idx = def >= 0 ? def : 0;
          setAudioIdx(idx);
          if (hls) hls.audioTrack = idx;
        }
        syncPlaybackState();
      });

      hls.on('hlsLevelsUpdated', () => {
        if (disposed) return;
        const lvls = hls?.levels;
        if (lvls && lvls.length > 0) {
          setHlsLevels(lvls.map((l) => ({ height: l.height, width: l.width, bitrate: l.bitrate, name: l.name })));
        }
      });

      hls.on('hlsAudioTracksUpdated', () => {
        if (disposed) return;
        const aList = hls?.audioTracks;
        if (aList && aList.length > 0) {
          setAudioList(aList.map((t) => ({ name: t.name, lang: t.lang || t.language })));
        }
      });

      hls.on('hlsError', (_evt, data) => {
        if (!data || !data.fatal || disposed) return;
        if (data.type === 'networkError' && netRetries < 3 && hls?.startLoad) {
          netRetries += 1;
          hls.startLoad();
          return;
        }
        if (data.type === 'mediaError' && mediaRetries < 2) {
          mediaRetries += 1;
          hls?.recoverMediaError();
          return;
        }
        fail();
      });

      hls.loadSource(src);
      hls.attachMedia(video);
    } else {
      video.src = src;
      video.load();
    }

    armWatchdog();

    const onMeta = () => {
      if (disposed) return;
      window.clearTimeout(watchdog);
      syncPlaybackState();
    };
    const onLoadedData = () => {
      if (disposed) return;
      clearTimers();
      setLoading(false);
    };
    const onCanPlay = () => {
      if (disposed) return;
      clearTimers();
      applyResumeAndSettings();
      setLoading(false);
    };
    const onPlayingEvt = () => {
      if (disposed) return;
      clearTimers();
      setLoading(false);
    };
    const onWaiting = () => {
      if (disposed || video.paused) return;
      setLoading(true);
    };
    const onStalled = () => {
      if (disposed || video.paused) return;
      window.clearTimeout(stallTimer);
      stallTimer = window.setTimeout(() => {
        if (disposed || video.paused) return;
        if (video.readyState < 3) {
          if (hls?.startLoad && netRetries < 2) {
            netRetries += 1;
            hls.startLoad(video.currentTime);
          } else if (mediaRetries < 1) {
            mediaRetries += 1;
            const t = video.currentTime;
            video.load();
            if (t > 0.5) resumeAtRef.current = t;
          } else {
            fail();
          }
        }
      }, 10000);
    };
    const onErr = () => {
      fail();
    };

    video.addEventListener('loadedmetadata', onMeta);
    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('playing', onPlayingEvt);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('stalled', onStalled);
    video.addEventListener('error', onErr);

    return () => {
      disposed = true;
      clearTimers();
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('playing', onPlayingEvt);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('stalled', onStalled);
      video.removeEventListener('error', onErr);
      if (hls) {
        try {
          hls.destroy();
        } catch {
          // ignore
        }
      }
      hlsRef.current = null;
    };
  }, [src, kind]);

  // Apply subtitle textTracks cleanly
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const apply = () => {
      const list = video.textTracks;
      for (let i = 0; i < list.length; i++) {
        list[i].mode = i === subIndex ? 'showing' : 'disabled';
      }
    };
    apply();
    const timer = window.setTimeout(apply, 250);
    video.addEventListener('loadedmetadata', apply);
    return () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadedmetadata', apply);
    };
  }, [subIndex, activeTracks]);

  // Sync native fullscreen exits cleanly with our expanded state
  useEffect(() => {
    const onFsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const nativeActive = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
      if (!nativeActive) {
        // When user presses browser ESC out of native fullscreen, exit expanded view too
        setFullscreen((was) => (was ? false : was));
        try {
          const scr = screen as Screen & { orientation?: { unlock?: () => void } };
          scr.orientation?.unlock?.();
        } catch {
          // ignore
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      userPausedRef.current = false;
      void video.play().catch(() => setPlaying(false));
    } else {
      userPausedRef.current = true;
      video.pause();
    }
  }, []);

  const seekBy = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video || !Number.isFinite(video.duration)) return;
      const next = Math.min(video.duration, Math.max(0, video.currentTime + delta));
      video.currentTime = next;
      resumeAtRef.current = next;
      setCurrent(next);
      showFlash(delta < 0 ? `${delta}s` : `+${delta}s`, delta < 0 ? 'left' : 'right');
    },
    [showFlash],
  );

  // Bulletproof Fullscreen (CSS full-viewport takeover + Native Fullscreen + Mobile Orientation lock)
  const toggleFullscreen = useCallback(() => {
    const shell = shellRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void }) | null;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };

    if (fullscreen || doc.fullscreenElement || doc.webkitFullscreenElement) {
      setFullscreen(false);
      setScreenLocked(false);
      if (doc.fullscreenElement) {
        void doc.exitFullscreen().catch(() => undefined);
      } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
        try {
          void doc.webkitExitFullscreen();
        } catch {
          // ignore
        }
      }
      try {
        const scr = screen as Screen & { orientation?: { unlock?: () => void } };
        scr.orientation?.unlock?.();
      } catch {
        // ignore
      }
      return;
    }

    // Immediately expand across full 100vw x 100dvh so Android WebViews / iOS / iframes ALWAYS go true fullscreen
    setFullscreen(true);
    if (shell?.requestFullscreen) {
      void shell.requestFullscreen().catch(() => undefined);
    } else if (shell?.webkitRequestFullscreen) {
      try {
        void shell.webkitRequestFullscreen();
      } catch {
        // Fixed viewport mode handles fullscreen cleanly
      }
    }
    try {
      const scr = screen as Screen & { orientation?: { lock?: (mode: string) => Promise<void> } };
      if (window.innerWidth < 920 && scr.orientation?.lock) {
        void scr.orientation.lock('landscape').catch(() => undefined);
      }
    } catch {
      // ignore
    }
  }, [fullscreen]);

  const togglePip = useCallback(() => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    if (document.pictureInPictureElement) {
      void document.exitPictureInPicture().catch(() => undefined);
    } else {
      void video.requestPictureInPicture().catch(() => undefined);
    }
  }, []);

  const setFitMode = useCallback(
    (next: FitMode) => {
      setPrefs((prev) => ({ ...prev, fit: next }));
      const label = next === 'cover' ? 'Fill Screen' : next === 'none' ? 'Original Size' : 'Fit Screen';
      showFlash(label, 'top');
    },
    [showFlash],
  );

  const cycleFit = useCallback(() => {
    const next: FitMode = fit === 'contain' ? 'cover' : fit === 'cover' ? 'none' : 'contain';
    setFitMode(next);
  }, [fit, setFitMode]);

  const pickHlsAudio = useCallback(
    (index: number) => {
      const video = videoRef.current;
      const pos = video ? video.currentTime : resumeAtRef.current;
      setAudioIdx(index);
      const hls = hlsRef.current;
      if (hls) {
        hls.audioTrack = index;
        if (video && pos > 0.5) resumeAtRef.current = pos;
      }
      const chosen = audioList[index];
      showFlash(`Audio: ${chosen?.name || chosen?.lang || `Track ${index + 1}`}`, 'top');
      setPanel(null);
    },
    [audioList, showFlash],
  );

  const pickHlsLevel = useCallback(
    (index: number) => {
      setHlsLevelIdx(index);
      const hls = hlsRef.current;
      if (hls) hls.currentLevel = index;
      const label = index === -1 ? 'Auto' : formatQualityBadge(hlsLevels[index]?.height || 0);
      showFlash(`Quality: ${label}`, 'top');
      setPanel(null);
    },
    [hlsLevels, showFlash],
  );

  const pickRate = useCallback(
    (next: number) => {
      rateRef.current = next;
      setRate(next);
      const video = videoRef.current;
      if (video) video.playbackRate = next;
      showFlash(`Speed: ${next}x`, 'top');
      setPanel(null);
    },
    [showFlash],
  );

  const pickSub = useCallback(
    (index: number) => {
      setSubIndex(index);
      subLangRef.current = index >= 0 ? activeTracks[index]?.lang || null : null;
      showFlash(index === -1 ? 'Subtitles Off' : `Subtitles: ${activeTracks[index]?.label || ''}`, 'top');
      setPanel(null);
    },
    [activeTracks, showFlash],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key === 'Escape') {
        if (panel || screenLocked) {
          setPanel(null);
          setScreenLocked(false);
        } else if (fullscreen) {
          toggleFullscreen();
        }
        return;
      }
      if (screenLocked) return;
      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        seekBy(10);
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        seekBy(-10);
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        const v = videoRef.current;
        if (v) {
          v.muted = !v.muted;
          mutedRef.current = v.muted;
        }
      } else if (e.key.toLowerCase() === 'c') {
        if (activeTracks.length > 0) {
          const next = subIndex + 1 >= activeTracks.length ? -1 : subIndex + 1;
          pickSub(next);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const v = videoRef.current;
        if (v) {
          v.volume = Math.min(1, v.volume + 0.1);
          volRef.current = v.volume;
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const v = videoRef.current;
        if (v) {
          v.volume = Math.max(0, v.volume - 0.1);
          volRef.current = v.volume;
        }
      } else if (/^[0-9]$/.test(e.key)) {
        const v = videoRef.current;
        if (v && Number.isFinite(v.duration) && v.duration > 0) {
          const next = (Number(e.key) / 10) * v.duration;
          v.currentTime = next;
          resumeAtRef.current = next;
          setCurrent(next);
        }
      }
      bumpControls();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bumpControls, fullscreen, panel, pickSub, screenLocked, activeTracks.length, seekBy, subIndex, toggleFullscreen, togglePlay]);

  const seekFromClientX = useCallback((clientX: number) => {
    const bar = progressRef.current;
    const video = videoRef.current;
    if (!bar || !video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const next = ratio * video.duration;
    video.currentTime = next;
    resumeAtRef.current = next;
    setCurrent(next);
  }, []);

  const hoverFromClientX = useCallback(
    (clientX: number) => {
      const bar = progressRef.current;
      const video = videoRef.current;
      if (!bar || !video) return;
      const total = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
      if (total <= 0) return;
      const rect = bar.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      setHover({ x: ratio * 100, time: ratio * total });
    },
    [duration],
  );

  const onVideoDoubleClick = useCallback(
    (e: ReactMouseEvent<HTMLVideoElement>) => {
      if (screenLocked || zoom > 1) return;
      const video = videoRef.current;
      if (!video) return;
      const rect = video.getBoundingClientRect();
      const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (ratio < 0.35) {
        seekBy(-10);
      } else if (ratio > 0.65) {
        seekBy(10);
      } else {
        toggleFullscreen();
      }
    },
    [screenLocked, seekBy, toggleFullscreen, zoom],
  );

  const handleVideoPointerDown = (e: ReactPointerEvent<HTMLVideoElement>) => {
    if (screenLocked || zoom <= 1) return;
    panDragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: effectivePan.x,
      origY: effectivePan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleVideoPointerMove = (e: ReactPointerEvent<HTMLVideoElement>) => {
    if (!panDragRef.current.active || zoom <= 1) return;
    const shell = shellRef.current;
    const maxOffset = shell ? (shell.clientWidth * (zoom - 1)) / (2 * zoom) : 180;
    const dx = (e.clientX - panDragRef.current.startX) / zoom;
    const dy = (e.clientY - panDragRef.current.startY) / zoom;
    setPan({
      x: Math.max(-maxOffset, Math.min(maxOffset, panDragRef.current.origX + dx)),
      y: Math.max(-maxOffset, Math.min(maxOffset, panDragRef.current.origY + dy)),
    });
  };

  const handleVideoPointerUp = (e: ReactPointerEvent<HTMLVideoElement>) => {
    if (!panDragRef.current.active) return;
    panDragRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const hasSourceQualities = Boolean(qualities && qualities.length > 0 && onQuality);
  const hasHlsLevels = hlsLevels.length > 1;
  const hasQualityTab = hasSourceQualities || hasHlsLevels;

  const tabs = useMemo<TabDef[]>(() => {
    const list: TabDef[] = [{ id: 'audio', label: 'Audio', Icon: Languages }];
    if (hasQualityTab) list.push({ id: 'quality', label: 'Quality', Icon: Monitor });
    list.push({ id: 'subs', label: 'Subtitles', Icon: Captions });
    list.push({ id: 'speed', label: 'Speed', Icon: Gauge });
    list.push({ id: 'display', label: 'Display', Icon: Scaling });
    return list;
  }, [hasQualityTab]);

  const currentTab = panel && tabs.some((t) => t.id === panel) ? panel : tabs[0].id;
  const pct = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;
  const bufPct = duration > 0 ? Math.min(100, (buffered / duration) * 100) : 0;
  const hasAudioGroups = Boolean(audioGroups && audioGroups.length > 0);
  const hasHlsTracks = audioList.length > 0;

  const activeQualityLabel = hasSourceQualities
    ? !quality || quality === 'auto'
      ? 'Auto'
      : `${quality}p`
    : hlsLevelIdx === -1
      ? 'Auto'
      : `${hlsLevels[hlsLevelIdx]?.height || 'HD'}p`;

  const flashStyle: CSSProperties =
    flash && flash.side === 'top'
      ? { left: '50%', top: '18%', transform: 'translate(-50%, -50%)' }
      : { left: flash?.side === 'right' ? '84%' : '16%', top: '50%', transform: 'translate(-50%, -50%)' };

  const videoTransform =
    zoom > 1 ? `scale(${zoom}) translate(${effectivePan.x}px, ${effectivePan.y}px)` : undefined;

  return (
    <div
      ref={shellRef}
      className={`player-shell nf-shell aspect-video select-none ${fullscreen ? 'nf-is-fullscreen' : ''}`}
      onMouseMove={bumpControls}
      onTouchStart={bumpControls}
    >
      <video
        ref={videoRef}
        className={`nf-video h-full w-full ${zoom > 1 && !screenLocked ? 'cursor-grab active:cursor-grabbing' : ''}`}
        style={{
          objectFit: fit,
          filter: brightness !== 1 ? `brightness(${brightness})` : undefined,
          transform: videoTransform,
        }}
        poster={poster}
        playsInline
        preload="auto"
        onClick={() => {
          if (screenLocked) {
            bumpControls();
            return;
          }
          if (zoom <= 1) togglePlay();
        }}
        onDoubleClick={onVideoDoubleClick}
        onPointerDown={handleVideoPointerDown}
        onPointerMove={handleVideoPointerMove}
        onPointerUp={handleVideoPointerUp}
        onPlay={() => {
          userPausedRef.current = false;
          setPlaying(true);
          setLoading(false);
        }}
        onPause={() => {
          setPlaying(false);
        }}
        onEnded={() => {
          setPlaying(false);
          onEnded?.();
        }}
        onWaiting={() => {
          if (!videoRef.current?.paused) setLoading(true);
        }}
        onPlaying={() => setLoading(false)}
        onCanPlay={() => setLoading(false)}
        onTimeUpdate={() => {
          const v = videoRef.current;
          if (!v) return;
          setCurrent(v.currentTime);
          resumeAtRef.current = v.currentTime;
          onProgress?.(v.currentTime, Number.isFinite(v.duration) ? v.duration : 0);
        }}
        onDurationChange={() => setDuration(videoRef.current?.duration ?? 0)}
        onLoadedMetadata={() => setDuration(videoRef.current?.duration ?? 0)}
        onProgress={() => {
          const v = videoRef.current;
          if (!v || v.buffered.length === 0) return;
          setBuffered(v.buffered.end(v.buffered.length - 1));
        }}
        onVolumeChange={() => {
          const v = videoRef.current;
          if (!v) return;
          volRef.current = v.volume;
          mutedRef.current = v.muted;
          setVolume(v.volume);
          setMuted(v.muted);
        }}
      >
        {activeTracks.map((t, i) => (
          <track
            key={`${t.url}-${i}`}
            kind="subtitles"
            label={t.label}
            srcLang={t.lang}
            src={t.blobUrl || (t.url.startsWith('/') ? t.url : `/api/subs?url=${encodeURIComponent(t.url)}`)}
          />
        ))}
      </video>

      {loading ? (
        <div className="pointer-events-none absolute inset-0 z-[2] flex items-center justify-center">
          <span className="nf-spinner" aria-label="Loading" />
        </div>
      ) : null}

      {flash ? (
        <div key={flash.id} className="nf-flash" style={flashStyle}>
          {flash.text}
        </div>
      ) : null}

      {/* Screen Lock Unlock Pill */}
      {screenLocked ? (
        <div className="absolute bottom-6 left-1/2 z-10 -translate-x-1/2">
          <button
            type="button"
            className="flex items-center gap-2 rounded-full border border-white/25 bg-black/75 px-4 py-2 text-[0.78rem] font-semibold text-white backdrop-blur-md shadow-xl hover:bg-black/90"
            onClick={() => {
              setScreenLocked(false);
              bumpControls();
            }}
          >
            <Unlock size={15} /> Screen Locked · Tap to Unlock
          </button>
        </div>
      ) : null}

      {/* Top Overlay */}
      <div
        className="nf-top"
        style={{ opacity: showControls ? 1 : 0, pointerEvents: showControls ? 'auto' : 'none' }}
      >
        {onBack ? (
          <button
            type="button"
            className="nf-round"
            onClick={() => {
              if (fullscreen) {
                toggleFullscreen();
              } else {
                onBack();
              }
            }}
            aria-label={fullscreen ? 'Exit fullscreen' : 'Back'}
          >
            <ChevronLeft size={22} />
          </button>
        ) : null}
        <div className="min-w-0 flex-1">
          {title ? <p className="nf-title">{title}</p> : null}
          {subtitle ? <p className="nf-subtitle">{subtitle}</p> : null}
        </div>
        {zoom > 1 ? (
          <button
            type="button"
            className="nf-round !w-auto px-3 text-[0.72rem] font-semibold"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            {zoom}x · Reset
          </button>
        ) : null}
        <button
          type="button"
          className="nf-round"
          onClick={() => setScreenLocked(true)}
          aria-label="Lock player controls"
          title="Lock screen controls"
        >
          <Lock size={16} />
        </button>
        {onResolve ? (
          <button type="button" className="nf-round" onClick={onResolve} aria-label="Reload streams" title="Reload streams">
            <RefreshCw size={16} />
          </button>
        ) : null}
      </div>

      {/* Center Play & ±10s */}
      <div className={`nf-center ${showControls ? 'is-on' : ''}`} style={{ opacity: showControls ? 1 : 0 }}>
        <button type="button" className="nf-big" onClick={() => seekBy(-10)} aria-label="Back 10 seconds">
          <RotateCcw size={26} />
          <span className="nf-big-num">10</span>
        </button>
        <button
          type="button"
          className="nf-big nf-big-main"
          onClick={togglePlay}
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" className="ml-0.5" />}
        </button>
        <button type="button" className="nf-big" onClick={() => seekBy(10)} aria-label="Forward 10 seconds">
          <RotateCw size={26} />
          <span className="nf-big-num">10</span>
        </button>
      </div>

      {/* Bottom Controls */}
      <div
        className="nf-bottom"
        style={{ opacity: showControls ? 1 : 0, pointerEvents: showControls ? 'auto' : 'none' }}
      >
        <div
          ref={progressRef}
          className="nf-progress"
          role="slider"
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(current)}
          onPointerDown={(e) => {
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            seekFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (draggingRef.current) {
              seekFromClientX(e.clientX);
            } else {
              hoverFromClientX(e.clientX);
            }
          }}
          onPointerUp={(e) => {
            draggingRef.current = false;
            e.currentTarget.releasePointerCapture(e.pointerId);
          }}
          onPointerLeave={() => setHover(null)}
        >
          <div className="nf-progress-track">
            <div className="nf-progress-buffer" style={{ width: `${bufPct}%` }} />
            <div className="nf-progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <span className="nf-progress-thumb" style={{ left: `${pct}%` }} />
          {hover ? (
            <span className="nf-progress-tip" style={{ left: `${hover.x}%` }}>
              {formatTime(hover.time)}
            </span>
          ) : null}
        </div>

        <div className="nf-row">
          <div className="nf-row-left">
            <button type="button" className="nf-ctl" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
            </button>
            <button
              type="button"
              className="nf-ctl"
              aria-label={muted ? 'Unmute' : 'Mute'}
              onClick={() => {
                const v = videoRef.current;
                if (v) {
                  v.muted = !v.muted;
                  mutedRef.current = v.muted;
                }
              }}
            >
              {muted || volume === 0 ? <VolumeX size={18} /> : volume < 0.5 ? <Volume1 size={18} /> : <Volume2 size={18} />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              aria-label="Volume"
              className="nf-range nf-vol nf-hide-sm"
              onChange={(e) => {
                const v = videoRef.current;
                if (!v) return;
                v.volume = Number(e.target.value);
                v.muted = Number(e.target.value) === 0;
                volRef.current = v.volume;
                mutedRef.current = v.muted;
              }}
            />
            <span className="nf-time">
              {formatTime(current)} <span className="text-white/45">/ {formatTime(duration)}</span>
            </span>
          </div>

          <div className="nf-row-right">
            <button
              type="button"
              className={`nf-ctl nf-ctl-wide ${panel === 'audio' ? 'is-on' : ''}`}
              onClick={() => setPanel(panel === 'audio' ? null : 'audio')}
              aria-label="Audio tracks"
            >
              <Languages size={17} />
              <span className="nf-ctl-label">Audio</span>
            </button>

            <button
              type="button"
              className={`nf-ctl nf-ctl-wide ${panel === 'subs' || subIndex >= 0 ? 'is-on' : ''}`}
              onClick={() => setPanel(panel === 'subs' ? null : 'subs')}
              aria-label="Subtitles"
            >
              <Captions size={17} />
              <span className="nf-ctl-label">Subs</span>
            </button>

            {hasQualityTab ? (
              <button
                type="button"
                className={`nf-ctl nf-ctl-wide ${panel === 'quality' ? 'is-on' : ''}`}
                onClick={() => setPanel(panel === 'quality' ? null : 'quality')}
                aria-label="Video quality"
              >
                <Monitor size={17} />
                <span className="nf-ctl-label">{activeQualityLabel}</span>
              </button>
            ) : null}

            <button
              type="button"
              className={`nf-ctl ${panel === 'speed' || panel === 'display' || fit !== 'contain' || zoom > 1 || rate !== 1 ? 'is-on' : ''}`}
              onClick={() => setPanel(panel === 'speed' || panel === 'display' ? null : 'speed')}
              aria-label="Player settings"
              title="Speed, Fit, Zoom & Brightness"
            >
              <Settings2 size={17} />
            </button>

            <button
              type="button"
              className="nf-ctl !bg-white/10 hover:!bg-white/25"
              onClick={toggleFullscreen}
              aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            >
              {fullscreen ? <Minimize size={19} /> : <Maximize size={19} />}
            </button>
          </div>
        </div>
      </div>

      {/* Frosted Glass Settings Drawer: Multi-column matrix on tablet/desktop (Reference Image 2) & tabbed drawer on mobile */}
      {panel && !screenLocked ? (
        <div
          className="nf-panel md:nf-panel-matrix"
          role="dialog"
          aria-label="Playback settings"
        >
          {/* Mobile Tab Header */}
          <div className="nf-panel-head md:hidden">
            <div className="nf-tabs">
              {tabs.map((tab) => {
                const Icon = tab.Icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className={`nf-tab ${currentTab === tab.id ? 'is-on' : ''}`}
                    onClick={() => setPanel(tab.id)}
                  >
                    <Icon size={14} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
            <button type="button" className="nf-x" onClick={() => setPanel(null)} aria-label="Close">
              <X size={16} />
            </button>
          </div>

          {/* Desktop/Tablet Multi-Column Matrix (Quality | Audio | Subtitles | Speed) */}
          <div className="hidden md:flex md:flex-col">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-2.5">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.18em] text-white/75">
                Player Settings
              </span>
              <button type="button" className="nf-x" onClick={() => setPanel(null)} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <div className="grid max-h-[290px] grid-cols-4 divide-x divide-white/[0.07] overflow-y-auto px-2 py-2.5">
              {/* Column 1: Quality */}
              <div className="flex flex-col gap-1 px-2">
                <p className="nf-section-label !mt-0 text-white/80">Quality</p>
                {hasSourceQualities ? (
                  <>
                    <OptionRow
                      label="Auto"
                      active={!quality || quality === 'auto'}
                      onClick={() => {
                        if (quality !== 'auto') {
                          showFlash('Quality: Auto', 'top');
                          onQuality?.('auto');
                        }
                        setPanel(null);
                      }}
                    />
                    {(qualities || []).map((height) => (
                      <OptionRow
                        key={height}
                        label={formatQualityBadge(height)}
                        active={quality === String(height)}
                        onClick={() => {
                          if (quality !== String(height)) {
                            showFlash(`Quality: ${formatQualityBadge(height)}`, 'top');
                            onQuality?.(String(height));
                          }
                          setPanel(null);
                        }}
                      />
                    ))}
                  </>
                ) : hasHlsLevels ? (
                  <>
                    <OptionRow
                      label="Auto (ABR)"
                      active={hlsLevelIdx === -1}
                      onClick={() => pickHlsLevel(-1)}
                    />
                    {hlsLevels
                      .map((lvl, idx) => ({ lvl, idx }))
                      .sort((a, b) => (b.lvl.height || 0) - (a.lvl.height || 0))
                      .map(({ lvl, idx }) => (
                        <OptionRow
                          key={`dlvl-${idx}`}
                          label={lvl.height ? formatQualityBadge(lvl.height) : lvl.name || `Variant ${idx + 1}`}
                          active={hlsLevelIdx === idx}
                          onClick={() => pickHlsLevel(idx)}
                        />
                      ))}
                  </>
                ) : (
                  <OptionRow label="Source Native" active onClick={() => setPanel(null)} />
                )}
              </div>

              {/* Column 2: Audio */}
              <div className="flex flex-col gap-1 px-2">
                <p className="nf-section-label !mt-0 text-white/80">Audio</p>
                {hasAudioGroups
                  ? (audioGroups || []).map((group) => (
                      <OptionRow
                        key={group.key}
                        label={group.label.split(' · ')[0]}
                        hint={group.label.includes(' · ') ? group.label.split(' · ')[1] : undefined}
                        active={group.key === audioKey}
                        onClick={() => {
                          if (group.key !== audioKey) {
                            showFlash('Switching audio…', 'top');
                            onAudioGroup?.(group.key);
                          }
                          setPanel(null);
                        }}
                      />
                    ))
                  : hasHlsTracks
                    ? audioList.map((track, index) => (
                        <OptionRow
                          key={`da-${index}`}
                          label={track.name || track.lang || `Audio ${index + 1}`}
                          active={index === audioIdx}
                          onClick={() => pickHlsAudio(index)}
                        />
                      ))
                    : (
                      <p className="px-2 py-1 text-[0.72rem] text-white/50">Single embedded track</p>
                    )}
              </div>

              {/* Column 3: Subtitles */}
              <div className="flex flex-col gap-1 px-2">
                <p className="nf-section-label !mt-0 text-white/80">Subtitles</p>
                <OptionRow label="Off" active={subIndex === -1} onClick={() => pickSub(-1)} />
                {activeTracks.map((track, index) => (
                  <OptionRow
                    key={`ds-${track.label}-${index}`}
                    label={track.label}
                    active={subIndex === index}
                    onClick={() => pickSub(index)}
                  />
                ))}
                {activeTracks.length === 0 ? (
                  <p className="px-2 py-1 text-[0.72rem] text-white/50">No tracks available</p>
                ) : null}
              </div>

              {/* Column 4: Speed */}
              <div className="flex flex-col gap-1 px-2">
                <p className="nf-section-label !mt-0 text-white/80">Speed</p>
                {RATES.map((value) => (
                  <OptionRow
                    key={`dr-${value}`}
                    label={`${value}x`}
                    active={rate === value}
                    onClick={() => pickRate(value)}
                  />
                ))}
              </div>
            </div>

            {/* Bottom Fit / Zoom / Brightness / PiP Matrix Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-white/[0.025] px-4 py-2.5 text-[0.74rem]">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-white/75">
                  <span>Screen Fit:</span>
                  <select
                    aria-label="Screen fit"
                    value={fit}
                    onChange={(e) => setFitMode(e.target.value as FitMode)}
                    className="rounded-lg border border-white/15 bg-black/60 px-2 py-1 text-[0.74rem] text-white outline-none"
                  >
                    <option value="contain">Fit to Screen (Contain)</option>
                    <option value="cover">Cover</option>
                    <option value="none">Original Size</option>
                  </select>
                </label>

                <label className="flex items-center gap-1.5 text-white/75">
                  <span>Zoom:</span>
                  <select
                    aria-label="Video zoom"
                    value={zoom}
                    onChange={(e) => {
                      const z = Number(e.target.value);
                      setZoom(z);
                      showFlash(`Zoom ${z}x`, 'top');
                    }}
                    className="rounded-lg border border-white/15 bg-black/60 px-2 py-1 text-[0.74rem] text-white outline-none"
                  >
                    {ZOOM_LEVELS.map((z) => (
                      <option key={z} value={z}>
                        {z}x
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 text-white/75">
                  <Sun size={13} className="text-accent-main" />
                  <input
                    type="range"
                    min={0.4}
                    max={1.6}
                    step={0.05}
                    value={brightness}
                    aria-label="Brightness level"
                    className="nf-range w-20"
                    onChange={(e) => setPrefs((prev) => ({ ...prev, brightness: Number(e.target.value) }))}
                  />
                </label>
                {document.pictureInPictureEnabled ? (
                  <button
                    type="button"
                    onClick={() => {
                      togglePip();
                      setPanel(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[0.72rem] font-semibold text-white hover:bg-white/15"
                  >
                    <PictureInPicture2 size={13} /> PiP
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {/* Mobile Compact Tabbed Body */}
          <div className="nf-panel-body md:hidden">
            {currentTab === 'audio' ? (
              <div className="flex flex-col gap-1.5">
                {hasAudioGroups ? (
                  <>
                    <p className="nf-section-label">Available Audio Languages</p>
                    {(audioGroups || []).map((group) => (
                      <OptionRow
                        key={group.key}
                        label={group.label}
                        active={group.key === audioKey}
                        onClick={() => {
                          if (group.key !== audioKey) {
                            showFlash('Switching audio…', 'top');
                            onAudioGroup?.(group.key);
                          }
                          setPanel(null);
                        }}
                      />
                    ))}
                  </>
                ) : null}
                {hasHlsTracks ? (
                  <>
                    <p className="nf-section-label">Stream Audio Tracks</p>
                    {audioList.map((track, index) => (
                      <OptionRow
                        key={`${track.name || track.lang || 'track'}-${index}`}
                        label={track.name || track.lang || `Audio Track ${index + 1}`}
                        hint={track.lang ? track.lang.toUpperCase() : undefined}
                        active={index === audioIdx}
                        onClick={() => pickHlsAudio(index)}
                      />
                    ))}
                  </>
                ) : null}
                {!hasAudioGroups && !hasHlsTracks ? (
                  <p className="nf-empty">Single stereo audio track embedded in this source.</p>
                ) : null}
              </div>
            ) : null}

            {currentTab === 'quality' ? (
              <div className="flex flex-col gap-1.5">
                {hasSourceQualities ? (
                  <>
                    <p className="nf-section-label">Stream Quality</p>
                    <OptionRow
                      label="Auto"
                      hint="Best verified stream up to 1080p"
                      active={!quality || quality === 'auto'}
                      onClick={() => {
                        if (quality !== 'auto') {
                          showFlash('Quality: Auto', 'top');
                          onQuality?.('auto');
                        }
                        setPanel(null);
                      }}
                    />
                    {(qualities || []).map((height) => (
                      <OptionRow
                        key={height}
                        label={formatQualityBadge(height)}
                        active={quality === String(height)}
                        onClick={() => {
                          if (quality !== String(height)) {
                            showFlash(`Quality: ${formatQualityBadge(height)}`, 'top');
                            onQuality?.(String(height));
                          }
                          setPanel(null);
                        }}
                      />
                    ))}
                  </>
                ) : null}

                {hasHlsLevels ? (
                  <>
                    <p className="nf-section-label">HLS Adaptive Renditions</p>
                    <OptionRow
                      label="Auto (ABR)"
                      hint="Adapts dynamically to bandwidth"
                      active={hlsLevelIdx === -1}
                      onClick={() => pickHlsLevel(-1)}
                    />
                    {hlsLevels
                      .map((lvl, idx) => ({ lvl, idx }))
                      .sort((a, b) => (b.lvl.height || 0) - (a.lvl.height || 0))
                      .map(({ lvl, idx }) => (
                        <OptionRow
                          key={`lvl-${idx}`}
                          label={lvl.height ? formatQualityBadge(lvl.height) : lvl.name || `Variant ${idx + 1}`}
                          hint={lvl.bitrate ? `${Math.round(lvl.bitrate / 1000)} kbps` : undefined}
                          active={hlsLevelIdx === idx}
                          onClick={() => pickHlsLevel(idx)}
                        />
                      ))}
                  </>
                ) : null}
              </div>
            ) : null}

            {currentTab === 'subs' ? (
              <div className="flex flex-col gap-1.5">
                <p className="nf-section-label">Subtitles</p>
                <OptionRow label="Off" active={subIndex === -1} onClick={() => pickSub(-1)} />
                {activeTracks.map((track, index) => (
                  <OptionRow
                    key={`${track.label}-${index}`}
                    label={track.label}
                    hint={track.lang.toUpperCase()}
                    active={subIndex === index}
                    onClick={() => pickSub(index)}
                  />
                ))}
                {activeTracks.length === 0 ? (
                  <p className="nf-empty">No subtitle tracks available for this source.</p>
                ) : null}
              </div>
            ) : null}

            {currentTab === 'speed' ? (
              <div className="flex flex-col gap-1.5">
                <p className="nf-section-label">Playback Speed</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {RATES.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`rounded-xl border px-2 py-2 text-[0.76rem] font-semibold transition-colors ${
                        rate === value
                          ? 'border-[#e50914] bg-[#e50914]/25 text-white'
                          : 'border-white/10 bg-white/5 text-text-muted hover:text-white'
                      }`}
                      onClick={() => pickRate(value)}
                    >
                      {value}x
                    </button>
                  ))}
                </div>

                {document.pictureInPictureEnabled ? (
                  <button
                    type="button"
                    className="nf-option mt-2"
                    onClick={() => {
                      togglePip();
                      setPanel(null);
                    }}
                  >
                    <PictureInPicture2 size={16} className="text-[#ff4d5a]" />
                    <span className="text-[0.82rem] font-medium text-white">Picture-in-Picture</span>
                  </button>
                ) : null}
              </div>
            ) : null}

            {currentTab === 'display' ? (
              <div className="flex flex-col gap-2">
                <p className="nf-section-label">Screen Fit</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['contain', 'Fit Screen'],
                      ['cover', 'Cover'],
                      ['none', 'Original'],
                    ] as Array<[FitMode, string]>
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={`rounded-xl border px-2.5 py-2 text-[0.74rem] font-semibold transition-colors ${
                        fit === mode
                          ? 'border-[#e50914] bg-[#e50914]/25 text-white'
                          : 'border-white/10 bg-white/5 text-text-muted hover:text-white'
                      }`}
                      onClick={() => setFitMode(mode)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="mt-1 flex items-center justify-between">
                  <p className="nf-section-label !m-0">Video Zoom</p>
                  <button type="button" className="nf-reset" onClick={cycleFit}>
                    Cycle Fit
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {ZOOM_LEVELS.map((z) => (
                    <button
                      key={z}
                      type="button"
                      className={`rounded-xl border px-2 py-2 text-[0.74rem] font-semibold transition-colors ${
                        zoom === z
                          ? 'border-[#e50914] bg-[#e50914]/25 text-white'
                          : 'border-white/10 bg-white/5 text-text-muted hover:text-white'
                      }`}
                      onClick={() => {
                        setZoom(z);
                        showFlash(`Zoom ${z}x`, 'top');
                      }}
                    >
                      {z}x
                    </button>
                  ))}
                </div>

                <div className="mt-2 rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
                  <div className="flex items-center justify-between text-[0.72rem]">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-white/80">
                      <Sun size={14} className="text-accent-main" /> Brightness
                    </span>
                    <button
                      type="button"
                      className="nf-reset"
                      onClick={() => setPrefs((prev) => ({ ...prev, brightness: 1 }))}
                    >
                      {Math.round(brightness * 100)}% · Reset
                    </button>
                  </div>
                  <input
                    type="range"
                    min={0.4}
                    max={1.6}
                    step={0.05}
                    value={brightness}
                    aria-label="Brightness level"
                    className="nf-range mt-2 w-full"
                    onChange={(e) => {
                      const value = Number(e.target.value);
                      setPrefs((prev) => ({ ...prev, brightness: value }));
                    }}
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
