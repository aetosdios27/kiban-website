"use client";

import { useRef, useState, type ReactNode } from "react";
import {
  Fig,
  Range,
  Segments,
  clamp,
  lerp,
  useFrame,
  useInView,
  useReducedMotion,
} from "./kit";

// fig. Ω5: how a 768-d embedding becomes 3 bits per dimension without
// losing the ranking. Four stages of the same pipeline:
//   1. anisotropy: subtract the corpus mean μ so the codebook is used at all;
//   2. rotation: a fast Walsh-Hadamard transform spreads outliers out so
//      every coordinate looks N(0, 1/d) and a fixed Lloyd-Max quantizer fits;
//   3. qjl: a 1-bit sign sketch of the rounding residual, scaled by the
//      RaBitQ α, cancels the residual's error in expectation;
//   4. fastscan: 4-bit codes are scored 32 at a time with one byte shuffle,
//      and only a 256-candidate pool is reranked exactly.
// Every number drawn is computed from seeded data in this file; the seeds
// were chosen so the 2-d and 16-d sketches reproduce the measured figures.

type Stage = "anisotropy" | "rotation" | "qjl" | "fastscan";

/* ---------- shared maths ---------- */

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Transcendentals (log, cos, exp) may differ in the last bit between the
// server and the browser; rounding their results keeps hydration exact.
// Everything downstream is +, −, ×, ÷ and √, which IEEE 754 fixes exactly.
const q9 = (v: number) => Math.round(v * 1e9) / 1e9;
function gauss(r: () => number) {
  const u = Math.max(1e-12, r());
  const v = r();
  return q9(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v));
}
const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((s, v, i) => s + v * b[i], 0);
const norm = (a: readonly number[]) => Math.sqrt(dot(a, a));
/** Signed number with a true minus sign. */
const f = (v: number, d = 3) =>
  `${v < 0 && Math.abs(v) >= 0.5 * 10 ** -d ? "−" : ""}${Math.abs(v).toFixed(d)}`;
const sf = (v: number, d = 3) =>
  `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}`;

// 2-bit Lloyd-Max quantizer for N(0, 1): no k-means, fixed constants.
const LM_T = 0.9816;
const LM_LEVELS = [-1.5105, -0.4528, 0.4528, 1.5105] as const;
const lmIndex = (u: number) => (u < -LM_T ? 0 : u < 0 ? 1 : u < LM_T ? 2 : 3);
const BITS2 = ["00", "01", "10", "11"] as const;

/* ---------- stage 1 data: a 2-d sketch of an anisotropic corpus ---------- */

const MU = [0.82, 0.47] as const;
const RES: [number, number][] = (() => {
  const r = rng(4);
  const pts: [number, number][] = [];
  for (let i = 0; i < 40; i++) pts.push([gauss(r) * 0.1, gauss(r) * 0.1]);
  const m = pts.reduce(
    (a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length],
    [0, 0],
  );
  return pts.map((p) => [p[0] - m[0], p[1] - m[1]]);
})();
const SIG = Math.sqrt(
  RES.reduce((s, p) => s + p[0] * p[0] + p[1] * p[1], 0) / (2 * RES.length),
);
// The raw codebook assumes unit-sphere coordinates in [−1, 1].
const rawIndex = (v: number) => (v < -0.5 ? 0 : v < 0 ? 1 : v < 0.5 ? 2 : 3);
function occupancy(centered: boolean) {
  const counts = new Array<number>(16).fill(0);
  for (const p of RES) {
    const qx = centered ? lmIndex(p[0] / SIG) : rawIndex(MU[0] + p[0]);
    const qy = centered ? lmIndex(p[1] / SIG) : rawIndex(MU[1] + p[1]);
    counts[qx * 4 + qy]++;
  }
  return counts;
}
const OCC_RAW = occupancy(false);
const OCC_CEN = occupancy(true);
const used = (c: number[]) => c.filter((n) => n > 0).length;

/* ---------- stage 2 data: one 16-d vector with an outlier ---------- */

const D = 16;
const SPIKE = 5;
const { X2, SIGNS } = (() => {
  const r = rng(13);
  const x: number[] = [];
  for (let i = 0; i < D; i++) x.push(i === SPIKE ? 0 : gauss(r));
  const rest = Math.sqrt(x.reduce((s, v) => s + v * v, 0));
  const scale = Math.sqrt(1 - 0.94 * 0.94) / rest;
  for (let i = 0; i < D; i++) x[i] = i === SPIKE ? 0.94 : x[i] * scale;
  const signs: number[] = [];
  for (let i = 0; i < D; i++) signs.push(r() < 0.5 ? -1 : 1);
  return { X2: x, SIGNS: signs };
})();
// FWHT_STAGES[s] = D·x after s butterfly stages, normalised by 2^(s/2) so
// the norm is preserved at every step. FWHT_STAGES[4] = H·D·x / √d.
const FWHT_STAGES: number[][] = (() => {
  let u = X2.map((x, i) => x * SIGNS[i]);
  const out: number[][] = [u];
  for (let s = 1; s <= 4; s++) {
    const h = 1 << (s - 1);
    const next = u.slice();
    for (let i = 0; i < D; i += 2 * h)
      for (let j = i; j < i + h; j++) {
        next[j] = u[j] + u[j + h];
        next[j + h] = u[j] - u[j + h];
      }
    u = next;
    const scale = s % 2 ? Math.SQRT2 * 2 ** ((s - 1) / 2) : 2 ** (s / 2);
    out.push(u.map((x) => x / scale));
  }
  return out;
})();
const maxAbs = (v: readonly number[]) => Math.max(...v.map(Math.abs));
const SQRT_D = Math.sqrt(D);
const quantRelErr = (v: readonly number[]) => {
  let e = 0;
  let n = 0;
  for (const x of v) {
    const u = x * SQRT_D;
    e += (u - LM_LEVELS[lmIndex(u)]) ** 2;
    n += u * u;
  }
  return Math.sqrt(e / n);
};
const phi = (u: number) => q9(Math.exp(-0.5 * u * u));

/* ---------- stage 3 data: the residual and its sign sketch ---------- */

const XROT = FWHT_STAGES[4];
const XHAT = XROT.map((x) => LM_LEVELS[lmIndex(x * SQRT_D)] / SQRT_D);
const RESID = XROT.map((x, i) => x - XHAT[i]);
const R2 = dot(RESID, RESID);
const RNORM = Math.sqrt(R2);
const RHAT = RESID.map((x) => x / RNORM);
const EPERP = (() => {
  const r = rng(77);
  const e: number[] = [];
  for (let i = 0; i < D; i++) e.push(gauss(r));
  const p = dot(e, RHAT);
  const o = e.map((x, i) => x - p * RHAT[i]);
  const n = norm(o);
  return o.map((x) => x / n);
})();

