import { useEffect, useState } from 'react';
import type { MediaType } from './tmdb';

export interface StoredItem {
  id: number;
  media_type: MediaType;
  title: string;
  poster: string | null;
  backdrop: string | null;
  year: string;
  rating: number;
  lang?: string;
}

export interface ProgressEntry {
  pos: number;
  dur: number;
  updated: number;
  completed?: boolean;
  item: StoredItem;
  season?: number;
  episode?: number;
}

export interface UserProfile {
  username: string;
  displayName: string;
  preferredLang: string;
}

const LIST_KEY = 'vk.list.v1';
const PROGRESS_KEY = 'vk.progress.v1';
const HISTORY_KEY = 'vk.history.v1';
const SEARCH_KEY = 'vk.searches.v1';
const LANG_KEY = 'vk.lang.v1';
const USER_KEY = 'vk.user.v1';
const STORAGE_EVENT = 'vk:storage';

let syncTimer: number | undefined;
let eventTimer: number | undefined;
const memCache = new Map<string, unknown>();

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key) memCache.delete(e.key);
    else memCache.clear();
  });
}

function readJson<T>(key: string, fallback: T): T {
  if (memCache.has(key)) return memCache.get(key) as T;
  try {
    const raw = localStorage.getItem(key);
    const val = raw ? (JSON.parse(raw) as T) : fallback;
    memCache.set(key, val);
    return val;
  } catch {
    return fallback;
  }
}

function notifySubscribers(): void {
  if (eventTimer) return;
  eventTimer = window.setTimeout(() => {
    eventTimer = undefined;
    window.dispatchEvent(new Event(STORAGE_EVENT));
  }, 0);
}

function scheduleServerSync(): void {
  const user = readJson<UserProfile | null>(USER_KEY, null);
  if (!user) return;
  window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => {
    void fetch('/api/auth/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        watchlist: watchlist.all(),
        progress: progress.all(),
        history: history.all(),
        preferredLang: langPreference.get(),
      }),
    }).catch(() => undefined);
  }, 1000);
}

function writeJson(key: string, value: unknown, triggerSync = true, silent = false): void {
  memCache.set(key, value);
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable or quota exceeded
  }
  if (!silent) notifySubscribers();
  if (triggerSync) scheduleServerSync();
}

export function toStored(it: StoredItem): StoredItem {
  return {
    id: it.id,
    media_type: it.media_type,
    title: it.title,
    poster: it.poster,
    backdrop: it.backdrop,
    year: it.year,
    rating: it.rating,
    lang: it.lang,
  };
}

export const watchlist = {
  all(): StoredItem[] {
    return readJson<StoredItem[]>(LIST_KEY, []);
  },
  has(id: number, media_type: MediaType): boolean {
    return this.all().some((i) => i.id === id && i.media_type === media_type);
  },
  toggle(item: StoredItem): boolean {
    const list = [...this.all()];
    const idx = list.findIndex((i) => i.id === item.id && i.media_type === item.media_type);
    if (idx >= 0) {
      list.splice(idx, 1);
      writeJson(LIST_KEY, list);
      return false;
    }
    list.unshift(toStored(item));
    writeJson(LIST_KEY, list.slice(0, 200));
    return true;
  },
  remove(id: number, media_type: MediaType): void {
    writeJson(
      LIST_KEY,
      this.all().filter((i) => !(i.id === id && i.media_type === media_type)),
    );
  },
};

function progressKey(media_type: MediaType, id: number, season?: number, episode?: number): string {
  return media_type === 'tv' && season != null ? `tv:${id}:${season}:${episode ?? 1}` : `${media_type}:${id}`;
}

export const progress = {
  all(): Record<string, ProgressEntry> {
    return readJson<Record<string, ProgressEntry>>(PROGRESS_KEY, {});
  },
  get(media_type: MediaType, id: number, season?: number, episode?: number): ProgressEntry | undefined {
    return this.all()[progressKey(media_type, id, season, episode)];
  },
  save(
    item: StoredItem,
    pos: number,
    dur: number,
    season?: number,
    episode?: number,
  ): void {
    const all = { ...this.all() };
    const completed = dur > 30 && pos >= dur - 25;
    all[progressKey(item.media_type, item.id, season, episode)] = {
      pos,
      dur,
      updated: Date.now(),
      completed,
      item: toStored(item),
      season,
      episode,
    };
    const capped = Object.entries(all)
      .sort((a, b) => b[1].updated - a[1].updated)
      .slice(0, 50);
    // Silent during playback ticks so unrelated components don't re-render every 4s
    writeJson(PROGRESS_KEY, Object.fromEntries(capped), true, true);
  },
  remove(media_type: MediaType, id: number, season?: number, episode?: number): void {
    const all = { ...this.all() };
    delete all[progressKey(media_type, id, season, episode)];
    writeJson(PROGRESS_KEY, all);
  },
  list(): ProgressEntry[] {
    return Object.values(this.all()).sort((a, b) => b.updated - a.updated);
  },
};

