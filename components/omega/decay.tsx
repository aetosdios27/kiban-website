"use client";

import { useId, useRef, useState } from "react";
import { DECAY } from "@/lib/omega/data";
import {
  Fig,
  Range,
  Segments,
  useFrame,
  useInView,
  useReducedMotion,
} from "./kit";

// fig. Ω2: why a decaying top-10 never has to be re-sorted. Two views of the
// same nine memories. Halving view: every score shrinks, but the ratio of any
// two scores stays fixed, so the order cannot change. Log view: the engine's
// trick for storing that fixed ratio as one static number. In log space every
// score falls by the same λt, so the order fixed at write time by
// r = ln s₀ + λt₀ is the order at every t.

const T_MAX = 60;
const MEMS = [
  { id: "m1", s0: 9.0, t0: 0, own: 1.8 },
  { id: "m2", s0: 4.0, t0: 4, own: 0.5 },
  { id: "m3", s0: 6.5, t0: 10, own: 1.3 },
  { id: "m4", s0: 2.5, t0: 14, own: 0.35 },
  { id: "m5", s0: 8.0, t0: 20, own: 1.6 },
  { id: "m6", s0: 3.5, t0: 27, own: 0.7 },
  { id: "m7", s0: 5.0, t0: 33, own: 1.1 },
  { id: "m8", s0: 1.8, t0: 40, own: 0.4 },
  { id: "m9", s0: 7.0, t0: 46, own: 1.5 },
];
const COLORS = [
  "var(--primary)",
  "var(--dither-color-blue)",
  "var(--dither-color-pink)",
  "var(--dither-color-green)",
  "var(--dither-color-orange)",
  "var(--dither-color-purple)",
  "#f5f5f5",
  "var(--dither-color-red)",
  "var(--dither-color-grey)",
];

type Mode = "shared" | "own";
type View = "halving" | "log";

// Left plot: score in linear space.
const L = { x0: 46, x1: 470, y0: 330, y1: 56, sMax: 10 };
// Right plot: log score, one column per memory in rank-key order.
const R = { x0: 560, x1: 990, y0: 330, y1: 56 };

