"use client";

import { useMemo, useRef, useState } from "react";
import { W6 } from "@/lib/omega/data";
import { Fig, useFrame, useInView, useReducedMotion } from "./kit";
import {
  chainHash,
  chainSeed,
  crc32c,
  encodeParity,
  gfInv,
  gfMul,
  hex2,
  hex64,
  hex8,
  mulberry32,
  reconstruct,
} from "./math";

// fig. Ω4a: eight shards, one lane each. A write is routed by
// shard = agent_id % N, so lanes share nothing on the hot path.

const LANES = 8;
const K = 4; // PARITY_STRIPE_K

type Dot = { id: number; agent: number; p: number };

export function ShardPipeline() {
  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref);
  const reduced = useReducedMotion();
  const [dots, setDots] = useState<Dot[]>([]);
  const [frames, setFrames] = useState<number[]>(() => [
    9, 6, 11, 7, 10, 5, 12, 8,
  ]);
  const [fill, setFill] = useState<number[]>(() => [1, 2, 0, 1, 2, 0, 1, 2]);
  const rng = useRef(mulberry32(7));
  const next = useRef(0);
  const budget = useRef(0);

  useFrame(inView && !reduced, (dt) => {
    budget.current += dt * 14;
    const spawned: Dot[] = [];
    while (budget.current >= 1) {
      budget.current -= 1;
      spawned.push({
        id: next.current++,
        agent: Math.floor(rng.current() * 5000),
        p: 0,
      });
    }
    const moved = dots.map((d) => ({ ...d, p: d.p + dt * 0.55 }));
    const arrived = moved.filter((d) => d.p >= 1);
    if (arrived.length) {
      const f = fill.slice();
      const fr = frames.slice();
      for (const d of arrived) {
        const lane = d.agent % LANES;
        f[lane] += 1;
        if (f[lane] >= 3) {
          f[lane] = 0;
          fr[lane] += 1;
        }
      }
      setFill(f);
      setFrames(fr);
    }
    setDots([...moved.filter((d) => d.p < 1), ...spawned]);
  });

  const lead = W6.rows[0];
  const laneY = (l: number) => 34 + l * 30;

  return (
    <Fig
      figRef={ref}
      n="Ω4a"
      title="eight shards, eight WAL lanes, no shared writer"
      caption={
        <>
          Motion is slowed and illustrative. Measured in W6 with 8 threads:{" "}
          {lead.ops} kops/s aggregate, write p99 {lead.write[1]} µs. Each lane
          writes 4 KiB frames and, every {K} frames, one GF(2⁸) parity frame.
        </>
      }
    >
      <svg
        viewBox="0 0 1000 290"
        className="om-svg"
        role="img"
        aria-label="Writes from many agents routed to eight shards and WAL lanes"
      >
        <text x={0} y={18} className="om-h">
          agents
        </text>
        <text x={250} y={18} className="om-h">
          shard = agent_id % {LANES}
        </text>
        <text x={640} y={18} className="om-h">
          wal lane · frames ■, parity ◆
        </text>
        {Array.from({ length: LANES }, (_, l) => {
          const y = laneY(l);
          const total = frames[l];
          const shown = Array.from(
            { length: 12 },
            (_, k) => total - 11 + k,
          ).filter((n) => n >= 0);
          return (
            <g key={l}>
              <line
                x1={150}
                x2={470}
                y1={y + 10}
                y2={y + 10}
                className="om-lane"
              />
              <rect
                x={470}
                y={y}
                width={150}
                height={20}
                className="om-shard"
              />
              <text x={480} y={y + 14} className="om-t-hi">
                shard {l}
              </text>
              <text x={612} y={y + 14} textAnchor="end" className="om-t-s">
                {fill[l]}/3
              </text>
              {shown.map((n, k) => {
                const isParity = (n + 1) % (K + 1) === 0;
                return isParity ? (
                  <path
                    key={n}
                    d={`M${646 + k * 28} ${y + 10} l9 -9 l9 9 l-9 9 z`}
                    className="om-parity-dot"
                  />
                ) : (
                  <rect
                    key={n}
                    x={640 + k * 28}
                    y={y + 2}
                    width={18}
                    height={16}
                    className="om-frame-dur"
                  />
                );
              })}
            </g>
          );
        })}
        {dots.map((d) => {
          const lane = d.agent % LANES;
          const y0 = 34 + (d.agent % 240);
          const y1 = laneY(lane) + 10;
          const t = Math.min(1, d.p * 1.6);
          const x = 20 + d.p * 450;
          const y = y0 + (y1 - y0) * (t * t * (3 - 2 * t));
          return <circle key={d.id} cx={x} cy={y} r={2.6} className="om-dot" />;
        })}
        <text x={0} y={284} className="om-t-s">
          no global lock · per-lane RwLock · each lane flushes and fdatasyncs on
          its own
        </text>
      </svg>
    </Fig>
  );
}