/** A Haar-random orthogonal 16×16 matrix (Gram-Schmidt on Gaussians). */
function orthogonal(seed: number) {
  const r = rng(seed);
  const rows: number[][] = [];
  for (let i = 0; i < D; i++) {
    let v: number[] = [];
    for (let j = 0; j < D; j++) v.push(gauss(r));
    for (const q of rows) {
      const p = dot(v, q);
      v = v.map((x, k) => x - p * q[k]);
    }
    const n = norm(v);
    rows.push(v.map((x) => x / n));
  }
  return rows;
}
type Draw = { pr: number[]; z: number[]; alpha: number; g: number[] };
function sketch(k: number): Draw {
  const P = orthogonal(1000 + k);
  const pr = P.map((row) => dot(row, RESID));
  const z = pr.map((x) => (x >= 0 ? 1 : -1));
  const alpha = R2 / pr.reduce((s, x) => s + Math.abs(x), 0);
  // α⟨z, P w⟩ = ⟨α Pᵀ z, w⟩, so keep g = α Pᵀ z per draw.
  const g = new Array<number>(D).fill(0);
  for (let i = 0; i < D; i++)
    for (let j = 0; j < D; j++) g[j] += alpha * z[i] * P[i][j];
  return { pr, z, alpha, g };
}
const MAX_DRAWS = 1000;

/* ---------- stage 4 data: one register's worth of FastScan ---------- */

