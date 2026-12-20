export interface LiveStatsSnapshot {
  currentlyWatching: number;
  totalActiveSessions: number;
  totalSessionsStarted: number;
  liveByTitle: Array<{
    mediaType: 'movie' | 'tv';
    mediaId: number;
    title: string;
    poster: string | null;
    activeViewers: number;
  }>;
  mostWatched: Array<{
    mediaType: 'movie' | 'tv';
    mediaId: number;
    title: string;
    poster: string | null;
    views: number;
    activeViewers: number;
  }>;
  popularPlatforms: Array<{
    slug: string;
    visits: number;
    activeNow: number;
  }>;
  measuredAt: number;
}

const SESSION_STORAGE_KEY = 'vk.session.id';

export function getSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (existing) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(SESSION_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `mem-${Date.now().toString(36)}`;
  }
}

export async function sendHeartbeat(payload: {
  mode: 'browsing' | 'watching';
  mediaType?: 'movie' | 'tv';
  mediaId?: number;
  title?: string;
  poster?: string | null;
  platform?: string;
  quality?: string;
  audio?: string;
}): Promise<void> {
  try {
    await fetch('/api/telemetry/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        sessionId: getSessionId(),
        ...payload,
      }),
    });
  } catch {
    // Non-fatal telemetry failure
  }
}

export function trackPlatformVisit(slug: string): void {
  void fetch('/api/telemetry/platform', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({ slug }),
  }).catch(() => undefined);
}

export async function fetchLiveStats(): Promise<LiveStatsSnapshot | null> {
  try {
    const res = await fetch('/api/stats');
    if (!res.ok) return null;
    return (await res.json()) as LiveStatsSnapshot;
  } catch {
    return null;
  }
}
