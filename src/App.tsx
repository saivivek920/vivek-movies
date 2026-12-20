import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { BottomNav } from './components/BottomNav';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Header } from './components/Header';
import { IntroOverlay } from './components/IntroOverlay';
import { getSavedScroll, useRoute } from './lib/router';

const loadHome = () => import('./pages/Home').then((m) => ({ default: m.Home }));
const loadBrowse = () => import('./pages/Browse').then((m) => ({ default: m.Browse }));
const loadDetail = () => import('./pages/Detail').then((m) => ({ default: m.Detail }));
const loadWatch = () => import('./pages/Watch').then((m) => ({ default: m.Watch }));
const loadSearch = () => import('./pages/Search').then((m) => ({ default: m.Search }));
const loadLibrary = () => import('./pages/Library').then((m) => ({ default: m.Library }));
const loadLive = () => import('./pages/Live').then((m) => ({ default: m.Live }));
const loadLivePlayer = () => import('./pages/LivePlayer').then((m) => ({ default: m.LivePlayer }));
const loadPlatformCatalog = () =>
  import('./pages/PlatformCatalog').then((m) => ({ default: m.PlatformCatalog }));

const Home = lazy(loadHome);
const Browse = lazy(loadBrowse);
const Detail = lazy(loadDetail);
const Watch = lazy(loadWatch);
const Search = lazy(loadSearch);
const Library = lazy(loadLibrary);
const Live = lazy(loadLive);
const LivePlayer = lazy(loadLivePlayer);
const PlatformCatalog = lazy(loadPlatformCatalog);

function RouteSkeleton() {
  return (
    <div className="page-wrap pt-[calc(var(--header-h)+1.6rem)] pb-12">
      <div className="skeleton h-[38vh] w-full rounded-3xl" />
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="skeleton aspect-[2/3] w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

export default function App() {
  const route = useRoute();
  const seg = route.path.split('/').filter(Boolean).map(decodeURIComponent);
  const lastPopRef = useRef(false);

  useEffect(() => {
    const onPop = () => {
      lastPopRef.current = true;
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Preload critical interactive chunks during idle so navigation never stalls on chunk download
  useEffect(() => {
    const preload = () => {
      void loadDetail();
      void loadPlatformCatalog();
      void loadWatch();
      void loadBrowse();
    };
    const t = window.setTimeout(preload, 600);
    return () => window.clearTimeout(t);
  }, []);

  // Restore scroll position cleanly on Back/Forward; scroll top only on forward transitions
  useEffect(() => {
    const saved = getSavedScroll(route.raw);
    const isBackForward = lastPopRef.current;
    lastPopRef.current = false;

    const raf = window.requestAnimationFrame(() => {
      if (isBackForward && typeof saved === 'number' && saved > 0) {
        window.scrollTo({ top: saved, behavior: 'auto' });
      } else if (!isBackForward) {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [route.raw]);

  let page: ReactNode;
  let navActive = '#/';
  let immersive = false;

  if (seg.length === 0) {
    page = <Home />;
  } else if (seg[0] === 'movie' && seg[1]) {
    page = <Detail key={`movie-${seg[1]}`} type="movie" id={Number(seg[1])} />;
  } else if (seg[0] === 'tv' && seg[1]) {
    page = <Detail key={`tv-${seg[1]}`} type="tv" id={Number(seg[1])} />;
  } else if (seg[0] === 'watch' && (seg[1] === 'movie' || seg[1] === 'tv') && seg[2]) {
    immersive = true;
    page = (
      <Watch
        key={`watch-${seg[1]}-${seg[2]}-${seg[3] ?? ''}-${seg[4] ?? ''}`}
        type={seg[1]}
        id={Number(seg[2])}
        season={seg[3] ? Number(seg[3]) : undefined}
        episode={seg[4] ? Number(seg[4]) : undefined}
      />
    );
  } else if (seg[0] === 'platforms') {
    navActive = '#/platforms';
    page = <PlatformCatalog query={route.query} />;
  } else if (seg[0] === 'platform' && seg[1]) {
    navActive = '#/platforms';
    page = <PlatformCatalog key={`plat-${seg[1]}`} slug={seg[1]} query={route.query} />;
  } else if (seg[0] === 'live' && seg[1]) {
    immersive = true;
    page = <LivePlayer key={`live-${seg[1]}`} id={seg[1]} />;
  } else if (seg[0] === 'live') {
    navActive = '#/live';
    page = <Live query={route.query} />;
  } else if (seg[0] === 'browse') {
    navActive = '#/browse';
    page = <Browse query={route.query} />;
  } else if (seg[0] === 'search') {
    navActive = '#/search';
    page = <Search query={route.query} />;
  } else if (seg[0] === 'library') {
    navActive = '#/library';
    page = <Library />;
  } else {
    page = (
      <div className="page-wrap flex min-h-[70vh] flex-col items-center justify-center gap-3 pt-24 text-center">
        <p className="fs-heading text-white">Page not found</p>
        <a href="#/" className="btn btn-primary">
          Back to Home
        </a>
      </div>
    );
  }

  return (
    <div className="tv-focus min-h-screen">
      <IntroOverlay />
      <Header currentPath={route.path} currentQuery={route.query.toString()} />
      <ErrorBoundary>
        <Suspense fallback={<RouteSkeleton />}>
          <main className={immersive ? '' : 'with-bottom-nav lg:pb-0'}>{page}</main>
        </Suspense>
      </ErrorBoundary>
      {!immersive ? <BottomNav active={navActive} /> : null}
    </div>
  );
}