const LUT = (() => {
  const r = rng(21);
  return Array.from({ length: 16 }, () => Math.floor(r() * 256));
})();
const CODES = (() => {
  const r = rng(22);
  return Array.from({ length: 32 }, () => Math.floor(r() * 16));
})();
const hex2 = (b: number) => b.toString(16).padStart(2, "0");
const fmtN = (n: number) =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`
    : `${(n / 1e3).toFixed(0)}k`;

/* ---------- the figure ---------- */

const STAGES: { id: Stage; label: string }[] = [
  { id: "anisotropy", label: "1 · center" },
  { id: "rotation", label: "2 · rotate" },
  { id: "qjl", label: "3 · residual sketch" },
  { id: "fastscan", label: "4 · fastscan" },
];

export function QuantizationFigure() {
  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref);
  const reduced = useReducedMotion();
  const [stage, setStage] = useState<Stage>("anisotropy");

  // Stage 1
  const [centered, setCentered] = useState(false);
  const [mix, setMix] = useState(0);
  const [theta, setTheta] = useState(75);
  const [sel, setSel] = useState<number | null>(null);

  // Stage 2
  const [step, setStep] = useState(0);
  const [running2, setRunning2] = useState(false);
  const acc2 = useRef(0);
  const [hoverRow, setHoverRow] = useState<number | null>(null);

  // Stage 3
  const [phiDeg, setPhiDeg] = useState(60);
  const [draws, setDraws] = useState<Draw[]>(() =>
    Array.from({ length: 40 }, (_, k) => sketch(k)),
  );

  // Stage 4
  const [simd, setSimd] = useState<"scalar" | "simd">("simd");
  const [lanes, setLanes] = useState(32);
  const [running4, setRunning4] = useState(false);
  const acc4 = useRef(0);
  const [lane, setLane] = useState<number | null>(null);
  const [logN, setLogN] = useState(6);

  const target = centered ? 1 : 0;
  const animating =
    (stage === "anisotropy" && Math.abs(mix - target) > 1e-3) ||
    (stage === "rotation" && running2) ||
    (stage === "fastscan" && running4);

  useFrame(inView && animating, (dt) => {
    if (stage === "anisotropy") {
      const d = target - mix;
      setMix(Math.abs(d) < dt * 2.2 ? target : mix + Math.sign(d) * dt * 2.2);
    } else if (stage === "rotation") {
      acc2.current += dt;
      if (acc2.current > 0.75) {
        acc2.current = 0;
        const next = Math.min(4, step + 1);
        setStep(next);
        if (next >= 4) setRunning2(false);
      }
    } else if (stage === "fastscan") {
      if (simd === "scalar") {
        const next = Math.min(32, lanes + dt * 9);
        setLanes(next);
        if (next >= 32) setRunning4(false);
      } else {
        acc4.current += dt;
        if (acc4.current > 0.45) {
          setLanes(32);
          setRunning4(false);
        }
      }
    }
  });

  let what: ReactNode;
  let caption: ReactNode;
  let controls: ReactNode;
  let body: ReactNode;

  if (stage === "anisotropy") {
    what = (
      <>
        Embeddings from one model all point roughly the same way. Left: a 2-d
        sketch of a corpus, each arrow one vector, with the 2-bit
        quantizer&apos;s grid laid over it. Right: which of the 16 codewords the
        corpus actually lands in. Flip to <i>centered</i> to subtract the mean μ
        and watch the cone open across all four quadrants. Turn the query and
        hover any arrow: the score splits into a part that needs the code and a
        part that does not.
      </>
    );
    caption = (
      <>
        Raw nomic-embed-text vectors have a mean pairwise cosine of 0.754: they
        share most of their direction, so a 2-bit grid spends almost every
        codeword on empty space (2 of 16 used). Storing x̃ = x − μ instead puts
        the bits where the vectors differ (13 of 16 used). Nothing is lost at
        query time, because ⟨q, x⟩ = ⟨q, x − μ⟩ + ⟨q, μ⟩ and ⟨q, μ⟩ is one
        number per query, computed once.
      </>
    );
    controls = (
      <>
        <Segments
          label="representation"
          value={centered ? "centered" : "raw"}
          onChange={(v) => {
            const c = v === "centered";
            setCentered(c);
            if (reduced) setMix(c ? 1 : 0);
          }}
          options={[
            { id: "raw", label: "raw x" },
            { id: "centered", label: "centered x − μ" },
          ]}
        />
        <Range
          label="query direction"
          value={theta}
          min={-180}
          max={180}
          onChange={setTheta}
          format={(v) => `${v}°`}
        />
        <span className="om-hint">hover an arrow to score it</span>
      </>
    );
    body = <Anisotropy mix={mix} theta={theta} sel={sel} setSel={setSel} />;
  } else if (stage === "rotation") {
    what = (
      <>
        One 16-d unit vector with a single outlier coordinate (left). The middle
        is the fast Walsh-Hadamard transform: random signs D, then four stages
        of butterflies, each only adding and subtracting pairs. Step through the
        stages and watch the spike spread across every coordinate (right), until
        the values sit under the bell curve the 2-bit quantizer was designed for
        (bottom).
      </>
    );
    caption = (
      <>
        P = H·D/√d is orthogonal, so it preserves every inner product, and it
        costs log₂ d stages of additions and subtractions: O(d log d), no
        multiplies, no stored matrix. After it, max |yᵢ| falls from 0.94 to 0.42
        and each coordinate is close to N(0, 1/d), so one fixed Lloyd-Max
        quantizer (thresholds 0, ±0.9816; levels ±0.4528, ±1.5105, in units of
        1/√d) fits every dimension of every vector, with zero k-means training.
      </>
    );
    controls = (
      <>
        <Range
          label="butterfly stages applied"
          value={step}
          min={0}
          max={4}
          onChange={(v) => {
            setRunning2(false);
            setStep(v);
          }}
          format={(v) => `${v} of log₂ 16 = 4`}
        />
        <button
          type="button"
          className="om-btn om-btn-hot"
          disabled={reduced}
          onClick={() => {
            if (!running2 && step >= 4) setStep(0);
            acc2.current = 0;
            setRunning2((r) => !r);
          }}
        >
          {running2 ? "pause" : "run the transform"}
        </button>
        <span className="om-hint">hover a row to read its value</span>
      </>
    );
    body = (
      <Rotation step={step} hoverRow={hoverRow} setHoverRow={setHoverRow} />
    );
  } else if (stage === "qjl") {
    what = (
      <>
        Left: the rotated vector from stage 2 (white), its 2-bit code (yellow)
        and what rounding left behind, the residual r (red). Middle: the
        residual is randomly rotated and only its signs are kept, one bit per
        dimension, scaled by a single number α. Right: each dot is the error of
        the corrected score for one random draw of that rotation. Draw more and
        the running mean (yellow) settles on zero.
      </>
    );
    caption = (
      <>
        Stage 1 rounds x_rot to x̂ at 2 bits per dimension; stage 2 stores z =
        sign(P_qjl·r) at 1 bit per dimension and α = ‖r‖₂² / ‖P_qjl·r‖₁. The
        part of a query along r is recovered exactly; the part orthogonal to r
        averages out, E[α⟨z, w⊥⟩] = 0, so the estimate carries noise but no
        bias. 2 + 1 = 3 bits per dimension plus two scalars per vector: 10.7×
        smaller than f32.
      </>
    );
    const addDraws = (k: number) =>
      setDraws((d) => {
        const out = d.slice();
        for (let i = 0; i < k && out.length < MAX_DRAWS; i++)
          out.push(sketch(out.length));
        return out;
      });
    controls = (
      <>
        <Range
          label="angle between query w and residual r"
          value={phiDeg}
          min={0}
          max={90}
          onChange={setPhiDeg}
          format={(v) => `${v}°`}
        />
        <button
          type="button"
          className="om-btn om-btn-hot"
          disabled={draws.length >= MAX_DRAWS}
          onClick={() => addDraws(1)}
        >
          draw P_qjl
        </button>
        <button
          type="button"
          className="om-btn"
          disabled={draws.length >= MAX_DRAWS}
          onClick={() => addDraws(100)}
        >
          draw 100
        </button>
        <button
          type="button"
          className="om-btn"
          onClick={() => setDraws([sketch(0)])}
        >
          reset
        </button>
        <span className="om-hint">{draws.length} draws</span>
      </>
    );
    body = <Qjl phiDeg={phiDeg} draws={draws} />;
  } else {
    what = (
      <>
        Top: the query turned into a 16-byte table, one entry per possible 4-bit
        code. Middle: the codes of 32 vectors for one sub-space, stored
        transposed so they fill one register. One byte-shuffle instruction looks
        all 32 up at once (bottom row). Compare it with a scalar loop, hover a
        lane to trace its lookup, then slide the corpus size to see how little
        of it is ever scored exactly.
      </>
    );
    caption = (
      <>
        _mm256_shuffle_epi8 (VPSHUFB) treats the low nibble of each byte as an
        index into a 16-byte table: 32 lookups in one instruction and zero
        floating-point operations. The approximate scores pick a pool of the
        best 256 candidates; only those are rescored against their stored f16
        vectors, and the exact top-10 comes out of that pool.
      </>
    );
    const n = Math.round(10 ** logN);
    controls = (
      <>
        <Segments
          label="lookup"
          value={simd}
          onChange={(v) => {
            setSimd(v);
            setRunning4(false);
            setLanes(32);
          }}
          options={[
            { id: "scalar", label: "scalar loop" },
            { id: "simd", label: "VPSHUFB" },
          ]}
        />
        <button
          type="button"
          className="om-btn om-btn-hot"
          onClick={() => {
            if (reduced) {
              setLanes(32);
              return;
            }
            acc4.current = 0;
            setLanes(0);
            setRunning4(true);
          }}
        >
          run 32 lookups
        </button>
        <Range
          label="corpus N"
          value={logN}
          min={4}
          max={7}
          step={0.1}
          onChange={setLogN}
          format={() => fmtN(n)}
        />
      </>
    );
    body = (
      <FastScan
        simd={simd === "simd"}
        lanes={lanes}
        running={running4}
        lane={lane}
        setLane={setLane}
        n={n}
      />
    );
  }

  return (
    <Fig
      figRef={ref}
      n="Ω5"
      title="quantization: 3 bits per dimension, ranked like f32"
      what={what}
      caption={caption}
      controls={controls}
    >
      <div className="om-stage-steps">
        <Segments
          label="pipeline stage"
          value={stage}
          onChange={(s) => {
            setStage(s);
            setRunning2(false);
            setRunning4(false);
            setSel(null);
            setHoverRow(null);
            setLane(null);
          }}
          options={STAGES}
        />
      </div>
      {body}
    </Fig>
  );
}

/* ---------- 1 · anisotropy ---------- */

function Anisotropy({
  mix,
  theta,
  sel,
  setSel,
}: {
  mix: number;
  theta: number;
  sel: number | null;
  setSel: (i: number | null) => void;
}) {
  const P = { cx: 220, cy: 220, half: 180 };
  const sRaw = P.half / 1.15;
  const sCen = P.half / (2.9 * SIG);
  const px = (i: number) =>
    lerp(P.cx + sRaw * (MU[0] + RES[i][0]), P.cx + sCen * RES[i][0], mix);
  const py = (i: number) =>
    lerp(P.cy - sRaw * (MU[1] + RES[i][1]), P.cy - sCen * RES[i][1], mix);
  const thr = (k: number) =>
    lerp([-0.5, 0, 0.5][k] * sRaw, [-LM_T, 0, LM_T][k] * SIG * sCen, mix);
  const bx = [
    P.cx - P.half,
    P.cx + thr(0),
    P.cx + thr(1),
    P.cx + thr(2),
    P.cx + P.half,
  ];
  const by = [
    P.cy + P.half,
    P.cy - thr(0),
    P.cy - thr(1),
    P.cy - thr(2),
    P.cy - P.half,
  ];
  const showCen = mix >= 0.5;
  const occ = showCen ? OCC_CEN : OCC_RAW;
  const nUsed = used(occ);

  const q = [
    q9(Math.cos((theta * Math.PI) / 180)),
    q9(Math.sin((theta * Math.PI) / 180)),
  ];
  const i = sel ?? 0;
  const x = [MU[0] + RES[i][0], MU[1] + RES[i][1]];
  const qx = dot(q, x);
  const qr = dot(q, RES[i]);
  const qm = dot(q, MU);

  // Stacked score bar: ⟨q, μ⟩ then ⟨q, x̃⟩ on a ±1 axis.
  const B = { c: 720, s: 230, y: 330 };
  const bmu = B.c + qm * B.s;
  const btot = B.c + qx * B.s;

  return (
    <svg
      viewBox="0 0 1000 420"
      className="om-svg"
      role="img"
      aria-label={`2-d sketch of ${RES.length} embeddings under a 2-bit grid; ${nUsed} of 16 codewords used`}
    >
      <text x={P.cx - P.half} y={24} className="om-h">
        {showCen
          ? "centered x − μ · zoomed to the grid"
          : "raw x · unit-sphere grid"}
      </text>
      {/* occupied cells */}
      {occ.map((n, k) => {
        if (!n) return null;
        const cx = Math.floor(k / 4);
        const cy = k % 4;
        return (
          <rect
            key={k}
            x={bx[cx]}
            y={by[cy + 1]}
            width={bx[cx + 1] - bx[cx]}
            height={by[cy] - by[cy + 1]}
            fill="rgb(255 226 74 / 0.07)"
          />
        );
      })}
      <rect
        x={P.cx - P.half}
        y={P.cy - P.half}
        width={2 * P.half}
        height={2 * P.half}
        fill="none"
        className="om-axis"
      />
      {[0, 2].map((k) => (
        <g key={k}>
          <line
            x1={P.cx + thr(k)}
            x2={P.cx + thr(k)}
            y1={P.cy - P.half}
            y2={P.cy + P.half}
            className="om-rule"
          />
          <line
            x1={P.cx - P.half}
            x2={P.cx + P.half}
            y1={P.cy - thr(k)}
            y2={P.cy - thr(k)}
            className="om-rule"
          />
        </g>
      ))}
      <line
        x1={P.cx}
        x2={P.cx}
        y1={P.cy - P.half}
        y2={P.cy + P.half}
        className="om-axis"
      />
      <line
        x1={P.cx - P.half}
        x2={P.cx + P.half}
        y1={P.cy}
        y2={P.cy}
        className="om-axis"
      />
      {/* unit circle fades out as we zoom in */}
      <circle
        cx={P.cx}
        cy={P.cy}
        r={sRaw}
        fill="none"
        className="om-rule"
        opacity={1 - mix}
      />
      {/* vectors */}
      {RES.map((_, k) => (
        <line
          key={k}
          x1={P.cx}
          y1={P.cy}
          x2={px(k)}
          y2={py(k)}
          stroke="var(--foreground)"
          strokeWidth={0.8}
          opacity={sel === null || sel === k ? 0.32 : 0.12}
        />
      ))}
      {RES.map((_, k) => (
        <circle
          key={k}
          cx={px(k)}
          cy={py(k)}
          r={k === i ? 5 : 2.6}
          fill={k === i ? "var(--primary)" : "var(--foreground)"}
        />
      ))}
      {/* μ, vanishing as it is subtracted */}
      <g opacity={1 - mix}>
        <line
          x1={P.cx}
          y1={P.cy}
          x2={P.cx + sRaw * MU[0]}
          y2={P.cy - sRaw * MU[1]}
          stroke="var(--primary)"
          strokeWidth={2}
        />
        <text
          x={P.cx + sRaw * MU[0] * 0.5 + 6}
          y={P.cy - sRaw * MU[1] * 0.5 + 18}
          className="om-t-y"
        >
          μ
        </text>
      </g>
      {/* query */}
      <line
        x1={P.cx}
        y1={P.cy}
        x2={P.cx + 150 * q[0]}
        y2={P.cy - 150 * q[1]}
        stroke="var(--dither-color-blue)"
        strokeWidth={2}
      />
      <circle
        cx={P.cx + 150 * q[0]}
        cy={P.cy - 150 * q[1]}
        r={3.5}
        fill="var(--dither-color-blue)"
      />
      <text
        x={P.cx + 164 * q[0]}
        y={P.cy - 164 * q[1] + 4}
        textAnchor="middle"
        style={{ fill: "var(--dither-color-blue)" }}
      >
        q
      </text>
      {/* hit targets */}
      {RES.map((_, k) => (
        <circle
          key={k}
          cx={px(k)}
          cy={py(k)}
          r={8}
          className="om-hit-box"
          onPointerEnter={() => setSel(k)}
          onPointerLeave={() => setSel(null)}
        />
      ))}

      {/* codebook */}
      <text x={470} y={24} className="om-h">
        2-bit × 2 codebook · 16 codewords
      </text>
      {[0, 1, 2, 3].map((cx) =>
        [0, 1, 2, 3].map((cy) => {
          const n = occ[cx * 4 + cy];
          const x0 = 500 + cx * 40;
          const y0 = 48 + (3 - cy) * 40;
          return (
            <g key={`${cx}${cy}`}>
              <rect
                x={x0}
                y={y0}
                width={38}
                height={38}
                className={n ? "om-cell om-cell-on" : "om-cell"}
                style={
                  n
                    ? {
                        fill: "rgb(255 226 74 / 0.16)",
                        stroke: "var(--primary)",
                      }
                    : undefined
                }
              />
              <text
                x={x0 + 19}
                y={y0 + 24}
                textAnchor="middle"
                className={n ? "om-t-y" : "om-t-s"}
              >
                {n || "·"}
              </text>
            </g>
          );
        }),
      )}
      {BITS2.map((b, k) => (
        <g key={b}>
          <text
            x={500 + k * 40 + 19}
            y={224}
            textAnchor="middle"
            className="om-t-s"
          >
            {b}
          </text>
          <text
            x={492}
            y={48 + (3 - k) * 40 + 24}
            textAnchor="end"
            className="om-t-s"
          >
            {b}
          </text>
        </g>
      ))}
      <text x={580} y={244} textAnchor="middle" className="om-t-s">
        code of dim 1 · dim 2 ↑
      </text>

      <text x={700} y={70} className={nUsed > 4 ? "om-big-y" : "om-big-r"}>
        {nUsed} / 16
      </text>
      <text x={700} y={92} className="om-t-hi">
        codewords used
      </text>
      <text x={700} y={128} className="om-t">
        nomic-embed-text, measured:
      </text>
      <text x={700} y={148} className={showCen ? "om-t-s" : "om-t-r"}>
        raw · mean cosine 0.754 · 2 of 16
      </text>
      <text x={700} y={168} className={showCen ? "om-t-y" : "om-t-s"}>
        centered · all 4 quadrants · 13 of 16
      </text>
      <text x={700} y={204} className="om-t-s">
        {showCen
          ? "bits now resolve where vectors differ"
          : "most codewords cover empty space"}
      </text>

      {/* the identity */}
      <text x={480} y={282} className="om-h">
        ⟨q, x⟩ = ⟨q, x − μ⟩ + ⟨q, μ⟩ · vector #{i + 1}
      </text>
      <line
        x1={B.c - B.s}
        x2={B.c + B.s}
        y1={B.y + 26}
        y2={B.y + 26}
        className="om-axis"
      />
      {[-1, -0.5, 0, 0.5, 1].map((t) => (
        <g key={t}>
          <line
            x1={B.c + t * B.s}
            x2={B.c + t * B.s}
            y1={B.y + 26}
            y2={B.y + 31}
            className="om-tick"
          />
          <text
            x={B.c + t * B.s}
            y={B.y + 44}
            textAnchor="middle"
            className="om-t-s"
          >
            {f(t, 1)}
          </text>
        </g>
      ))}
      <rect
        x={Math.min(B.c, bmu)}
        y={B.y}
        width={Math.max(1, Math.abs(bmu - B.c))}
        height={20}
        fill="#4a4a4a"
      />
      <rect
        x={Math.min(bmu, btot)}
        y={B.y}
        width={Math.max(1.5, Math.abs(btot - bmu))}
        height={20}
        fill="var(--primary)"
      />
      <line
        x1={btot}
        x2={btot}
        y1={B.y - 6}
        y2={B.y + 26}
        stroke="var(--foreground)"
        strokeWidth={1.5}
      />
      <text x={480} y={306} className="om-t-hi">
        {f(qx)}
      </text>
      <text x={548} y={306} className="om-t">
        =
      </text>
      <text x={570} y={306} className="om-t-y">
        {f(qr)}
      </text>
      <text x={640} y={306} className="om-t">
        +
      </text>
      <text x={662} y={306} className="om-t">
        {f(qm)}
      </text>
      <text x={480} y={400} className="om-t-s">
        yellow: from the 2-bit code · grey: ⟨q, μ⟩, once per query
      </text>
      <text x={480} y={416} className="om-t-s">
        shared by every vector, so it never changes the ranking
      </text>
    </svg>
  );
}

/* ---------- 2 · rotation ---------- */

function Rotation({
  step,
  hoverRow,
  setHoverRow,
}: {
  step: number;
  hoverRow: number | null;
  setHoverRow: (i: number | null) => void;
}) {
  const v = FWHT_STAGES[step];
  const rowY = (i: number) => 58 + i * 13;
  const A = { c: 170, s: 115 };
  const C = { c: 820, s: 150 };
  const colX = (s: number) => 370 + s * 62;
  const mx = maxAbs(v);
  const err = quantRelErr(v);
  const err0 = quantRelErr(FWHT_STAGES[0]);

  // Bell panel: u = √d · v against N(0, 1).
  const G = { x0: 60, x1: 940, base: 396, top: 316, lo: -4.2, hi: 4.2 };
  const gx = (u: number) => G.x0 + ((u - G.lo) / (G.hi - G.lo)) * (G.x1 - G.x0);
  const bell: string[] = [];
  for (let u = G.lo; u <= G.hi + 1e-9; u += 0.05)
    bell.push(
      `${gx(u).toFixed(1)},${(G.base - phi(u) * (G.base - G.top)).toFixed(1)}`,
    );
  const us = v.map((x, i) => ({ u: x * SQRT_D, i })).sort((a, b) => a.u - b.u);
  const placed: { x: number; lvl: number; i: number; u: number }[] = [];
  for (const p of us) {
    const x = gx(p.u);
    let lvl = 0;
    while (placed.some((q) => q.lvl === lvl && Math.abs(q.x - x) < 7)) lvl++;
    placed.push({ x, lvl, i: p.i, u: p.u });
  }

  return (
    <svg
      viewBox="0 0 1000 420"
      className="om-svg"
      role="img"
      aria-label={`Fast Walsh-Hadamard transform, ${step} of 4 stages applied; max absolute coordinate ${mx.toFixed(2)}`}
    >
      <text x={A.c - A.s} y={24} className="om-h">
        x · one outlier
      </text>
      <text x={colX(0) - 8} y={24} className="om-h">
        P = H·D/√d · butterflies
      </text>
      <text x={C.c - C.s} y={24} className="om-h">
        {step === 4 ? "y = P·x" : `after ${step} stage${step === 1 ? "" : "s"}`}
      </text>
      <text x={A.c - A.s} y={42} className="om-t-s">
        max |x_i| = 0.94
      </text>
      <text x={colX(0) - 8} y={42} className="om-t-s">
        log₂ 16 = 4 stages · a±b only · O(d log d)
      </text>
      <text x={C.c - C.s} y={42} className={step === 4 ? "om-t-y" : "om-t-s"}>
        max |v_i| = {mx.toFixed(2)}
      </text>

      <line
        x1={A.c}
        x2={A.c}
        y1={rowY(0) - 8}
        y2={rowY(15) + 8}
        className="om-axis"
      />
      <line
        x1={C.c}
        x2={C.c}
        y1={rowY(0) - 8}
        y2={rowY(15) + 8}
        className="om-axis"
      />

      {/* butterfly wires */}
      {[1, 2, 3, 4].map((s) => {
        const h = 1 << (s - 1);
        const on = s <= step;
        return Array.from({ length: D }, (_, i) => (
          <g key={`${s}-${i}`}>
            <line
              x1={colX(s - 1)}
              x2={colX(s)}
              y1={rowY(i)}
              y2={rowY(i)}
              stroke={on ? "var(--primary)" : "#2a2a2a"}
              strokeWidth={1}
              opacity={on ? 0.55 : 1}
            />
            <line
              x1={colX(s - 1)}
              x2={colX(s)}
              y1={rowY(i)}
              y2={rowY(i ^ h)}
              stroke={
                on
                  ? (i & h) === 0
                    ? "var(--primary)"
                    : "var(--destructive)"
                  : "#2a2a2a"
              }
              strokeWidth={1}
              opacity={on ? 0.55 : 1}
            />
          </g>
        ));
      })}
      {[0, 1, 2, 3, 4].map((s) =>
        Array.from({ length: D }, (_, i) => (
          <circle
            key={`${s}-${i}`}
            cx={colX(s)}
            cy={rowY(i)}
            r={2.4}
            fill={s <= step ? "var(--foreground)" : "#4a4a4a"}
          />
        )),
      )}
      {[0, 1, 2, 3, 4].map((s) => (
        <text
          key={s}
          x={colX(s)}
          y={rowY(15) + 24}
          textAnchor="middle"
          className={s === step ? "om-t-y" : "om-t-s"}
        >
          {s === 0 ? "D·x" : `h=${1 << (s - 1)}`}
        </text>
      ))}
      {SIGNS.map((sgn, i) => (
        <text
          key={i}
          x={colX(0) - 14}
          y={rowY(i) + 4}
          textAnchor="middle"
          className="om-t-s"
        >
          {sgn > 0 ? "+" : "−"}
        </text>
      ))}

      {/* rows: input and current */}
      {X2.map((x, i) => {
        const dim = hoverRow !== null && hoverRow !== i;
        const c = v[i];
        return (
          <g
            key={i}
            opacity={dim ? 0.35 : 1}
            onPointerEnter={() => setHoverRow(i)}
            onPointerLeave={() => setHoverRow(null)}
          >
            <rect
              x={30}
              y={rowY(i) - 6}
              width={940}
              height={13}
              className="om-hit-box"
            />
            <rect
              x={Math.min(A.c, A.c + x * A.s)}
              y={rowY(i) - 4}
              width={Math.max(1, Math.abs(x) * A.s)}
              height={8}
              fill={i === SPIKE ? "var(--destructive)" : "#6b6b6b"}
            />
            <rect
              x={Math.min(C.c, C.c + c * C.s)}
              y={rowY(i) - 4}
              width={Math.max(1, Math.abs(c) * C.s)}
              height={8}
              fill={
                Math.abs(c) > 0.5
                  ? "var(--destructive)"
                  : step === 4
                    ? "var(--primary)"
                    : "#8f8f8f"
              }
            />
            {hoverRow === i && (
              <>
                <text
                  x={A.c - A.s - 6}
                  y={rowY(i) + 4}
                  textAnchor="end"
                  className="om-t-hi"
                >
                  {f(x, 2)}
                </text>
                <text x={C.c + C.s + 8} y={rowY(i) + 4} className="om-t-hi">
                  {f(c, 3)}
                </text>
              </>
            )}
          </g>
        );
      })}
      <text x={C.c - C.s} y={rowY(15) + 24} className="om-t-s">
        ‖v‖ = 1 at every stage (orthogonal)
      </text>
      <text x={A.c - A.s} y={rowY(15) + 24} className="om-t-s">
        64 add/sub vs d² = 256 mult-add
      </text>

      {/* bell */}
      <text x={G.x0} y={300} className="om-h">
        √d · v_i against N(0, 1) · 2-bit Lloyd-Max, zero k-means
      </text>
      <text
        x={G.x1}
        y={300}
        textAnchor="end"
        className={err < 0.4 ? "om-t-y" : "om-t-r"}
      >
        2-bit error ‖v − Q(v)‖/‖v‖ = {(err * 100).toFixed(0)}%
        {step > 0 ? ` (was ${(err0 * 100).toFixed(0)}%)` : ""}
      </text>
      <path
        d={`M${bell.join("L")}`}
        className="om-curve"
        style={{ stroke: "#6b6b6b" }}
      />
      <line x1={G.x0} x2={G.x1} y1={G.base} y2={G.base} className="om-axis" />
      {[-LM_T, 0, LM_T].map((t) => (
        <g key={t}>
          <line
            x1={gx(t)}
            x2={gx(t)}
            y1={G.top - 4}
            y2={G.base}
            className="om-rule"
          />
          <text
            x={gx(t)}
            y={G.base + 15}
            textAnchor="middle"
            className="om-t-s"
          >
            {t === 0 ? "0" : sf(t, 4)}
          </text>
        </g>
      ))}
      {LM_LEVELS.map((l) => (
        <g key={l}>
          <line
            x1={gx(l)}
            x2={gx(l)}
            y1={G.base - phi(l) * (G.base - G.top) - 6}
            y2={G.base - phi(l) * (G.base - G.top) + 6}
            stroke="var(--primary)"
            strokeWidth={2}
          />
          <text
            x={gx(l)}
            y={G.base - phi(l) * (G.base - G.top) - 10}
            textAnchor="middle"
            className="om-t-y"
          >
            {sf(l, 4)}
          </text>
        </g>
      ))}
      {placed.map((p) => (
        <circle
          key={p.i}
          cx={p.x}
          cy={G.base - 5 - p.lvl * 8}
          r={hoverRow === p.i ? 4.5 : 3}
          fill={
            Math.abs(p.u) > 2.5
              ? "var(--destructive)"
              : hoverRow === p.i
                ? "var(--primary)"
                : "var(--foreground)"
          }
        />
      ))}
      {placed.some((p) => Math.abs(p.u) > 2.5) && (
        <text x={G.x1} y={G.base + 15} textAnchor="end" className="om-t-r">
          outlier clips to level 1.5105
        </text>
      )}
    </svg>
  );
}

/* ---------- 3 · residual sign sketch ---------- */

function Qjl({ phiDeg, draws }: { phiDeg: number; draws: Draw[] }) {
  const rowY = (i: number) => 58 + i * 13;
  const ph = (phiDeg * Math.PI) / 180;
  const [c, sn] = [q9(Math.cos(ph)), q9(Math.sin(ph))];
  const w = RHAT.map((r, i) => c * r + sn * EPERP[i]);
  const truth = dot(RESID, w);
  const errs = draws.map((d) => dot(d.g, w) - truth);
  const mean = errs.reduce((s, e) => s + e, 0) / errs.length;
  const sd =
    errs.length > 1
      ? Math.sqrt(
          errs.reduce((s, e) => s + (e - mean) ** 2, 0) / (errs.length - 1),
        )
      : 0;
  const last = draws[draws.length - 1];

  // Left: per-coordinate rounding, u = √d · value.
  const A = { x0: 56, x1: 300 };
  const ax = (u: number) => A.x0 + ((u + 2.6) / 5.2) * (A.x1 - A.x0);
  // Middle: P·r bars and the sign bits.
  const B = { c: 430, s: 70 / maxAbs(last.pr) };
  // Right: error per draw and its running mean.
  const C = { x0: 690, x1: 970, cy: 148, h: 84 };
  const yMax = Math.max(0.05, 1.15 * Math.max(...errs.map(Math.abs)));
  const cy = (e: number) => C.cy - (e / yMax) * C.h;
  const cx = (k: number) =>
    C.x0 + (k / Math.max(49, draws.length - 1)) * (C.x1 - C.x0);
  const runPts: string[] = [];
  for (let k = 0, sum = 0; k < errs.length; k++) {
    sum += errs[k];
    runPts.push(`${cx(k).toFixed(1)},${cy(sum / (k + 1)).toFixed(1)}`);
  }

  // Cube: the first three signs of z pick a corner.
  const cube = (a: number, b: number, c: number) => ({
    x: 618 + a * 16 + c * 9,
    y: 92 - b * 16 + c * 9,
  });
  const corners: [number, number, number][] = [];
  for (const a of [-1, 1])
    for (const b of [-1, 1]) for (const c of [-1, 1]) corners.push([a, b, c]);
  const pick = cube(last.z[0], last.z[1], last.z[2]);

  const F32 = { x0: 150, bit: 23 };
  return (
    <svg
      viewBox="0 0 1000 420"
      className="om-svg"
      role="img"
      aria-label={`Residual sign sketch; mean error over ${draws.length} draws is ${mean.toFixed(4)}`}
    >
      <text x={A.x0 - 26} y={24} className="om-h">
        stage 1 · 2 b/dim
      </text>
      <text x={A.x0 - 26} y={42} className="om-t-s">
        r = x_rot − x̂ · ‖r‖₂² = {R2.toFixed(4)}
      </text>
      {LM_LEVELS.map((l) => (
        <line
          key={l}
          x1={ax(l)}
          x2={ax(l)}
          y1={rowY(0) - 8}
          y2={rowY(15) + 8}
          stroke="#2a2a2a"
        />
      ))}
      {[-LM_T, 0, LM_T].map((t) => (
        <line
          key={t}
          x1={ax(t)}
          x2={ax(t)}
          y1={rowY(0) - 8}
          y2={rowY(15) + 8}
          className="om-rule"
        />
      ))}
      {XROT.map((x, i) => {
        const u = x * SQRT_D;
        const uh = XHAT[i] * SQRT_D;
        return (
          <g key={i}>
            <text x={A.x0 - 26} y={rowY(i) + 4} className="om-t-s">
              {i.toString(16)}
            </text>
            <line
              x1={ax(u)}
              x2={ax(uh)}
              y1={rowY(i)}
              y2={rowY(i)}
              stroke="var(--destructive)"
              strokeWidth={3}
            />
            <rect
              x={ax(uh) - 1.5}
              y={rowY(i) - 5}
              width={3}
              height={10}
              fill="var(--primary)"
            />
            <circle cx={ax(u)} cy={rowY(i)} r={2.8} fill="var(--foreground)" />
          </g>
        );
      })}
      {LM_LEVELS.map((l) => (
        <text
          key={l}
          x={ax(l)}
          y={rowY(15) + 22}
          textAnchor="middle"
          className="om-t-s"
        >
          {sf(l, 2)}
        </text>
      ))}

      <text x={B.c - 70} y={24} className="om-h">
        stage 2 · 1 b/dim
      </text>
      <text x={B.c - 70} y={42} className="om-t-s">
        α = ‖r‖₂² / ‖P_qjl·r‖₁ = {last.alpha.toFixed(4)}
      </text>
      <line
        x1={B.c}
        x2={B.c}
        y1={rowY(0) - 8}
        y2={rowY(15) + 8}
        className="om-axis"
      />
      {last.pr.map((p, i) => (
        <g key={i}>
          <rect
            x={Math.min(B.c, B.c + p * B.s)}
            y={rowY(i) - 4}
            width={Math.max(1, Math.abs(p) * B.s)}
            height={8}
            fill="#6b6b6b"
          />
          <rect
            x={518}
            y={rowY(i) - 5.5}
            width={32}
            height={11}
            className="om-cell"
            style={
              last.z[i] > 0
                ? { fill: "var(--primary)", stroke: "var(--primary)" }
                : undefined
            }
          />
          <text
            x={534}
            y={rowY(i) + 3.5}
            textAnchor="middle"
            className={last.z[i] > 0 ? "om-t-ink" : "om-t-s"}
          >
            {last.z[i] > 0 ? "+1" : "−1"}
          </text>
        </g>
      ))}
      <text x={B.c} y={rowY(15) + 22} textAnchor="middle" className="om-t-s">
        P_qjl·r
      </text>
      <text x={534} y={rowY(15) + 22} textAnchor="middle" className="om-t-s">
        z = sign
      </text>
      {/* cube corner inset */}
      {corners.map(([a, b, c]) =>
        (
          [
            [-a, b, c],
            [a, -b, c],
            [a, b, -c],
          ] as const
        )
          .filter(([a2, b2, c2]) => a2 + b2 * 2 + c2 * 4 > a + b * 2 + c * 4)
          .map(([a2, b2, c2]) => {
            const p = cube(a, b, c);
            const q = cube(a2, b2, c2);
            return (
              <line
                key={`${a}${b}${c}-${a2}${b2}${c2}`}
                x1={p.x}
                y1={p.y}
                x2={q.x}
                y2={q.y}
                stroke="#444444"
              />
            );
          }),
      )}
      <circle cx={pick.x} cy={pick.y} r={4.5} fill="var(--primary)" />
      <text x={618} y={140} textAnchor="middle" className="om-t-s">
        a cube corner
      </text>
      <text x={618} y={154} textAnchor="middle" className="om-t-s">
        (3 of 16 axes)
      </text>

      <text x={C.x0} y={24} className="om-h">
        error of α⟨z, P_qjl·w⟩ per draw
      </text>
      <text x={C.x0} y={42} className="om-t-s">
        true ⟨r, w⟩ = {f(truth, 4)} · w at {phiDeg}° to r
      </text>
      <line x1={C.x0} x2={C.x1} y1={C.cy} y2={C.cy} className="om-cursor" />
      <line
        x1={C.x0}
        x2={C.x0}
        y1={C.cy - C.h}
        y2={C.cy + C.h}
        className="om-axis"
      />
      {[-yMax, yMax].map((t) => (
        <text
          key={t}
          x={C.x0 - 6}
          y={cy(t) + 4}
          textAnchor="end"
          className="om-t-s"
        >
          {sf(t, 2)}
        </text>
      ))}
      {errs.map((e, k) => (
        <circle
          key={k}
          cx={cx(k)}
          cy={cy(e)}
          r={k === errs.length - 1 ? 3.5 : 1.8}
          fill={k === errs.length - 1 ? "var(--foreground)" : "#6b6b6b"}
        />
      ))}
      <path
        d={`M${runPts.join("L")}`}
        fill="none"
        stroke="var(--primary)"
        strokeWidth={2}
      />
      <text x={C.x0} y={C.cy + C.h + 26} className="om-big-y">
        {sf(mean, 4)}
      </text>
      <text x={C.x0} y={C.cy + C.h + 44} className="om-t">
        mean error over {draws.length} draws · sd {sd.toFixed(3)}
      </text>
      <text x={C.x0} y={C.cy + C.h + 60} className="om-t-s">
        {phiDeg === 0
          ? "w ∥ r: exact on every draw"
          : `along r: exact · ⊥ r: E[α⟨z, w⊥⟩] = 0`}
      </text>

      {/* bit budget */}
      <line x1={30} x2={970} y1={318} y2={318} className="om-grid" />
      <text x={30} y={346} className="om-t">
        f32
      </text>
      <rect
        x={F32.x0}
        y={335}
        width={32 * F32.bit}
        height={14}
        className="om-llm"
      />
      {Array.from({ length: 31 }, (_, k) => (
        <line
          key={k}
          x1={F32.x0 + (k + 1) * F32.bit}
          x2={F32.x0 + (k + 1) * F32.bit}
          y1={335}
          y2={349}
          stroke="#2a2a2a"
        />
      ))}
      <text x={F32.x0 + 32 * F32.bit + 10} y={346} className="om-t-s">
        32 b/dim
      </text>
      <text x={30} y={384} className="om-t-hi">
        Kiban-Ω
      </text>
      <rect
        x={F32.x0}
        y={373}
        width={2 * F32.bit}
        height={14}
        fill="var(--primary)"
      />
      <rect
        x={F32.x0 + 2 * F32.bit}
        y={373}
        width={F32.bit}
        height={14}
        fill="none"
        stroke="var(--primary)"
      />
      <text x={F32.x0 + 3 * F32.bit + 14} y={385} className="om-t-y">
        2 b/dim + 1 b/dim = 3 b/dim · 10.7× smaller than f32 · + 2 scalars per
        vector · zero bias
      </text>
    </svg>
  );
}

/* ---------- 4 · fastscan ---------- */

function FastScan({
  simd,
  lanes,
  running,
  lane,
  setLane,
  n,
}: {
  simd: boolean;
  lanes: number;
  running: boolean;
  lane: number | null;
  setLane: (i: number | null) => void;
  n: number;
}) {
  const L = { x0: 190, w: 30, y: 54, h: 30 };
  const K = { x0: 52, w: 28, y: 150, h: 30 };
  const R = { y: 232, h: 30 };
  const lx = (j: number) => L.x0 + j * L.w + L.w / 2;
  const kx = (j: number) => K.x0 + j * K.w + K.w / 2;
  const done = Math.floor(lanes);
  const active = lane ?? (running && !simd ? clamp(done, 0, 31) : null);
  const showAll = simd && done >= 32 && lane === null;

  // Funnel, heights by log₁₀ count.
  const fh = (c: number) => q9(8 + 10 * Math.log10(c));
  const box = [
    {
      x: 40,
      w: 250,
      c: n,
      top: `${fmtN(n)} vectors`,
      sub: "4-bit codes, scanned",
    },
    { x: 360, w: 170, c: 256, top: "top-256 pool", sub: "approximate scores" },
    {
      x: 600,
      w: 170,
      c: 256,
      top: "exact f16 rerank",
      sub: "256 dot products",
    },
    { x: 840, w: 130, c: 10, top: "exact top-10", sub: "returned" },
  ];
  const FY = 356;
  const shuffles = Math.ceil(n / 32);

  return (
    <svg
      viewBox="0 0 1000 420"
      className="om-svg"
      role="img"
      aria-label="A 16-byte lookup table, 32 transposed 4-bit codes, and one shuffle producing 32 partial scores"
    >
      <text x={40} y={24} className="om-h">
        query LUT · 16 bytes
      </text>
      <text x={40} y={L.y + 20} className="om-t-s">
        score of code c
      </text>
      <text x={40} y={L.y + 36} className="om-t-s">
        for this query
      </text>
      {LUT.map((b, j) => {
        const hit =
          (active !== null && CODES[active] === j) ||
          (showAll && CODES.includes(j));
        return (
          <g key={j}>
            <text x={lx(j)} y={L.y - 6} textAnchor="middle" className="om-t-s">
              {j.toString(16)}
            </text>
            <rect
              x={L.x0 + j * L.w}
              y={L.y}
              width={L.w - 2}
              height={L.h}
              className={hit ? "om-cell om-cell-on" : "om-cell"}
              style={hit ? { stroke: "var(--primary)" } : undefined}
            />
            <text
              x={lx(j) - 1}
              y={L.y + 19}
              textAnchor="middle"
              className={hit ? "om-t-y" : "om-t"}
            >
              {hex2(b)}
            </text>
          </g>
        );
      })}

      <rect x={706} y={30} width={264} height={92} className="om-gate-open" />
      <text x={718} y={50} className="om-t-hi">
        _mm256_shuffle_epi8
      </text>
      <text x={718} y={70} className="om-t-y">
        VPSHUFB · 32 lookups / 1 cycle
      </text>
      <text x={718} y={90} className="om-t-s">
        0 float ops
      </text>
      <text x={718} y={108} className="om-t-s">
        LUT copied into both 128-bit lanes
      </text>
      {/* lookup wires */}
      {CODES.map((c, j) => {
        const on = j === active || showAll;
        if (!on) return null;
        return (
          <line
            key={j}
            x1={kx(j)}
            y1={K.y}
            x2={lx(c)}
            y2={L.y + L.h}
            stroke="var(--primary)"
            strokeWidth={j === active ? 1.6 : 0.8}
            opacity={j === active ? 1 : 0.45}
          />
        );
      })}
      <text
        x={K.x0}
        y={K.y - 12}
        className="om-h"
        style={{ paintOrder: "stroke", stroke: "#000000", strokeWidth: 5 }}
      >
        32 vectors · 4-bit codes for one sub-space, transposed into one register
      </text>
      {CODES.map((c, j) => (
        <g
          key={j}
          onPointerEnter={() => setLane(j)}
          onPointerLeave={() => setLane(null)}
        >
          <rect
            x={K.x0 + j * K.w}
            y={K.y}
            width={K.w - 2}
            height={K.h}
            className={j === active ? "om-cell om-cell-on" : "om-cell"}
          />
          <text
            x={kx(j) - 1}
            y={K.y + 19}
            textAnchor="middle"
            className="om-t-hi"
          >
            {c.toString(16)}
          </text>
          <text
            x={kx(j) - 1}
            y={K.y + K.h + 13}
            textAnchor="middle"
            className="om-t-s"
          >
            {j % 4 === 0 ? `v${j}` : ""}
          </text>
          {j < done && (
            <line
              x1={kx(j) - 1}
              x2={kx(j) - 1}
              y1={K.y + K.h + 17}
              y2={R.y}
              stroke={j === active ? "var(--primary)" : "#2a2a2a"}
            />
          )}
          <rect
            x={K.x0 + j * K.w}
            y={R.y}
            width={K.w - 2}
            height={R.h}
            className="om-cell"
            style={
              j < done
                ? {
                    fill:
                      j === active
                        ? "var(--primary)"
                        : "rgb(255 226 74 / 0.12)",
                    stroke: "var(--primary)",
                  }
                : undefined
            }
          />
          <text
            x={kx(j) - 1}
            y={R.y + 19}
            textAnchor="middle"
            className={
              j === active && j < done
                ? "om-t-ink"
                : j < done
                  ? "om-t-y"
                  : "om-t-s"
            }
          >
            {j < done ? hex2(LUT[c]) : "··"}
          </text>
          <rect
            x={K.x0 + j * K.w}
            y={K.y}
            width={K.w}
            height={R.y + R.h - K.y}
            className="om-hit-box"
          />
        </g>
      ))}
      <text x={K.x0} y={R.y + R.h + 18} className="om-t">
        {active !== null && active < done
          ? `v${active}: code ${CODES[active].toString(16)} → LUT[${CODES[active].toString(16)}] = 0x${hex2(LUT[CODES[active]])}`
          : "32 partial scores, one byte each"}
      </text>
      <text
        x={K.x0 + 32 * K.w}
        y={R.y + R.h + 18}
        textAnchor="end"
        className={simd ? "om-t-y" : "om-t-r"}
      >
        {simd
          ? `1 instruction for all 32${done >= 32 ? " · done" : ""}`
          : `scalar: ${done} of 32 loads so far · one per lane`}
      </text>

      {/* funnel */}
      <line x1={30} x2={970} y1={298} y2={298} className="om-grid" />
      {box.map((b, k) => (
        <g key={b.top}>
          <rect
            x={b.x}
            y={FY - fh(b.c) / 2}
            width={b.w}
            height={fh(b.c)}
            className={
              k === 3
                ? "om-gate-open"
                : k === 2
                  ? "om-cell om-cell-on"
                  : "om-cell"
            }
          />
          <text
            x={b.x + b.w / 2}
            y={FY - fh(b.c) / 2 - 8}
            textAnchor="middle"
            className={k === 3 ? "om-t-y" : "om-t-hi"}
          >
            {b.top}
          </text>
          <text
            x={b.x + b.w / 2}
            y={FY + 4}
            textAnchor="middle"
            className="om-t-s"
          >
            {b.sub}
          </text>
          {k < 3 && (
            <path
              d={`M${b.x + b.w + 8} ${FY} L${box[k + 1].x - 8} ${FY} M${box[k + 1].x - 14} ${FY - 5} L${box[k + 1].x - 8} ${FY} L${box[k + 1].x - 14} ${FY + 5}`}
              fill="none"
              stroke="#6b6b6b"
              strokeWidth={1.2}
            />
          )}
        </g>
      ))}
      <text x={40} y={412} className="om-t">
        {shuffles.toLocaleString("en-US")} VPSHUFB per sub-space for N ={" "}
        {n.toLocaleString("en-US")}
      </text>
      <text x={970} y={412} textAnchor="end" className="om-t-y">
        exact work: 256 of {fmtN(n)} = {((256 / n) * 100).toPrecision(2)}% of
        the corpus
      </text>
    </svg>
  );
}