// fig. Ω4b: one stripe of one lane, scaled down so every byte is visible:
// each 512-byte sector is drawn as 4 bytes, each 4 KiB frame as 8 sectors.
// Parity, CRC32C and chain hashes are computed with the engine's formulas.

const SECTORS = 8;
const PER = 4; // bytes shown per sector
const LEN = SECTORS * PER;
const LANE = 3;

const ORIGINAL: Uint8Array[] = (() => {
  const r = mulberry32(42);
  return Array.from({ length: K }, () =>
    Uint8Array.from({ length: LEN }, () => Math.floor(r() * 256)),
  );
})();
const PARITY = encodeParity(ORIGINAL);
const CRCS = ORIGINAL.map(crc32c);
const CHAIN = (() => {
  const out: bigint[] = [];
  let h = chainSeed(LANE);
  CRCS.forEach((crc, i) => {
    out.push(h);
    h = chainHash(h, LANE, i + 1, crc);
  });
  return out;
})();

type Tear = { frame: number; sector: number; bytes: number[] };

export function TornSectorHeal() {
  const [target, setTarget] = useState(2);
  const [tears, setTears] = useState<Tear[]>([]);
  const [heal, setHeal] = useState<number | null>(null); // progress 0..1
  const [col, setCol] = useState(5);
  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref);
  const reduced = useReducedMotion();
  const tearRng = useRef(mulberry32(1337));

  const torn = useMemo(() => {
    const frames = ORIGINAL.map((f) => f.slice());
    for (const t of tears)
      t.bytes.forEach((b, k) => (frames[t.frame][t.sector * PER + k] = b));
    return frames;
  }, [tears]);
  const bad = [...new Set(tears.map((t) => t.frame))].sort();
  const healable = bad.length === 1;
  const rebuilt = healable ? reconstruct(bad[0], torn, PARITY) : null;
  const healed = heal !== null && heal >= 1 && healable;

  useFrame(inView && heal !== null && heal < 1, (dt) => {
    if (heal === null) return;
    setHeal(Math.min(1, heal + dt / 1.6));
  });

  const view = torn.map((f, i) =>
    heal !== null && healable && i === bad[0] && rebuilt
      ? f.map((b, j) => (j / LEN < heal ? rebuilt[j] : b))
      : f,
  );
  const crcNow = view.map(crc32c);

  // Replay walks the chain and stops at the first frame that fails.
  let expected = chainSeed(LANE);
  let replayed = 0;
  const chainOk: boolean[] = [];
  for (let i = 0; i < K; i++) {
    const ok =
      crcNow[i] === CRCS[i] && expected === CHAIN[i] && chainOk.every(Boolean);
    chainOk.push(ok);
    if (ok) {
      replayed++;
      expected = chainHash(expected, LANE, i + 1, crcNow[i]);
    }
  }

  const inject = () => {
    const r = tearRng.current;
    const sector = Math.floor(r() * SECTORS);
    const bytes = Array.from({ length: PER }, () => Math.floor(r() * 256));
    setHeal(null);
    setTears((ts) => [
      ...ts.filter((t) => t.frame !== target || t.sector !== sector),
      { frame: target, sector, bytes },
    ]);
  };

  const X0 = 150;
  const SW = 78; // sector width
  const rowY = (i: number) => 52 + i * 52;
  const exactly =
    healed && rebuilt && rebuilt.every((b, j) => b === ORIGINAL[bad[0]][j]);

  // The worked equation for one byte column.
  const j = col;
  const m = bad[0];
  const terms = ORIGINAL.map((_, i) => ({
    i,
    d: view[i][j],
    prod: gfMul(view[i][j], i + 1),
  }));

  return (
    <Fig
      figRef={ref}
      n="Ω4b"
      title="a torn 512-byte sector, rebuilt from GF(2⁸) parity"
      caption={
        <>
          P = 1·D₀ ⊕ 2·D₁ ⊕ 3·D₂ ⊕ 4·D₃, byte by byte, modulo x⁸+x⁴+x³+x+1. One
          unknown frame per stripe is solvable; recovery then rechecks CRC32C
          and the lane&apos;s hash chain before replaying. Bytes are a scaled
          model; the formulas are the engine&apos;s.
        </>
      }
      controls={
        <>
          <button type="button" className="om-btn om-btn-warn" onClick={inject}>
            inject 512B sector tear into D{target}
          </button>
          <button
            type="button"
            className="om-btn om-btn-hot"
            disabled={!tears.length || heal !== null}
            onClick={() => setHeal(reduced ? 1 : 0)}
          >
            recover
          </button>
          <button
            type="button"
            className="om-btn"
            onClick={() => {
              setTears([]);
              setHeal(null);
            }}
            disabled={!tears.length}
          >
            reset
          </button>
          <span className="om-hint">
            click a frame to aim · hover a byte column
          </span>
        </>
      }
    >
      <svg
        viewBox="0 0 1000 520"
        className="om-svg"
        role="img"
        aria-label="Four WAL data frames and one parity frame, with a torn sector being reconstructed"
      >
        <text x={X0} y={20} className="om-h">
          lane {LANE}, stripe 0 · 8 sectors per frame
        </text>
        <text x={800} y={20} className="om-h">
          crc32c · chain
        </text>
        {Array.from({ length: SECTORS }, (_, s) => (
          <text
            key={s}
            x={X0 + s * SW + SW / 2}
            y={40}
            textAnchor="middle"
            className="om-t-s"
          >
            s{s}
          </text>
        ))}
        {view.map((f, i) => {
          const y = rowY(i);
          const isBad = crcNow[i] !== CRCS[i];
          const aimed = i === target;
          return (
            <g
              key={i}
              onClick={() => setTarget(i)}
              className="om-rec"
              data-sel={aimed || undefined}
            >
              <text x={0} y={y + 22} className={aimed ? "om-t-y" : "om-t-hi"}>
                D{i} · lsn {i + 1}
              </text>
              {Array.from({ length: SECTORS }, (_, s) => {
                const tornHere = tears.some(
                  (t) => t.frame === i && t.sector === s,
                );
                const fixed = tornHere && healed;
                return (
                  <g key={s}>
                    <rect
                      x={X0 + s * SW}
                      y={y}
                      width={SW - 3}
                      height={34}
                      className={
                        fixed
                          ? "om-sec-fixed"
                          : tornHere
                            ? "om-sec-torn"
                            : "om-sec"
                      }
                    />
                    {Array.from({ length: PER }, (_, k) => {
                      const idx = s * PER + k;
                      return (
                        <text
                          key={k}
                          x={X0 + s * SW + 6 + k * 17.5}
                          y={y + 22}
                          className={
                            idx === col
                              ? "om-byte om-byte-on"
                              : tornHere && !fixed
                                ? "om-byte om-byte-bad"
                                : "om-byte"
                          }
                          onPointerEnter={() => setCol(idx)}
                        >
                          {hex2(f[idx])}
                        </text>
                      );
                    })}
                  </g>
                );
              })}
              <text x={800} y={y + 14} className={isBad ? "om-t-r" : "om-t"}>
                {hex8(crcNow[i])} {isBad ? "✗" : "✓"}
              </text>
              <text
                x={800}
                y={y + 30}
                className={chainOk[i] ? "om-t-s" : "om-t-r"}
              >
                prev {hex64(CHAIN[i]).slice(0, 10)}… {chainOk[i] ? "✓" : "stop"}
              </text>
            </g>
          );
        })}
        <line
          x1={0}
          x2={1000}
          y1={rowY(K) - 9}
          y2={rowY(K) - 9}
          className="om-rule"
        />
        <text x={0} y={rowY(K) + 22} className="om-t-y">
          P · parity
        </text>
        {Array.from({ length: SECTORS }, (_, s) => (
          <g key={s}>
            <rect
              x={X0 + s * SW}
              y={rowY(K)}
              width={SW - 3}
              height={34}
              className="om-sec-parity"
            />
            {Array.from({ length: PER }, (_, k) => {
              const idx = s * PER + k;
              return (
                <text
                  key={k}
                  x={X0 + s * SW + 6 + k * 17.5}
                  y={rowY(K) + 22}
                  className={
                    idx === col ? "om-byte om-byte-on" : "om-byte om-byte-p"
                  }
                  onPointerEnter={() => setCol(idx)}
                >
                  {hex2(PARITY[idx])}
                </text>
              );
            })}
          </g>
        ))}
        <text x={800} y={rowY(K) + 22} className="om-t-s">
          separate parity file
        </text>

        {/* Worked byte */}
        <text x={0} y={340} className="om-h">
          byte {j} of every frame
        </text>
        {heal !== null && healable && m !== undefined ? (
          <>
            <text x={0} y={368} className="om-t-hi">
              D{m}[{j}] = {hex2(gfInv(m + 1))} · ( P ⊕{" "}
              {terms
                .filter((t) => t.i !== m)
                .map((t) => `${t.i + 1}·D${t.i}`)
                .join(" ⊕ ")}{" "}
              )
            </text>
            <text x={0} y={392} className="om-t">
              = {hex2(gfInv(m + 1))} · ( {hex2(PARITY[j])} ⊕{" "}
              {terms
                .filter((t) => t.i !== m)
                .map((t) => hex2(gfMul(ORIGINAL[t.i][j], t.i + 1)))
                .join(" ⊕ ")}{" "}
              ) = {rebuilt ? hex2(rebuilt[j]) : "··"}
              {"   "}({m + 1}⁻¹ = {hex2(gfInv(m + 1))} in GF(2⁸))
            </text>
          </>
        ) : (
          <>
            <text x={0} y={368} className="om-t-hi">
              P[{j}] = {terms.map((t) => `${t.i + 1}·D${t.i}`).join(" ⊕ ")}
            </text>
            <text x={0} y={392} className="om-t">
              = {ORIGINAL.map((f, i) => `${i + 1}·${hex2(f[j])}`).join(" ⊕ ")} ={" "}
              {ORIGINAL.map((f, i) => hex2(gfMul(f[j], i + 1))).join(" ⊕ ")} ={" "}
              {hex2(PARITY[j])}
            </text>
          </>
        )}

        {/* Verdict */}
        <line x1={0} x2={1000} y1={420} y2={420} className="om-rule" />
        <text
          x={0}
          y={450}
          className={
            !tears.length
              ? "om-t"
              : healed && exactly
                ? "om-big-y"
                : !healable && heal !== null
                  ? "om-big-r"
                  : heal !== null
                    ? "om-big"
                    : "om-big-r"
          }
        >
          {!tears.length
            ? "all frames verify"
            : healed && exactly
              ? "healed · bit-for-bit equal"
              : heal !== null && !healable
                ? "two unknowns, one parity"
                : heal !== null
                  ? "rebuilding…"
                  : `D${bad[0]} fails crc32c`}
        </text>
        <text x={0} y={478} className="om-t">
          {!tears.length
            ? `Chain verified from seed 0x517cc1b727220a95 ^ lane ${LANE}. Aim at a frame and tear a sector.`
            : healed && exactly
              ? `Rebuilt bytes equal the originals, CRC32C ${hex8(CRCS[bad[0]])} matches, and the chain hash links again. Replay continues through all ${K} frames.`
              : heal !== null && !healable
                ? `Healing needs exactly one bad frame per stripe. Recovery keeps the valid prefix (${replayed} frame${replayed === 1 ? "" : "s"}) and stops there, as the code does.`
                : `Without parity, replay would stop at D${bad[0]}: ${replayed} of ${K} frames survive, and every frame after the tear is unreachable.`}
        </text>
        <text x={0} y={504} className="om-t-s">
          Measured: GF(2⁸) multiply-accumulate at 60.01 GB/s in L1 with GFNI;
          1,000 durable torn-sector seeds healed with zero lost committed
          writes.
        </text>
      </svg>
    </Fig>
  );
}