export function DecayProof() {
  const [t, setT] = useState(24);
  const [lambda, setLambda] = useState(0.08);
  const [mode, setMode] = useState<Mode>("shared");
  const [view, setView] = useState<View>("halving");
  const [hover, setHover] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const clip = useId().replace(/:/g, "");
  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref);
  const reduced = useReducedMotion();

  useFrame(playing && inView, (dt) => {
    const next = t + dt * 7;
    setT(Math.min(T_MAX, next));
    if (next >= T_MAX) setPlaying(false);
  });

  const lam = (i: number) =>
    mode === "shared" ? lambda : lambda * MEMS[i].own;
  // RankKey, with t_base = 0: r = ln s₀ + λ t₀. Fixed at write time.
  const rank = (i: number) => Math.log(MEMS[i].s0) + lam(i) * MEMS[i].t0;
  const logScore = (i: number, at: number) => rank(i) - lam(i) * at;
  const score = (i: number, at: number) => Math.exp(logScore(i, at));
  const born = (i: number) => MEMS[i].t0 <= t;

  const order = MEMS.map((_, i) => i)
    .filter(born)
    .sort((a, b) => logScore(b, t) - logScore(a, t));
  const byKey = MEMS.map((_, i) => i).sort((a, b) => rank(b) - rank(a));

  // Lines in log space cross at most once, so a pair has swapped iff its sign
  // differs between the later birth and now.
  let swaps = 0;
  for (let i = 0; i < MEMS.length; i++)
    for (let j = i + 1; j < MEMS.length; j++) {
      if (!born(i) || !born(j)) continue;
      const from = Math.max(MEMS[i].t0, MEMS[j].t0);
      const before = logScore(i, from) - logScore(j, from);
      const now = logScore(i, t) - logScore(j, t);
      if (Math.sign(before) !== Math.sign(now)) swaps++;
    }

  const lx = (at: number) => L.x0 + (at / T_MAX) * (L.x1 - L.x0);
  const ly = (s: number) =>
    L.y0 - (Math.min(s, L.sMax) / L.sMax) * (L.y0 - L.y1);

  // Log axis spans every rank key and every value reachable by T_MAX.
  const all = MEMS.flatMap((_, i) => [
    rank(i),
    logScore(i, T_MAX),
    logScore(i, MEMS[i].t0),
  ]);
  const hi = Math.max(...all) + 0.4;
  const lo = Math.min(...all) - 0.4;
  const ry = (v: number) => R.y1 + ((hi - v) / (hi - lo)) * (R.y0 - R.y1);
  const col = (k: number) =>
    R.x0 + 24 + k * ((R.x1 - R.x0 - 48) / (MEMS.length - 1));

  const focus = hover ?? order[0] ?? 0;
  const f = MEMS[focus];

  // Halving view: rows in current score order, unborn memories last.
  const rows = [
    ...order,
    ...byKey.filter((i) => !born(i)).sort((a, b) => MEMS[a].t0 - MEMS[b].t0),
  ];
  const leader = order[0];
  const ratio = (i: number) =>
    leader === undefined ? 0 : score(i, t) / score(leader, t);
  const halfLife = Math.LN2 / lambda;
  const halvings = t / halfLife;
  const H = { name: 0, x0: 110, x1: 500, r0: 610, r1: 940 };
  const rowY = (k: number) => 52 + k * 33;

  return (
    <Fig
      figRef={ref}
      n="Ω2"
      title="time-invariant decay: the order is decided at write time"
      what={
        view === "halving" ? (
          <>
            Nine memories, each written at a different time with a different
            starting importance. Every score keeps shrinking (left bars). On the
            right, each score is shown as a fraction of the current leader. Drag
            time or press play: the left bars all shrink, the right bars stay
            still, and the order never changes. Then try <i>λ per memory</i> to
            see what breaks it.
          </>
        ) : (
          <>
            The same nine memories. Left: each score over time, fading as a
            curve. Right: the logarithm of each score, which turns
            &ldquo;shrinks by the same fraction&rdquo; into &ldquo;slides down
            by the same amount&rdquo;. Every arrow is the same length, so the
            columns, sorted once at write time, are still sorted now.
          </>
        )
      }
      caption={
        <>
          Halving view: a score&apos;s share of the leader is fixed from the
          moment both exist, so sorting once is enough. Log view: the same fact
          as the engine stores it. The fixed part, ln s₀ + λt₀ (the RankKey), is
          written once; the part that changes, −λt, is the same for everyone.
          The engine&apos;s top-10 structure keeps the ten largest RankKeys and
          reads them back in {DECAY.w4[0]} µs (median, W4).
        </>
      }
      controls={
        <>
          <Range
            label="time t"
            value={t}
            min={0}
            max={T_MAX}
            step={0.1}
            onChange={(v) => {
              setPlaying(false);
              setT(v);
            }}
            format={(v) => v.toFixed(1)}
          />
          <Range
            label="decay rate λ"
            value={lambda}
            min={0.02}
            max={0.2}
            step={0.005}
            onChange={setLambda}
            format={(v) => v.toFixed(3)}
          />
          <button
            type="button"
            className="om-btn om-btn-hot"
            disabled={reduced}
            onClick={() => {
              if (!playing && t >= T_MAX) setT(0);
              setPlaying((p) => !p);
            }}
          >
            {playing ? "pause" : "play time"}
          </button>
          <Segments
            label="view"
            value={view}
            onChange={(v) => {
              setView(v);
              setHover(null);
            }}
            options={[
              { id: "halving", label: "halving view" },
              { id: "log", label: "log view (what the engine stores)" },
            ]}
          />
          <Segments
            label="decay rate per memory"
            value={mode}
            onChange={setMode}
            options={[
              { id: "shared", label: "one λ per agent" },
              { id: "own", label: "λ per memory (breaks it)" },
            ]}
          />
        </>
      }
    >
      {view === "halving" ? (
        <div
          className="om-eq"
          aria-label="score now equals starting importance times one half to the power of time since written over half-life"
        >
          <span>
            <span>s(t)</span>
            <small>score now</small>
          </span>
          <span>
            <span>=</span>
          </span>
          <span className="om-eq-key">
            <span>s₀</span>
            <small>starting importance</small>
          </span>
          <span>
            <span>×</span>
          </span>
          <span className="om-eq-shift">
            <span>
              ½<sup>(t−t₀)/h</sup>
            </span>
            <small>
              halve once per half-life h = ln 2 / λ ={" "}
              {mode === "shared" ? halfLife.toFixed(1) : "varies"}
            </small>
          </span>
        </div>
      ) : (
        <div
          className="om-eq"
          aria-label="ln of s zero times e to the minus lambda t minus t zero equals ln s zero plus lambda t zero, minus lambda t"
        >
          <span>
            <span>
              ln(s₀·e<sup>−λ(t−t₀)</sup>)
            </span>
            <small>log of the decayed score</small>
          </span>
          <span>
            <span>=</span>
          </span>
          <span className="om-eq-key">
            <span>(ln s₀ + λt₀)</span>
            <small>RankKey · written once</small>
          </span>
          <span className="om-eq-shift">
            <span>− λt</span>
            <small>
              {mode === "shared"
                ? "same for every memory"
                : "different per memory"}
            </small>
          </span>
        </div>
      )}
      {view === "halving" ? (
        <svg
          viewBox="0 0 1000 420"
          className="om-svg"
          role="img"
          aria-label="Current scores shrinking, and each score as a fraction of the leader staying fixed"
        >
          <text x={H.x0} y={24} className="om-h">
            score now · shrinks as time passes
          </text>
          <text x={H.r0} y={24} className="om-h">
            share of the leader · stays put
          </text>
          {rows.map((i, k) => {
            const y = rowY(k);
            const alive = born(i);
            const dim = hover !== null && hover !== i;
            const s = alive ? score(i, t) : 0;
            const r = alive ? ratio(i) : 0;
            return (
              <g
                key={MEMS[i].id}
                opacity={dim ? 0.25 : alive ? 1 : 0.5}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              >
                <rect
                  x={0}
                  y={y - 4}
                  width={1000}
                  height={30}
                  className="om-hit-box"
                />
                <text x={H.name} y={y + 15} className="om-t-hi">
                  {alive ? `#${k + 1}` : "··"} {MEMS[i].id}
                </text>
                {alive ? (
                  <>
                    <rect
                      x={H.x0}
                      y={y}
                      width={Math.max(1, (s / L.sMax) * (H.x1 - H.x0))}
                      height={20}
                      fill={COLORS[i]}
                    />
                    <text
                      x={H.x0 + (s / L.sMax) * (H.x1 - H.x0) + 8}
                      y={y + 15}
                      className="om-t"
                    >
                      {s.toFixed(2)}
                    </text>
                    <rect
                      x={H.r0}
                      y={y}
                      width={Math.max(1, r * (H.r1 - H.r0))}
                      height={20}
                      fill={COLORS[i]}
                      opacity={0.85}
                    />
                    <text
                      x={H.r0 + r * (H.r1 - H.r0) + 8}
                      y={y + 15}
                      className={k === 0 ? "om-t-y" : "om-t"}
                    >
                      {k === 0 ? "leader" : `${(r * 100).toFixed(1)}%`}
                    </text>
                  </>
                ) : (
                  <text x={H.x0} y={y + 15} className="om-t-s">
                    not written yet · arrives at t = {MEMS[i].t0}
                  </text>
                )}
              </g>
            );
          })}
          <text x={H.x0} y={362} className="om-t">
            {mode === "shared"
              ? `t = ${t.toFixed(1)} · every score has halved ${halvings.toFixed(2)} times since t = 0 (half-life ${halfLife.toFixed(1)})`
              : `t = ${t.toFixed(1)} · each memory halves at its own pace, so shares drift and rows swap`}
          </text>

          {/* Rank list */}
          <text x={L.x0} y={392} className="om-t">
            top-10 now
          </text>
          {order.slice(0, 10).map((i, k) => (
            <text
              key={MEMS[i].id}
              x={L.x0 + 104 + k * 38}
              y={392}
              className="om-t-hi"
              style={{ fill: COLORS[i] }}
            >
              {MEMS[i].id}
            </text>
          ))}
          <text x={L.x0} y={412} className={swaps ? "om-t-r" : "om-t-y"}>
            {swaps
              ? `${swaps} rank swap${swaps > 1 ? "s" : ""} since birth: a stored order would be wrong`
              : "rank swaps since birth: 0. the order on disk is the order now"}
          </text>
        </svg>
      ) : (
        <svg
          viewBox="0 0 1000 420"
          className="om-svg"
          role="img"
          aria-label="Decaying scores on linear and log axes"
        >
          <defs>
            <clipPath id={`${clip}-past`}>
              <rect x={0} y={0} width={lx(t)} height={420} />
            </clipPath>
          </defs>

          {/* Left: linear */}
          <text x={L.x0} y={22} className="om-h">
            score s(t), linear
          </text>
          <line x1={L.x0} x2={L.x1} y1={L.y0} y2={L.y0} className="om-axis" />
          <line x1={L.x0} x2={L.x0} y1={L.y0} y2={L.y1} className="om-axis" />
          {[0, 2, 4, 6, 8, 10].map((s) => (
            <text
              key={s}
              x={L.x0 - 8}
              y={ly(s) + 4}
              textAnchor="end"
              className="om-t-s"
            >
              {s}
            </text>
          ))}
          {[0, 15, 30, 45, 60].map((at) => (
            <text
              key={at}
              x={lx(at)}
              y={L.y0 + 18}
              textAnchor="middle"
              className="om-t-s"
            >
              {at}
            </text>
          ))}
          <text x={L.x1} y={L.y0 + 36} textAnchor="end" className="om-t-s">
            t →
          </text>
          {MEMS.map((m, i) => {
            const pts: string[] = [];
            for (let k = 0; k <= 60; k++) {
              const at = m.t0 + ((T_MAX - m.t0) * k) / 60;
              pts.push(`${lx(at).toFixed(1)},${ly(score(i, at)).toFixed(1)}`);
            }
            const d = `M${pts.join("L")}`;
            const dim = hover !== null && hover !== i;
            return (
              <g
                key={m.id}
                opacity={dim ? 0.18 : 1}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              >
                <path
                  d={d}
                  className="om-curve-future"
                  style={{ stroke: COLORS[i] }}
                />
                <path
                  d={d}
                  className="om-curve"
                  style={{ stroke: COLORS[i] }}
                  clipPath={`url(#${clip}-past)`}
                />
                {born(i) && (
                  <circle
                    cx={lx(t)}
                    cy={ly(score(i, t))}
                    r={4.5}
                    fill={COLORS[i]}
                  />
                )}
                <path d={d} className="om-hit" />
              </g>
            );
          })}
          <line
            x1={lx(t)}
            x2={lx(t)}
            y1={L.y1 - 10}
            y2={L.y0}
            className="om-cursor"
          />
          <text x={lx(t)} y={L.y1 - 12} textAnchor="middle" className="om-t-y">
            t = {t.toFixed(1)}
          </text>

          {/* Right: log space */}
          <text x={R.x0} y={22} className="om-h">
            ln s(t), in RankKey order
          </text>
          <line x1={R.x0} x2={R.x0} y1={R.y0} y2={R.y1} className="om-axis" />
          {MEMS.map((m, i) => {
            const k = byKey.indexOf(i);
            const x = col(k);
            const now = logScore(i, t);
            const dim = hover !== null && hover !== i;
            return (
              <g
                key={m.id}
                opacity={dim ? 0.25 : 1}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              >
                <rect
                  x={x - 18}
                  y={R.y1 - 10}
                  width={36}
                  height={R.y0 - R.y1 + 40}
                  className="om-hit-box"
                />
                <line
                  x1={x - 12}
                  x2={x + 12}
                  y1={ry(rank(i))}
                  y2={ry(rank(i))}
                  className="om-key"
                  style={{ stroke: COLORS[i] }}
                />
                {born(i) ? (
                  <>
                    <line
                      x1={x}
                      x2={x}
                      y1={ry(rank(i))}
                      y2={ry(now)}
                      className="om-shift"
                    />
                    <path
                      d={`M${x - 5} ${ry(now) - 8} L${x} ${ry(now) - 1} L${x + 5} ${ry(now) - 8}`}
                      className="om-shift-head"
                    />
                    <rect
                      x={x - 12}
                      y={ry(now) - 3}
                      width={24}
                      height={6}
                      fill={COLORS[i]}
                    />
                  </>
                ) : (
                  <text
                    x={x}
                    y={ry(rank(i)) + 18}
                    textAnchor="middle"
                    className="om-t-s"
                  >
                    t₀={m.t0}
                  </text>
                )}
                <text
                  x={x}
                  y={R.y0 + 22}
                  textAnchor="middle"
                  className={born(i) ? "om-t-hi" : "om-t-s"}
                >
                  {m.id}
                </text>
              </g>
            );
          })}
          {mode === "shared" && order.length > 1 && (
            <text x={R.x1} y={R.y0 + 48} textAnchor="end" className="om-t-y">
              every arrow = λt = {(lambda * t).toFixed(2)}
            </text>
          )}
          {mode === "own" && (
            <text x={R.x1} y={R.y0 + 48} textAnchor="end" className="om-t-r">
              arrows differ: ranks swap as t moves
            </text>
          )}

          {/* Rank list */}
          <text x={L.x0} y={392} className="om-t">
            top-10 now
          </text>
          {order.slice(0, 10).map((i, k) => (
            <text
              key={MEMS[i].id}
              x={L.x0 + 104 + k * 38}
              y={392}
              className="om-t-hi"
              style={{ fill: COLORS[i] }}
            >
              {MEMS[i].id}
            </text>
          ))}
          <text x={L.x0} y={412} className={swaps ? "om-t-r" : "om-t-y"}>
            {swaps
              ? `${swaps} rank swap${swaps > 1 ? "s" : ""} since birth: a stored order would be wrong`
              : "rank swaps since birth: 0. the order on disk is the order now"}
          </text>
          <text x={R.x1} y={412} textAnchor="end" className="om-t">
            {f.id}: r = ln {f.s0} + {lam(focus).toFixed(3)}·{f.t0} ={" "}
            {rank(focus).toFixed(3)}
            {born(focus)
              ? ` · ln s(t) = ${logScore(focus, t).toFixed(3)}`
              : " · not written yet"}
          </text>
        </svg>
      )}
    </Fig>
  );
}
