/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Fira Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"Fira Code"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        brand: {
          50: token('color-brand-50'),
          100: token('color-brand-100'),
          200: token('color-brand-200'),
          300: token('color-brand-300'),
          400: token('color-brand-400'),
          500: token('color-brand-500'),
          600: token('color-brand-600'),
          700: token('color-brand-700'),
          800: token('color-brand-800'),
          900: token('color-brand-900'),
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
          hover: token('color-brand-600'),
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
      boxShadow: {
        card: '0 1px 2px 0 rgb(0 0 0 / 0.04)',
        overlay: '0 16px 48px -12px rgb(0 0 0 / 0.35)',
      },
    },
  },
  plugins: [],
};
