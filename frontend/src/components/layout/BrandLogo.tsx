import React from 'react';
import { cn } from '@/components/ui';

interface BrandLogoProps {
  logo: string;
  className?: string;
  /** Shown while the company has no logo. */
  children: React.ReactNode;
}

/** The company's logo on white, so it stays visible on the brand color. The name is always next to it. */
export const BrandLogo: React.FC<BrandLogoProps> = ({ logo, className, children }) =>
  logo ? <img src={logo} alt="" className={cn('shrink-0 rounded-lg bg-white object-contain p-0.5', className)} /> : <>{children}</>;
