/** PDF tablolarında tek satır sütunlar için: yazının gerçek genişliği ölçülür */
let measureCtx: CanvasRenderingContext2D | null = null;
/** Yazıyı verilen genişliğe (px) sığdırır; sığmazsa sonunu kesip "…" ekler */
export function fitText(text: string, maxW: number, font: string): string {
  if (typeof document === 'undefined') return text;
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text;
  measureCtx.font = font;
  if (measureCtx.measureText(text).width <= maxW) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (measureCtx.measureText(`${text.slice(0, m).trimEnd()}…`).width <= maxW) lo = m; else hi = m - 1; }
  return `${text.slice(0, lo).replace(/[\s.,·]+$/, '')}…`;
}
