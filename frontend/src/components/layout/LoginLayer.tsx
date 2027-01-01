import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { useTenantConfig } from '@/context/TenantConfigContext';
import { cn } from '@/components/ui';
import { brandPalette } from '@/utils/palette';

const MIN_MS = 850;
const LIFT_MS = 650;
const MAX_MS = 10_000;

const LIFTOFF_MS = 1000;

export const COVER_MS = 440;
export const UNCOVER_MS = 560;

export interface LoginLook {
  theme: string;
  brandCss: string;
  scrollY: number;
  bandBottom: number;
  liftoffMs: number;
}

const measureBand = () =>
  Math.max(0, document.querySelector('[data-login-band]')?.getBoundingClientRect().bottom ?? 0);

export const captureLoginLook = (): LoginLook => ({
  theme: document.documentElement.className,
  brandCss: document.documentElement.style.cssText,
  scrollY: window.scrollY,
  bandBottom: measureBand(),
  liftoffMs: document.querySelector('[data-login-band] canvas') ? LIFTOFF_MS : 0,
});

const BrandMark: React.FC<{ className?: string; children?: React.ReactNode }> = ({ className, children }) => {
  const { sharedConfig } = useTenantConfig();
  return (
    <div
      className={cn(
        'absolute inset-y-0 left-0 w-screen flex flex-col items-center justify-center gap-3 px-6 text-primary-on',
        className,
      )}
    >
      <BrandLogo logo={sharedConfig.branding.logo} className="w-12 h-12">
        <Layers className="w-12 h-12" aria-hidden />
      </BrandLogo>
      <p className="max-w-full truncate text-xl font-semibold">{sharedConfig.appName}</p>
      <div className="relative w-28 h-[3px] mt-1 rounded-full overflow-hidden">{children}</div>
    </div>
  );
};

export const SignOutCurtain: React.FC = () => {
  const { primary, onPrimary } = brandPalette(useTenantConfig().sharedConfig.branding.primaryColor);
  return (
    <div
      aria-hidden
      className="sign-out-curtain fixed inset-0 z-[70] bg-primary"
      style={{ '--color-brand-500': primary, '--on-primary': onPrimary } as React.CSSProperties}
    >
      <BrandMark />
    </div>
  );
};

interface LoginLayerProps {
  leaving: LoginLook | null;
  onDone: () => void;
  entering: boolean;
  children: React.ReactNode;
}

export const LoginLayer: React.FC<LoginLayerProps> = ({ leaving, onDone, entering, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [isLifting, setIsLifting] = useState(false);

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useLayoutEffect(() => {
    if (entering) ref.current!.style.setProperty('--band-bottom', `${measureBand()}px`);
  }, [entering]);

  useLayoutEffect(() => {
    if (!leaving) return;
    ref.current!.style.cssText = `${leaving.brandCss}; --band-bottom: ${leaving.bandBottom}px; --liftoff: ${leaving.liftoffMs}ms`;
    const layer = ref.current!;
    return () => {
      layer.style.cssText = '';
    };
  }, [leaving]);

  useEffect(() => {
    if (!leaving) return;
    const start = performance.now();
    let timer: number | undefined;

    const reveal = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setIsLifting(true);
        timer = window.setTimeout(onDone, LIFT_MS);
      }, Math.max(0, start + leaving.liftoffMs + MIN_MS - performance.now()));
    };
    const check = () => {
      const page = document.getElementById('main-content');
      if (page && !page.querySelector('[data-loading]')) reveal();
    };
    const observer = new MutationObserver(check);
    observer.observe(document.getElementById('root')!, { childList: true, subtree: true });
    timer = window.setTimeout(reveal, MAX_MS);
    check();

    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
      setIsLifting(false);
    };
  }, [leaving, onDone]);

  return (
    <div
      ref={ref}
      inert={!!leaving}
      className={cn(
        leaving && `login-leaving ${leaving.theme}`,
        isLifting && 'login-lifting',
        entering && 'login-entering relative isolate',
      )}
    >
      {(leaving || entering) && <div className="login-wash fixed inset-0 bg-primary" />}
      <div className={cn((leaving || entering) && 'login-form relative')}>
        <div style={leaving ? { marginTop: -leaving.scrollY } : undefined}>{children}</div>
      </div>
      {leaving && (
        <BrandMark className="login-mark">
          <div className="absolute inset-0 bg-current opacity-20" />
          <div className="login-progress relative w-2/5 h-full rounded-full bg-current" />
        </BrandMark>
      )}
      {entering && (
        <div className="login-mark fixed inset-0 pointer-events-none">
          <BrandMark />
        </div>
      )}
    </div>
  );
};
