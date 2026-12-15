"use client";

import { useMemo, useRef, useState } from "react";
import { W6 } from "@/lib/omega/data";
import {
  Fig,
  Range,
  Segments,
  useFrame,
  useInView,
  useReducedMotion,
} from "./kit";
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
      what={
        <>
          Each dot is one memory being written by one of thousands of agents.
          The agent&apos;s number, divided by 8, leaves a remainder from 0 to 7,
          and that remainder picks its shard: a private lane with its own log.
          Because no two lanes share anything, they never wait for each other.
          On the right, squares are log frames and diamonds are the parity
          frames that let a lane repair a damaged frame.
        </>
      }
      caption={
        <>
          The motion is slowed down and illustrative. Measured with 8 threads
          (workload W6): {lead.ops} thousand operations per second in total, and
          99% of writes finish within {lead.write[1]} µs. Each lane writes 4 KiB
          frames and adds one parity frame after every {K}.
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

// The warm-up puzzle: four small numbers and their total.
const NUMS = [3, 5, 8, 4];

type Stage = "sum" | "xor" | "gf";

export function TornSectorHeal() {
  const [stage, setStage] = useState<Stage>("sum");
  const [missing, setMissing] = useState(2);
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
      what={
        stage === "sum" ? (
          <>
            Step 1, the idea: four numbers and their total. Click any number to
            hide it. Knowing the total, you can always work out the one that is
            missing.
          </>
        ) : stage === "xor" ? (
          <>
            Step 2, the same idea with bytes. One byte from each of four log
            frames, written out as 8 bits, and a parity byte made with XOR
            (&ldquo;are these bits different?&rdquo;) instead of addition. Click
            a row to lose it; XOR the survivors with the parity and it comes
            back. Slide to try other bytes.
          </>
        ) : (
          <>
            Step 3, the engine. Four log frames (D0 to D3) and their parity
            frame (P), shrunk so every byte fits on screen. Click a frame to aim
            at it, tear one of its sectors as a power cut would, then press
            recover. The right column shows each frame&apos;s checksum and its
            link to the frame before.
          </>
        )
      }
      caption={
        stage === "gf" ? (
          <>
            The parity byte is P = 1·D₀ ⊕ 2·D₁ ⊕ 3·D₂ ⊕ 4·D₃, computed byte by
            byte, where ⊕ is XOR and &ldquo;·&rdquo; is multiplication in the
            256-value field GF(2⁸). For one missing frame, plain XOR (step 2)
            would already be enough; the weights are the general Reed–Solomon
            form the engine uses. After rebuilding, recovery rechecks the
            frame&apos;s checksum and hash chain before replaying it. Byte
            values are a scaled model; the formulas are the engine&apos;s.
          </>
        ) : stage === "xor" ? (
          <>
            XOR is addition with the carries thrown away, one bit at a time. It
            never overflows a byte, and it undoes itself: anything XORed with
            itself is 0, so XORing the survivors with the parity cancels them
            and leaves only the missing byte.
          </>
        ) : (
          <>
            This is the whole idea behind parity: store one extra summary value,
            and any one lost value can be solved for. The next two steps only
            change what &ldquo;add&rdquo; means so that it works on bytes.
          </>
        )
      }
      controls={
        <>
          <Segments
            label="step"
            value={stage}
            onChange={setStage}
            options={[
              { id: "sum", label: "1 · sum puzzle" },
              { id: "xor", label: "2 · bytes & XOR" },
              { id: "gf", label: "3 · the engine, GF(2⁸)" },
            ]}
          />
          {stage === "xor" && (
            <Range
              label="byte"
              value={col}
              min={0}
              max={LEN - 1}
              onChange={setCol}
            />
          )}
          {stage !== "gf" && (
            <span className="om-hint">
              click a {stage === "sum" ? "number" : "row"} to hide it
            </span>
          )}
          {stage === "gf" && (
            <>
              <button
                type="button"
                className="om-btn om-btn-warn"
                onClick={inject}
              >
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
          )}
        </>
      }
    >
      {stage === "sum" ? (
        <SumPuzzle missing={missing} setMissing={setMissing} />
      ) : stage === "xor" ? (
        <XorStep col={col} missing={missing} setMissing={setMissing} />
      ) : (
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
                  prev {hex64(CHAIN[i]).slice(0, 10)}…{" "}
                  {chainOk[i] ? "✓" : "stop"}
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
                = {ORIGINAL.map((f, i) => `${i + 1}·${hex2(f[j])}`).join(" ⊕ ")}{" "}
                = {ORIGINAL.map((f, i) => hex2(gfMul(f[j], i + 1))).join(" ⊕ ")}{" "}
                = {hex2(PARITY[j])}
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
      )}
    </Fig>
  );
}

