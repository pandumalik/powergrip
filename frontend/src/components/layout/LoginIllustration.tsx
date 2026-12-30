import React from 'react';

/** Rocket over clouds, drawn from the theme tokens so it follows the brand color. */
export const LoginIllustration: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 320 300" className={className} aria-hidden>
    <g className="fill-white" opacity="0.9">
      <path d="M58 58a15 15 0 0 1 28-7 13 13 0 0 1 19 12 11 11 0 0 1-4 21H60a13 13 0 0 1-2-26z" />
      <path d="M244 234a13 13 0 0 1 25-6 12 12 0 0 1 17 11 10 10 0 0 1-3 19h-38a12 12 0 0 1-1-24z" />
      <path d="M28 216a31 31 0 0 1 44-31 36 36 0 0 1 62 8 25 25 0 0 1 9 47 34 34 0 0 1-52 20 34 34 0 0 1-55-12 21 21 0 0 1-8-32z" />
      <circle cx="58" cy="158" r="5" />
      <circle cx="92" cy="146" r="3.5" />
      <circle cx="168" cy="252" r="5" />
      <circle cx="184" cy="236" r="3" />
    </g>
    <g transform="translate(192 126) rotate(45)">
      <path className="fill-warning" d="M-17 74h34c0 24-9 38-17 50-8-12-17-26-17-50z" />
      <path className="fill-overlay" d="M-32 26-60 62v28l32-18zM32 26l28 36v28L28 72z" />
      <path className="fill-white" d="M0-98c30 28 40 62 40 96 0 28-7 52-16 74h-48c-9-22-16-46-16-74 0-34 10-68 40-96z" />
      <path className="fill-danger" d="M0-98c15 14 25 30 31 46h-62c6-16 16-32 31-46zM-33 46h66c-2 9-5 18-9 26h-48c-4-8-7-17-9-26z" />
      <circle className="fill-overlay" cy="-14" r="19" />
      <circle className="fill-info" cy="-14" r="12" />
    </g>
  </svg>
);
