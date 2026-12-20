import { useEffect, useState } from 'react';
import { BrandLogo } from './BrandLogo';

const INTRO_SEEN_KEY = 'vm.intro.seen';

/**
 * Non-blocking cinematic brand intro (~0.75s, pointer-events-none so user clicks are never swallowed).
 */
export function IntroOverlay() {
  const [visible, setVisible] = useState(() => {
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
      return sessionStorage.getItem(INTRO_SEEN_KEY) !== '1';
    } catch {
      return false;
    }
  });
  const [fading, setFading] = useState(false);

  useEffect(() => {
    if (!visible) return;
    try {
      sessionStorage.setItem(INTRO_SEEN_KEY, '1');
    } catch {
      // ignore
    }
    const t1 = window.setTimeout(() => setFading(true), 450);
    const t2 = window.setTimeout(() => setVisible(false), 750);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-[120] flex flex-col items-center justify-center bg-[#050508] transition-opacity duration-300 ${
        fading ? 'opacity-0' : 'opacity-100'
      }`}
      aria-hidden="true"
    >
      <div
        className="pointer-events-none absolute h-72 w-72 rounded-full blur-[90px]"
        style={{ background: 'radial-gradient(circle, rgba(229,9,20,0.34), rgba(99,102,241,0.14), transparent 70%)' }}
      />
      <div className="relative flex flex-col items-center gap-4 animate-fade-up">
        <div className="scale-110 sm:scale-125">
          <BrandLogo showPowered />
        </div>
        <div className="h-0.5 w-32 overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full w-full origin-left bg-gradient-to-r from-[#e50914] via-[#ff4b5c] to-[#4f7dff]"
            style={{ animation: 'shimmer 0.6s ease-out forwards' }}
          />
        </div>
      </div>
    </div>
  );
}
