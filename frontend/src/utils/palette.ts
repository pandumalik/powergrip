type Rgb = [number, number, number];
type Lch = [number, number, number];

const DEFAULT_PRIMARY = '#22c55e';
/** Analogous harmony: both companions sit this far from the primary on the color wheel. */
const HARMONY_DEGREES = 30;

function parseHex(hex: string): Rgb {
  let clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) clean = clean.replace(/./g, '$&$&');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return parseHex(DEFAULT_PRIMARY);
  return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16)) as Rgb;
}

const toLinear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

// OKLCH (lightness, chroma, hue) keeps perceived brightness when the hue turns; HSL does not.
function rgbToLch(rgb: Rgb): Lch {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(a, bb), Math.atan2(bb, a)];
}

function lchToRgb([L, C, h]: Lch): Rgb {
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  // Outside what a screen can show: reduce the chroma, keep hue and lightness.
  if (C > 0.001 && linear.some((v) => v < -0.0005 || v > 1.0005)) return lchToRgb([L, C * 0.97, h]);
  return linear.map((v) => Math.round(fromLinear(Math.min(1, Math.max(0, v))))) as Rgb;
}

const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio between two "r g b" channel strings. */
export function contrast(a: string, b: string): number {
  const [x, y] = [a, b].map((c) => luminance(c.split(' ').map(Number) as Rgb));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Derives every brand color from the primary, as "r g b" channels for the CSS variables in index.css. */
export function brandPalette(primaryHex: string) {
  const rgb = parseHex(primaryHex);
  const [L, C, h] = rgbToLch(rgb);
  const turn = (HARMONY_DEGREES * Math.PI) / 180;
  const css = (lch: Lch) => lchToRgb(lch).join(' ');
  const primary = rgb.join(' ');
  const darkText = contrast(primary, '0 0 0') >= contrast(primary, '255 255 255');

  return {
    primary,
    secondary: css([L, C, h + turn]),
    accent: css([L, C, h - turn]),
    // Hover moves away from the label color, so the label only gets easier to read.
    hover: css([L + (darkText ? 0.05 : -0.05), C, h]),
    onPrimary: darkText ? '0 0 0' : '255 255 255',
    textOnLight: css([0.43, C, h]),
    textOnDark: css([0.8, C, h]),
  };
}