export const history = {
  all(): Array<StoredItem & { viewed: number }> {
    return readJson<Array<StoredItem & { viewed: number }>>(HISTORY_KEY, []);
  },
  push(item: StoredItem): void {
    const cur = this.all();
    // Skip write if same top item was just recorded < 10s ago
    if (cur[0]?.id === item.id && cur[0]?.media_type === item.media_type && Date.now() - cur[0].viewed < 10000) {
      return;
    }
    const list = cur.filter((i) => !(i.id === item.id && i.media_type === item.media_type));
    list.unshift({ ...toStored(item), viewed: Date.now() });
    writeJson(HISTORY_KEY, list.slice(0, 80), true, true);
  },
  remove(id: number, media_type: MediaType): void {
    writeJson(
      HISTORY_KEY,
      this.all().filter((i) => !(i.id === id && i.media_type === media_type)),
    );
  },
  clear(): void {
    writeJson(HISTORY_KEY, []);
  },
};

export const recentSearches = {
  all(): string[] {
    return readJson<string[]>(SEARCH_KEY, []);
  },
  push(term: string): void {
    const q = term.trim();
    if (!q) return;
    const list = this.all().filter((t) => t.toLowerCase() !== q.toLowerCase());
    list.unshift(q);
    writeJson(SEARCH_KEY, list.slice(0, 12), false);
  },
  clear(): void {
    writeJson(SEARCH_KEY, [], false);
  },
};

export const langPreference = {
  get(): string {
    return readJson<string>(LANG_KEY, '');
  },
  set(code: string): void {
    writeJson(LANG_KEY, code);
  },
};

export const authSession = {
  current(): UserProfile | null {
    return readJson<UserProfile | null>(USER_KEY, null);
  },
  async hydrate(): Promise<UserProfile | null> {
    try {
      const res = await fetch('/api/auth/me');
      if (!res.ok) return this.current();
      const data = (await res.json()) as {
        user: (UserProfile & { watchlist?: StoredItem[]; progress?: Record<string, ProgressEntry>; history?: Array<StoredItem & { viewed: number }> }) | null;
      };
      if (!data.user) {
        if (this.current() !== null) writeJson(USER_KEY, null, false);
        return null;
      }
      mergeServerState(data.user);
      return {
        username: data.user.username,
        displayName: data.user.displayName,
        preferredLang: data.user.preferredLang || '',
      };
    } catch {
      return this.current();
    }
  },
  async login(username: string, passcode: string): Promise<{ ok: boolean; error?: string; user?: UserProfile }> {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username,
        passcode,
        preferredLang: langPreference.get(),
      }),
    });
    const data = (await res.json()) as {
      error?: string;
      user?: UserProfile & { watchlist?: StoredItem[]; progress?: Record<string, ProgressEntry>; history?: Array<StoredItem & { viewed: number }> };
    };
    if (!res.ok || !data.user) {
      return { ok: false, error: data.error || 'Sign in failed' };
    }
    mergeServerState(data.user);
    scheduleServerSync();
    return {
      ok: true,
      user: {
        username: data.user.username,
        displayName: data.user.displayName,
        preferredLang: data.user.preferredLang || '',
      },
    };
  },
  async logout(): Promise<void> {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    writeJson(USER_KEY, null, false);
  },
};

function mergeServerState(serverUser: {
  username: string;
  displayName: string;
  preferredLang?: string;
  watchlist?: StoredItem[];
  progress?: Record<string, ProgressEntry>;
  history?: Array<StoredItem & { viewed: number }>;
}): void {
  writeJson(
    USER_KEY,
    {
      username: serverUser.username,
      displayName: serverUser.displayName,
      preferredLang: serverUser.preferredLang || '',
    },
    false,
    true,
  );
  if (Array.isArray(serverUser.watchlist) && serverUser.watchlist.length > 0) {
    const local = watchlist.all();
    const merged = [...local];
    serverUser.watchlist.forEach((it) => {
      if (!merged.some((x) => x.id === it.id && x.media_type === it.media_type)) {
        merged.push(it);
      }
    });
    writeJson(LIST_KEY, merged.slice(0, 200), false, true);
  }
  if (serverUser.progress && typeof serverUser.progress === 'object') {
    const local = progress.all();
    const merged = { ...serverUser.progress, ...local };
    Object.entries(serverUser.progress).forEach(([k, v]) => {
      if (!local[k] || v.updated > local[k].updated) merged[k] = v;
    });
    writeJson(PROGRESS_KEY, merged, false, true);
  }
  if (Array.isArray(serverUser.history) && serverUser.history.length > 0) {
    const local = history.all();
    const merged = [...local];
    serverUser.history.forEach((it) => {
      if (!merged.some((x) => x.id === it.id && x.media_type === it.media_type)) {
        merged.push(it);
      }
    });
    merged.sort((a, b) => b.viewed - a.viewed);
    writeJson(HISTORY_KEY, merged.slice(0, 80), false, true);
  }
  if (serverUser.preferredLang && !langPreference.get()) {
    writeJson(LANG_KEY, serverUser.preferredLang, false, true);
  }
  notifySubscribers();
}

export function useStorageTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener(STORAGE_EVENT, on);
    return () => window.removeEventListener(STORAGE_EVENT, on);
  }, []);
  return tick;
}
