import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/components/ui';
import rocketPicture from '@/assets/login-rocket.webp';

/** The moving rocket is only worth its download where the illustration is shown large (Tailwind `xl`). */
const MOVING = '(min-width: 1280px) and (prefers-reduced-motion: no-preference)';

/**
 * Rocket over clouds, in moving 3D on large screens. Everywhere else, and until that has loaded, it is a
 * picture of the same scene at 0 seconds: take a new one when the rocket in `rocketScene.ts` changes.
 * The rocket blasts off when `launching` is set. With `arriving` on the first render it rises from behind
 * the lower half of the page.
 */
export const LoginIllustration: React.FC<{ className?: string; launching: boolean; arriving: boolean }> = ({
  className,
  launching,
  arriving,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rocketRef = useRef<{ stop: () => void; play: () => void } | null>(null);
  const arrivesRef = useRef(arriving && window.matchMedia(MOVING).matches);
  // Before an arrival nothing shows: a rocket already in place would spoil it.
  const [isPictureHidden, setIsPictureHidden] = useState(arrivesRef.current);

  useEffect(() => {
    const moving = window.matchMedia(MOVING);
    const stop = () => {
      rocketRef.current?.stop();
      rocketRef.current = null;
    };
    let wanted = false;
    const update = async () => {
      wanted = moving.matches;
      if (!wanted) {
        stop();
        setIsPictureHidden(false);
        return;
      }
      try {
        const { startRocket } = await import('./rocketScene');
        if (!wanted || rocketRef.current || !containerRef.current) return;
        rocketRef.current = startRocket(containerRef.current, arrivesRef.current);
        arrivesRef.current = false;
        setIsPictureHidden(true);
      } catch {
        /* no WebGL, or the download failed: the picture stays */
        setIsPictureHidden(false);
      }
    };
    void update();
    const onChange = () => void update();
    moving.addEventListener('change', onChange);
    return () => {
      wanted = false;
      moving.removeEventListener('change', onChange);
      stop();
    };
  }, []);

  useEffect(() => {
    if (launching) rocketRef.current?.play();
  }, [launching]);

  return (
    <div ref={containerRef} className={cn('relative', className)} aria-hidden>
      <img
        src={rocketPicture}
        width={320}
        height={300}
        alt=""
        className={cn('w-full h-auto', isPictureHidden && 'invisible')}
      />
    </div>
  );
};
