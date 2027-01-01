import React from 'react';
import { cn } from '@/components/ui';

interface BrandLogoProps {
  logo: string;
  className?: string;
  children: React.ReactNode;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ logo, className, children }) =>
  logo ? <img src={logo} alt="" className={cn('shrink-0 rounded-lg bg-white object-contain p-0.5', className)} /> : <>{children}</>;
