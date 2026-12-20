import fs from 'node:fs';
import path from 'node:path';

/**
 * Real-time viewer telemetry & aggregated analytics.
 * All counts are strictly derived from real active sessions and observed API interactions.
 * Never fabricates or randomizes viewer numbers.
 */
export class TelemetryStore {
  constructor(dataDir) {
    this.filePath = path.join(dataDir, 'telemetry.json');
    this.sessionTtlMs = 45 * 1000;
    this.sessions = new Map(); // sessionId -> { id, mode, mediaType, mediaId, title, poster, platform, quality, audio, updatedAt }
    this.titleViews = new Map(); // key -> { mediaType, mediaId, title, poster, views, lastViewedAt }
    this.platformClicks = new Map(); // slug -> count
    this.totalSessionsStarted = 0;
    this.snapshotCache = { at: 0, data: null };
    this.listeners = new Set();
    this.dirty = false;

    this.load();
    this.cleanupTimer = setInterval(() => this.prune(), 5000);
    this.cleanupTimer.unref?.();
    this.persistTimer = setInterval(() => this.saveIfDirty(), 15000);
    this.persistTimer.unref?.();
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      this.totalSessionsStarted = Number(raw.totalSessionsStarted || 0);
      if (Array.isArray(raw.titleViews)) {
        for (const item of raw.titleViews) {
          if (item?.key) this.titleViews.set(item.key, item);
        }
      }
      if (raw.platformClicks && typeof raw.platformClicks === 'object') {
        for (const [k, v] of Object.entries(raw.platformClicks)) {
          this.platformClicks.set(k, Number(v || 0));
        }
      }
    } catch {
      // Corrupt or missing telemetry file starts clean.
    }
  }

  saveIfDirty() {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const topTitles = Array.from(this.titleViews.values())
        .sort((a, b) => b.views - a.views)
        .slice(0, 200);
      const payload = {
        totalSessionsStarted: this.totalSessionsStarted,
        titleViews: topTitles,
        platformClicks: Object.fromEntries(this.platformClicks),
        savedAt: Date.now(),
      };
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload));
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal persistence error
    }
  }

  recordHeartbeat(input) {
    const now = Date.now();
    const sessionId = String(input.sessionId || '').slice(0, 64);
    if (!sessionId) return;

    const existing = this.sessions.get(sessionId);
    const mode = input.mode === 'watching' ? 'watching' : 'browsing';
    const mediaType = input.mediaType === 'tv' ? 'tv' : input.mediaType === 'movie' ? 'movie' : null;
    const mediaId = Number.isFinite(Number(input.mediaId)) ? Number(input.mediaId) : null;
    const title = typeof input.title === 'string' ? input.title.slice(0, 120) : '';
    const poster = typeof input.poster === 'string' ? input.poster.slice(0, 120) : null;
    const platform = typeof input.platform === 'string' ? input.platform.slice(0, 40) : '';
    const quality = typeof input.quality === 'string' ? input.quality.slice(0, 20) : '';
    const audio = typeof input.audio === 'string' ? input.audio.slice(0, 40) : '';

    if (!existing) {
      this.totalSessionsStarted += 1;
      this.dirty = true;
    }

    const prevKey = existing?.mediaId ? `${existing.mediaType}:${existing.mediaId}` : '';
    const nextKey = mediaId && mediaType ? `${mediaType}:${mediaId}` : '';

    if (nextKey && nextKey !== prevKey && mode === 'watching') {
      const cur = this.titleViews.get(nextKey) || {
        key: nextKey,
        mediaType,
        mediaId,
        title: title || `Title #${mediaId}`,
        poster,
        views: 0,
        lastViewedAt: now,
      };
      cur.views += 1;
      if (title) cur.title = title;
      if (poster) cur.poster = poster;
      cur.lastViewedAt = now;
      this.titleViews.set(nextKey, cur);
      this.dirty = true;
    }

    if (platform && existing?.platform !== platform) {
      this.platformClicks.set(platform, (this.platformClicks.get(platform) || 0) + 1);
      this.dirty = true;
    }

    this.sessions.set(sessionId, {
      id: sessionId,
      mode,
      mediaType,
      mediaId,
      title,
      poster,
      platform,
      quality,
      audio,
      updatedAt: now,
    });
    this.snapshotCache.at = 0;
  }

  recordPlatformVisit(slug) {
    if (!slug || typeof slug !== 'string') return;
    const clean = slug.slice(0, 40);
    this.platformClicks.set(clean, (this.platformClicks.get(clean) || 0) + 1);
    this.dirty = true;
    this.snapshotCache.at = 0;
  }

  endSession(sessionId) {
    if (!sessionId) return;
    this.sessions.delete(String(sessionId).slice(0, 64));
    this.snapshotCache.at = 0;
  }

  prune() {
    const cutoff = Date.now() - this.sessionTtlMs;
    let changed = false;
    for (const [id, sess] of this.sessions) {
      if (sess.updatedAt < cutoff) {
        this.sessions.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.snapshotCache.at = 0;
      this.broadcast();
    }
  }

  getSnapshot() {
    const now = Date.now();
    if (this.snapshotCache.data && now - this.snapshotCache.at < 1500) {
      return this.snapshotCache.data;
    }

    let currentlyWatching = 0;
    const activeByTitle = new Map();
    const activePlatforms = new Map();

    for (const s of this.sessions.values()) {
      if (s.mode === 'watching') {
        currentlyWatching += 1;
        if (s.mediaId && s.mediaType) {
          const k = `${s.mediaType}:${s.mediaId}`;
          const cur = activeByTitle.get(k) || {
            mediaType: s.mediaType,
            mediaId: s.mediaId,
            title: s.title || `Title #${s.mediaId}`,
            poster: s.poster,
            activeViewers: 0,
          };
          cur.activeViewers += 1;
          activeByTitle.set(k, cur);
        }
      }
      if (s.platform) {
        activePlatforms.set(s.platform, (activePlatforms.get(s.platform) || 0) + 1);
      }
    }

    const mostWatched = Array.from(this.titleViews.values())
      .sort((a, b) => b.views - a.views)
      .slice(0, 8)
      .map((item) => ({
        mediaType: item.mediaType,
        mediaId: item.mediaId,
        title: item.title,
        poster: item.poster,
        views: item.views,
        activeViewers: activeByTitle.get(item.key)?.activeViewers || 0,
      }));

    const popularPlatforms = Array.from(this.platformClicks.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([slug, visits]) => ({
        slug,
        visits,
        activeNow: activePlatforms.get(slug) || 0,
      }));

    const data = {
      currentlyWatching,
      totalActiveSessions: this.sessions.size,
      totalSessionsStarted: this.totalSessionsStarted,
      liveByTitle: Array.from(activeByTitle.values())
        .sort((a, b) => b.activeViewers - a.activeViewers)
        .slice(0, 6),
      mostWatched,
      popularPlatforms,
      measuredAt: now,
    };

    this.snapshotCache = { at: now, data };
    return data;
  }

  subscribe(res) {
    this.listeners.add(res);
  }

  unsubscribe(res) {
    this.listeners.delete(res);
  }

  broadcast() {
    if (this.listeners.size === 0) return;
    const payload = `data: ${JSON.stringify(this.getSnapshot())}\n\n`;
    for (const res of this.listeners) {
      try {
        res.write(payload);
      } catch {
        this.listeners.delete(res);
      }
    }
  }

  close() {
    clearInterval(this.cleanupTimer);
    clearInterval(this.persistTimer);
    this.saveIfDirty();
  }
}
