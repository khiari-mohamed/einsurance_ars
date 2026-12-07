import { useEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from './useReducedMotion';

interface Shape {
  prefix: string;
  suffix: string;
  decimals: number;
  decimalSep: string;
  groupSep: string;
  value: number;
}

// First numeric token in a string, allowing grouping separators: "1 234 567,890 TND", "12.3%", "5 j"
const NUMBER_TOKEN = /-?\d+(?:[\u202f\u00a0 .,]\d+)*/;

function parseShape(text: string): Shape | null {
  const m = NUMBER_TOKEN.exec(text);
  if (!m) return null;

  const token = m[0];
  const negative = token.startsWith('-');
  const body = negative ? token.slice(1) : token;
  const seps = body.match(/[\u202f\u00a0 .,]/g) ?? [];

  let decimalSep = '';
  if (seps.length > 0) {
    const last = seps[seps.length - 1];
    const digitsAfterLast = body.length - 1 - body.lastIndexOf(last);
    const otherSepKinds = new Set(seps.filter((s) => s !== last));
    // "1 234,567" / "1,234.5" -> last separator is the decimal one; "1,234" / "1 234" -> grouping
    if ((last === '.' || last === ',') && (digitsAfterLast !== 3 || otherSepKinds.size > 0)) {
      decimalSep = last;
    }
  }
  const groupSep = seps.find((s) => s !== decimalSep) ?? '';

  const cut = decimalSep ? body.lastIndexOf(decimalSep) : -1;
  const intPart = cut >= 0 ? body.slice(0, cut) : body;
  const decPart = cut >= 0 ? body.slice(cut + 1) : '';
  if (/[^\d]/.test(decPart)) return null;

  const value = Number(intPart.replace(/[^\d]/g, '') + (decPart ? `.${decPart}` : '')) * (negative ? -1 : 1);
  if (!Number.isFinite(value)) return null;

  return {
    prefix: text.slice(0, m.index),
    suffix: text.slice(m.index + token.length),
    decimals: decPart.length,
    decimalSep,
    groupSep,
    value,
  };
}

function format(n: number, s: Shape): string {
  const fixed = Math.abs(n).toFixed(s.decimals);
  const [intRaw, dec] = fixed.split('.');
  const int = s.groupSep ? intRaw.replace(/\B(?=(\d{3})+(?!\d))/g, s.groupSep) : intRaw;
  const sign = n < 0 && Number(fixed) !== 0 ? '-' : '';
  return `${s.prefix}${sign}${int}${dec ? s.decimalSep + dec : ''}${s.suffix}`;
}

interface AnimatedValueProps {
  /** Already-formatted text ("1 234,500 TND", "12.3%") or a plain number. */
  value: string | number;
  /** Count-up duration in ms. */
  duration?: number;
  className?: string;
}

/**
 * Counts a formatted figure up to its value, keeping the original formatting
 * (grouping, decimals, currency/unit). Falls back to plain text when the value
 * has no number in it, or when the user prefers reduced motion. The final frame
 * is always the exact original string.
 */
export default function AnimatedValue({ value, duration = 900, className }: AnimatedValueProps) {
  const text = typeof value === 'number' ? String(value) : value;
  const reduced = useReducedMotion();
  const shape = useMemo(() => parseShape(text), [text]);
  const fromRef = useRef<number>(0);
  const [display, setDisplay] = useState<string>(() => (shape && !reduced ? format(0, shape) : text));

  useEffect(() => {
    if (!shape || reduced) {
      setDisplay(text);
      return;
    }
    const from = fromRef.current;
    const to = shape.value;
    if (from === to) {
      setDisplay(text);
      return;
    }

    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3); // easeOutCubic
      if (p < 1) {
        const current = from + (to - from) * eased;
        fromRef.current = current;
        setDisplay(format(current, shape));
        raf = requestAnimationFrame(tick);
      } else {
        fromRef.current = to;
        setDisplay(text);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, shape, reduced, duration]);

  return <span className={className}>{display}</span>;
}
