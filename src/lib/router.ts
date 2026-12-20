import { useEffect, useState } from 'react';

export interface Route {
  path: string;
  query: URLSearchParams;
  raw: string;
}

const scrollPositions = new Map<string, number>();

function currentRawHash(): string {
  return window.location.hash.replace(/^#/, '') || '/';
}

function parseHash(): Route {
  const raw = currentRawHash();
  const qi = raw.indexOf('?');
  const path = (qi === -1 ? raw : raw.slice(0, qi)) || '/';
  const query = new URLSearchParams(qi === -1 ? '' : raw.slice(qi + 1));
  return { path, query, raw };
}

export function getSavedScroll(raw: string): number | undefined {
  return scrollPositions.get(raw);
}

export function saveCurrentScroll(raw: string): void {
  scrollPositions.set(raw, window.scrollY || 0);
  if (scrollPositions.size > 60) {
    const oldest = scrollPositions.keys().next().value;
    if (oldest !== undefined) scrollPositions.delete(oldest);
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(parseHash);
  useEffect(() => {
    const onScroll = () => {
      scrollPositions.set(currentRawHash(), window.scrollY || 0);
    };
    const onHash = () => setRoute(parseHash());
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('hashchange', onHash);
    };
  }, []);
  return route;
}

export function navigate(to: string): void {
  const normalized = to.startsWith('/') ? to : `/${to}`;
  const current = currentRawHash();
  saveCurrentScroll(current);
  if (current === normalized) return;
  window.location.hash = normalized;
}

export function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  });
  const s = q.toString();
  return s ? `?${s}` : '';
}