// Step 1: the missing-number puzzle. One total recovers any one number.
function SumPuzzle({
  missing,
  setMissing,
}: {
  missing: number;
  setMissing: (i: number) => void;
}) {
  const total = NUMS.reduce((a, b) => a + b, 0);
  const others = NUMS.filter((_, i) => i !== missing);
  return (
    <svg
      viewBox="0 0 1000 300"
      className="om-svg"
      role="img"
      aria-label={`Four numbers adding to ${total}, one hidden and solved for`}
    >
      <text x={40} y={24} className="om-h">
        four numbers · and one extra: their total
      </text>
      {NUMS.map((n, i) => {
        const hidden = i === missing;
        const x = 40 + i * 150;
        return (
          <g
            key={i}
            className="om-rec"
            data-sel={hidden || undefined}
            onClick={() => setMissing(i)}
          >
            <rect
              x={x}
              y={50}
              width={120}
              height={90}
              className={hidden ? "om-sec-torn" : "om-sec"}
            />
            <text
              x={x + 60}
              y={108}
              textAnchor="middle"
              className={hidden ? "om-big-r" : "om-big"}
            >
              {hidden ? "?" : n}
            </text>
            <text x={x + 60} y={160} textAnchor="middle" className="om-t-s">
              number {i + 1}
            </text>
          </g>
        );
      })}
      <text x={650} y={108} textAnchor="middle" className="om-big-dim">
        →
      </text>
      <rect x={700} y={50} width={160} height={90} className="om-sec-parity" />
      <text x={780} y={108} textAnchor="middle" className="om-big-y">
        {total}
      </text>
      <text x={780} y={160} textAnchor="middle" className="om-t-s">
        total (the parity)
      </text>
      <line x1={0} x2={1000} y1={186} y2={186} className="om-rule" />
      <text x={40} y={222} className="om-t-hi">
        ? = {total} − {others.join(" − ")} = {NUMS[missing]}
      </text>
      <text x={40} y={252} className="om-t">
        Any one number can go missing and the total brings it back. Two missing
        is two unknowns and one equation: not enough.
      </text>
      <text x={40} y={280} className="om-t-s">
        Frames hold bytes (0 to 255), and adding bytes overflows: 200 + 100 =
        300 does not fit. Step 2 swaps addition for XOR, which never overflows.
      </text>
    </svg>
  );
}

// Step 2: plain XOR parity on one real byte column of the four frames.
function XorStep({
  col,
  missing,
  setMissing,
}: {
  col: number;
  missing: number;
  setMissing: (i: number) => void;
}) {
  const bytes = ORIGINAL.map((f) => f[col]);
  const xor = bytes.reduce((a, b) => a ^ b, 0);
  const sum = bytes.reduce((a, b) => a + b, 0);
  const rebuilt = bytes.reduce((a, b, i) => (i === missing ? a : a ^ b), xor);
  const BX = 230;
  const BW = 52;
  const rowY = (i: number) => 44 + i * 44;
  const bitsOf = (v: number) =>
    Array.from({ length: 8 }, (_, k) => (v >> (7 - k)) & 1);
  const row = (
    label: string,
    v: number | null,
    y: number,
    cls: string,
    key: string | number,
    onClick?: () => void,
  ) => (
    <g key={key} className="om-rec" onClick={onClick}>
      <text x={0} y={y + 22} className="om-t-hi">
        {label}
      </text>
      {bitsOf(v ?? 0).map((b, k) => (
        <g key={k}>
          <rect
            x={BX + k * BW}
            y={y}
            width={BW - 4}
            height={32}
            className={v === null ? "om-sec-torn" : cls}
          />
          <text
            x={BX + k * BW + (BW - 4) / 2}
            y={y + 22}
            textAnchor="middle"
            className={v === null ? "om-t-r" : b ? "om-t-y" : "om-t-s"}
          >
            {v === null ? "?" : b}
          </text>
        </g>
      ))}
      <text x={BX + 8 * BW + 20} y={y + 22} className="om-t">
        {v === null ? "lost" : `0x${hex2(v)} = ${v}`}
      </text>
    </g>
  );
  return (
    <svg
      viewBox="0 0 1000 380"
      className="om-svg"
      role="img"
      aria-label={`Byte ${col} of four frames in binary, an XOR parity byte, and one lost byte rebuilt`}
    >
      <text x={BX} y={22} className="om-h">
        byte {col} of each frame, as 8 bits
      </text>
      {bytes.map((v, i) =>
        row(
          `D${i}[${col}]`,
          i === missing ? null : v,
          rowY(i),
          "om-sec",
          i,
          () => setMissing(i),
        ),
      )}
      <line
        x1={0}
        x2={1000}
        y1={rowY(K) - 4}
        y2={rowY(K) - 4}
        className="om-rule"
      />
      {row("P = XOR of all", xor, rowY(K) + 6, "om-sec-parity", "p")}
      <text x={0} y={294} className="om-t-hi">
        D{missing}[{col}] = P ⊕{" "}
        {bytes
          .map((_, i) => i)
          .filter((i) => i !== missing)
          .map((i) => `D${i}`)
          .join(" ⊕ ")}{" "}
        = 0x{hex2(rebuilt)}{" "}
        {rebuilt === bytes[missing] ? "✓ matches the original" : "✗"}
      </text>
      <text x={0} y={324} className="om-t">
        Each bit column has an even number of 1s once P is included, so a lost
        bit is whatever makes its column even again.
      </text>
      <text x={0} y={352} className="om-t-s">
        Plain sum of these four bytes = {sum}
        {sum > 255
          ? `, which needs ${Math.ceil(Math.log2(sum + 1))} bits and would not fit in a byte.`
          : ". It fits this time, but four bytes can add to 1,020, which needs 10 bits."}{" "}
        Wrapping around at 256 fits, but breaks division, which step 3 needs.
      </text>
    </svg>
  );
}
