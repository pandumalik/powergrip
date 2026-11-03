import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { StatCard } from '@/components/ui';

interface MetricCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: LucideIcon;
  /** Short factual line, shown when no subtitle is given. */
  trend?: string;
  /** @deprecated Kept for compatibility; no longer affects styling. */
  trendType?: 'positive' | 'warning' | 'neutral';
  /** @deprecated Kept for compatibility; no longer affects styling. */
  color?: 'emerald' | 'blue' | 'purple' | 'amber';
  /** Renders the tile as a keyboard-reachable button. */
  onClick?: () => void;
  className?: string;
}

/** Thin wrapper over the shared StatCard, kept for existing imports. */
export const MetricCard: React.FC<MetricCardProps> = ({ title, value, subtitle, icon, trend, onClick, className }) => (
  <StatCard label={title} value={value} detail={subtitle ?? trend} icon={icon} onClick={onClick} className={className} />
);
