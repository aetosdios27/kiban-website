"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";

// The drafting kit for the Kiban-Ω essay: a framed stage with a plain-English
// lead line, a title block in the library's style, labelled sliders, asides
// for worked examples and engine internals, and two hooks that keep animation
// honest (it pauses off screen and respects reduced motion).

const REDUCED = "(prefers-reduced-motion: reduce)";

function subscribeReduced(change: () => void) {
  const query = matchMedia(REDUCED);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}

/** True when the reader asked the OS for less motion. */
export function useReducedMotion() {
  return useSyncExternalStore(
    subscribeReduced,
    () => matchMedia(REDUCED).matches,
    () => false,
  );
}

/** True while the element is at least partly on screen. */
export function useInView(ref: RefObject<Element | null>) {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watch = new IntersectionObserver(([entry]) =>
      setInView(entry.isIntersecting),
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return inView;
}

/** Calls `tick(dtSeconds)` every animation frame while `active`. */
export function useFrame(active: boolean, tick: (dt: number) => void) {
  const latest = useRef(tick);
  useEffect(() => {
    latest.current = tick;
  });
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      latest.current(dt);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [active]);
}

/**
 * One numbered figure: a plain-English "what you're looking at" line, the
 * stage, its controls, and a title block whose caption reads as prose.
 */
export function Fig({
  n,
  title,
  what,
  caption,
  controls,
  children,
  figRef,
}: {
  n: string;
  title: string;
  what: ReactNode;
  caption: ReactNode;
  controls?: ReactNode;
  children: ReactNode;
  figRef?: RefObject<HTMLElement | null>;
}) {
  return (
    <figure ref={figRef} className="om-fig">
      <p className="om-what">
        <b>What you&apos;re looking at</b>
        <span>{what}</span>
      </p>
      <div className="om-stage">{children}</div>
      {controls && <div className="om-controls">{controls}</div>}
      <figcaption className="lx-block om-cap">
        <b>fig. {n}</b>
        <span>{title}</span>
        <small>{caption}</small>
      </figcaption>
    </figure>
  );
}

/**
 * Low-level engine mechanics, folded away so the main line of the essay
 * stays readable. Systems engineers open it; everyone else can skip it.
 */
export function Engineers({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <details className="om-eng">
      <summary>
        <span>For engineers</span> {title}
      </summary>
      <div>{children}</div>
    </details>
  );
}

/** A small worked example with real numbers, set apart from the prose. */
export function Example({
  title = "Worked example",
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <aside className="om-ex">
      <p className="om-ex-h">{title}</p>
      {children}
    </aside>
  );
}

/** A labelled slider whose readout sits beside its name. */
export function Range({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format = (v) => String(v),
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
}) {
  return (
    <label className="om-range">
      <span>
        {label} <b>{format(value)}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{
          ["--fill" as string]: `${((value - min) / (max - min)) * 100}%`,
        }}
      />
    </label>
  );
}

/** A segmented control: one of several named choices. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (id: T) => void;
}) {
  return (
    <div className="om-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          data-on={o.id === value || undefined}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Formats a microsecond value the way the reports do. */
export function us(value: number) {
  if (value >= 1000)
    return `${(value / 1000).toFixed(value >= 100000 ? 0 : 1)} ms`;
  if (value >= 100) return `${value.toFixed(0)} µs`;
  return `${value.toFixed(2)} µs`;
}

/** Linear map from one interval to another. */
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
