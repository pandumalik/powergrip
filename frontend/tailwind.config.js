/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: 'class',
  // Touch screens keep :hover on the last tapped element, which looked like a stuck selection.
  future: { hoverOnlyWhenSupported: true },
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Fira Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"Fira Code"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        brand: {
          500: token('color-brand-500'),
        },
        // Semantic tokens (see src/index.css). Use these instead of slate-*/hex.
        canvas: token('canvas'),
        surface: {
          DEFAULT: token('surface'),
          2: token('surface-2'),
          3: token('surface-3'),
        },
        line: {
          DEFAULT: token('line'),
          strong: token('line-strong'),
        },
        fg: {
          DEFAULT: token('fg'),
          muted: token('fg-muted'),
          subtle: token('fg-subtle'),
        },
        // Filled primary buttons use dark text on the brand color (white on green
        // fails WCAG AA contrast).
        primary: {
          DEFAULT: token('color-brand-500'),
          hover: token('primary-hover'),
          fg: token('primary-fg'),
          on: token('on-primary'),
        },
        success: token('success'),
        warning: token('warning'),
        danger: token('danger'),
        info: token('info'),
        accent: token('accent'),
        ring: token('ring'),
        overlay: token('overlay'),
      },
      borderColor: {
        DEFAULT: token('line'),
      },
      transitionTimingFunction: {
        nav: 'cubic-bezier(0.2, 0, 0, 1)',
      },
      boxShadow: {
        card: '0 1px 2px 0 rgb(0 0 0 / 0.04)',
        overlay: '0 16px 48px -12px rgb(0 0 0 / 0.35)',
      },
    },
  },
  plugins: [],
};
