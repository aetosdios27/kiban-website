"use client";

import { useRef, useState } from "react";
import { LIGHT_CONE } from "@/lib/omega/data";
import {
  Fig,
  Range,
  clamp,
  useFrame,
  useInView,
  useReducedMotion,
} from "./kit";

// fig. Ω1a: one agent turn, drawn on a real time axis. The classic engine
// pays one fdatasync per write before it may call the model; Light-Cone
// appends, calls the model at once, and lets the flusher overlap the call.

const SYNC = LIGHT_CONE.durablePutMs; // ms, measured put_durable() p50
const PUT = LIGHT_CONE.lightPutNs / 1e6; // ms, measured Light-Cone put() p50
const TICK = LIGHT_CONE.flushIntervalMs; // ms, default background interval

const X0 = 170;
const X1 = 970;
const ZOOM = 8; // ms shown in the magnified strip

export function LightConeTimeline() {
  const [llm, setLlm] = useState(150);
  const [writes, setWrites] = useState(16);
  const [cursor, setCursor] = useState<number | null>(null);
  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref);
  const reduced = useReducedMotion();

  // Classic: the turn cannot call the model until every write is synced.
  const stall = writes * SYNC;
  const classicEnd = stall + llm;
  // Light-Cone: appends cost ~0.5 µs each; the model call starts at once.
  const appends = writes * PUT;
  // Worst phase: the writes land just after a flush, so the next swap is
  // one interval later and one fdatasync covers the whole batch.
  const durableAt = TICK + SYNC;
  const llmEnd = appends + llm;
  const gateWait = Math.max(0, durableAt - llmEnd);
  const lcEnd = llmEnd + gateWait;

  const domain = classicEnd * 1.04;
  const x = (ms: number) => X0 + (clamp(ms, 0, domain) / domain) * (X1 - X0);
  const z = (ms: number) => X0 + (clamp(ms, 0, ZOOM) / ZOOM) * (X1 - X0);

  useFrame(inView && cursor !== null, (dt) => {
    if (cursor === null) return;
    const next = cursor + (domain / 3.2) * dt;
    setCursor(next >= domain ? null : next);
  });

  const ticks = niceTicks(domain);
  const classicVisible = Math.min(writes, Math.floor(ZOOM / SYNC));

  return (
    <Fig
      figRef={ref}
      n="Ω1a"
      title="one agent turn: per-op fdatasync vs Light-Cone"
      what={
        <>
          Two timelines for the same agent turn: save some memories, then ask
          the language model. The top row waits for the disk after every single
          save before it may ask. The bottom row asks straight away and lets the
          disk catch up while the model is thinking; it only checks that
          everything is saved at the very end, before the answer leaves.
        </>
      }
      caption={
        <>
          Bar lengths are real measured medians from the benchmark SSD: about{" "}
          {SYNC.toFixed(1)} ms for one write that waits for the disk
          (put_durable), {LIGHT_CONE.lightPutNs} nanoseconds for a write that
          does not (put), and a background save every {TICK} ms. The bottom row
          is drawn at its unluckiest timing, with the writes landing just after
          a save has started.
        </>
      }
      controls={
        <>
          <Range
            label="LLM call"
            value={llm}
            min={50}
            max={1000}
            step={10}
            onChange={setLlm}
            format={(v) => `${v} ms`}
          />
          <Range
            label="writes before the call"
            value={writes}
            min={1}
            max={32}
            onChange={setWrites}
          />
          <button
            type="button"
            className="om-btn"
            onClick={() => setCursor(reduced ? null : 0)}
            disabled={reduced}
          >
            replay the turn
          </button>
        </>
      }
    >
      <svg
        viewBox="0 0 1000 470"
        className="om-svg"
        role="img"
        aria-label="Timeline of one agent turn under both commit models"
      >
        <defs>
          <pattern
            id="om1-hatch"
            width="5"
            height="5"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line x1="0" y1="0" x2="0" y2="5" className="om-hatch-r" />
          </pattern>
          <pattern
            id="om1-hatch-y"
            width="5"
            height="5"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line x1="0" y1="0" x2="0" y2="5" className="om-hatch-y" />
          </pattern>
        </defs>

        <text x={X0} y={24} className="om-h">
          the whole turn
        </text>

        {/* Classic row */}
        <text x={0} y={70} className="om-t-hi">
          per-op fdatasync
        </text>
        <text x={0} y={88} className="om-t">
          output after {fmt(classicEnd)}
        </text>
        <rect
          x={x(0)}
          y={54}
          width={Math.max(1, x(stall) - x(0))}
          height={34}
          fill="url(#om1-hatch)"
          className="om-stall"
        />
        <rect
          x={x(stall)}
          y={54}
          width={x(classicEnd) - x(stall)}
          height={34}
          className="om-llm"
        />
        <text x={x(stall) + 8} y={76} className="om-t">
          LLM call · {llm} ms
        </text>
        {stall / domain > 0.06 && (
          <text x={x(0) + 6} y={47} className="om-t-r">
            {writes} × fdatasync = {fmt(stall)} stall
          </text>
        )}
        <Emit at={x(classicEnd)} y={54} />

        {/* Light-Cone row */}
        <text x={0} y={150} className="om-t-hi">
          Light-Cone
        </text>
        <text x={0} y={168} className="om-t">
          output after {fmt(lcEnd)}
        </text>
        <rect
          x={x(appends)}
          y={134}
          width={x(llmEnd) - x(appends)}
          height={34}
          className="om-llm"
        />
        <text x={x(appends) + 8} y={156} className="om-t">
          LLM call · {llm} ms
        </text>
        <rect
          x={x(TICK)}
          y={176}
          width={Math.max(2, x(durableAt) - x(TICK))}
          height={10}
          className="om-sync"
        />
        <text x={x(durableAt) + 8} y={186} className="om-t-y">
          durable at {fmt(durableAt)}, inside the call
        </text>
        <Emit at={x(lcEnd)} y={134} gate />
        <text x={x(lcEnd) - 6} y={124} textAnchor="end" className="om-t-y">
          output_gate waits {gateWait === 0 ? "0 ms" : fmt(gateWait)}
        </text>

        {/* Axis */}
        <line x1={X0} x2={X1} y1={214} y2={214} className="om-axis" />
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={214} y2={220} className="om-axis" />
            <text x={x(t)} y={236} textAnchor="middle" className="om-t">
              {t} ms
            </text>
          </g>
        ))}
        {cursor !== null && (
          <line
            x1={x(cursor)}
            x2={x(cursor)}
            y1={40}
            y2={214}
            className="om-cursor"
          />
        )}

        {/* Saved time */}
        <text x={X1} y={262} textAnchor="end" className="om-t-hi">
          turn is {fmt(classicEnd - lcEnd)} shorter ·{" "}
          {(classicEnd / lcEnd).toFixed(2)}× · nothing is emitted before it is
          durable
        </text>

        {/* Magnified first milliseconds */}
        <line x1={0} x2={1000} y1={284} y2={284} className="om-rule" />
        <text x={X0} y={308} className="om-h">
          the first {ZOOM} ms, magnified
        </text>
        <text x={0} y={344} className="om-t-hi">
          per-op
        </text>
        {Array.from({ length: classicVisible }, (_, i) => (
          <g key={i}>
            <rect
              x={z(i * SYNC)}
              y={330}
              width={z(SYNC) - z(0) - 2}
              height={22}
              fill="url(#om1-hatch)"
              className="om-stall"
            />
            <text x={z(i * SYNC) + 4} y={325} className="om-t">
              w{i + 1}
            </text>
          </g>
        ))}
        {writes > classicVisible && (
          <text x={X1} y={366} textAnchor="end" className="om-t-r">
            +{writes - classicVisible} more sync
            {writes - classicVisible > 1 ? "s" : ""} beyond {ZOOM} ms
          </text>
        )}

        <text x={0} y={404} className="om-t-hi">
          Light-Cone
        </text>
        <text x={0} y={420} className="om-t">
          {writes} appends
        </text>
        {Array.from({ length: writes }, (_, i) => (
          <line
            key={i}
            x1={z(0) + 1 + i * 0.6}
            x2={z(0) + 1 + i * 0.6}
            y1={392 - i * 0.9}
            y2={410}
            className="om-token"
          />
        ))}
        <text x={z(0) + 26} y={402} className="om-t">
          {(appends * 1000).toFixed(1)} µs total, tokens returned
        </text>
        {[0, 1, 2, 3, 4].map((k) => (
          <g key={k}>
            <line
              x1={z(k * TICK)}
              x2={z(k * TICK)}
              y1={420}
              y2={448}
              className="om-tick"
            />
          </g>
        ))}
        <text x={z(0)} y={464} className="om-t">
          flusher ticks every {TICK} ms
        </text>
        <rect
          x={z(TICK)}
          y={426}
          width={z(durableAt) - z(TICK)}
          height={16}
          fill="url(#om1-hatch-y)"
          className="om-syncz"
        />
        <text x={z(durableAt) + 8} y={438} className="om-t-y">
          one fdatasync covers all {writes} writes
        </text>
        <line
          x1={z(durableAt)}
          x2={z(durableAt)}
          y1={384}
          y2={448}
          className="om-frontier"
        />
      </svg>
    </Fig>
  );
}

function Emit({ at, y, gate }: { at: number; y: number; gate?: boolean }) {
  return (
    <g className={gate ? "om-emit om-emit-gate" : "om-emit"}>
      <line x1={at} x2={at} y1={y - 6} y2={y + 40} />
      <path d={`M${at + 2} ${y + 11} l10 6 l-10 6 z`} />
    </g>
  );
}

function fmt(ms: number) {
  if (ms < 1) return `${(ms * 1000).toFixed(1)} µs`;
  if (ms < 100) return `${ms.toFixed(1)} ms`;
  return `${ms.toFixed(0)} ms`;
}

function niceTicks(domain: number) {
  const steps = [5, 10, 25, 50, 100, 200, 250, 500];
  const step = steps.find((s) => domain / s <= 6) ?? 500;
  const out: number[] = [];
  for (let t = 0; t <= domain; t += step) out.push(t);
  return out;
}

// fig. Ω1b: transitive durability across lanes. A token vector is a join
// semilattice under elementwise max; output_gate waits on every lane in it.

const LANES = 4;
type World = {
  appended: number[];
  durable: number[];
  a: number[];
  b: number[];
  gate: "idle" | "waiting" | "released";
  note: string;
  pulse?: { who: "a" | "b"; lane: number };
};

const START: World = {
  appended: [5, 3, 2, 4],
  durable: [5, 3, 2, 4],
  a: [0, 0, 0, 0],
  b: [0, 0, 0, 0],
  gate: "idle",
  note: "Four lanes, everything saved so far. Both cores hold an empty receipt, [0, 0, 0, 0]: they depend on nothing yet.",
};

const STEPS = [
  "core A · put_new on lane 0",
  "core B · reads A's memory",
  "core B · put_new on lane 2",
  "core B · output_gate(vec_B)",
  "flusher · lane 2 fdatasync",
  "flusher · lane 0 fdatasync",
];

function world(step: number, join: boolean): World {
  const w: World = structuredClone(START);
  const gate = () => {
    const need = w.b
      .map((lsn, lane) => ({ lsn, lane }))
      .filter(({ lsn, lane }) => lsn > w.durable[lane]);
    w.gate = need.length ? "waiting" : "released";
    return need.map((n) => n.lane);
  };
  if (step >= 1) {
    w.appended[0] = 6;
    w.a[0] = 6;
    w.note =
      "A's write returns at once with a receipt for lane 0, entry 6. Lane 0 holds it in memory, but it is not on disk yet.";
    w.pulse = { who: "a", lane: 0 };
  }
  if (step >= 2) {
    if (join) w.b = w.b.map((v, i) => Math.max(v, w.a[i]));
    w.note = join
      ? "B read A's write, so B merges A's receipt into its own, slot by slot, keeping the larger number: [max(0,6), 0, 0, 0] = [6, 0, 0, 0]. Whatever B says next depends on lane 0, entry 6."
      : "Without the join, B reads A's write but keeps no record of it. B's receipt is still [0, 0, 0, 0].";
    w.pulse = join ? { who: "b", lane: 0 } : undefined;
  }
  if (step >= 3) {
    w.appended[2] = 3;
    w.b[2] = 3;
    w.note = join
      ? "B writes on lane 2, entry 3, and records that too: B's receipt is now [6, 0, 3, 0]."
      : "B writes on lane 2, entry 3: B's receipt is [0, 0, 3, 0]. The dependency on lane 0 has been forgotten.";
    w.pulse = { who: "b", lane: 2 };
  }
  if (step >= 4) {
    const lanes = gate();
    w.note = `B wants to reply. output_gate compares B's receipt with how far each lane has been saved. It must wait on lane${lanes.length > 1 ? "s" : ""} ${lanes.join(" and ")}.`;
    w.pulse = undefined;
  }
  if (step >= 5) {
    w.durable[2] = 3;
    const lanes = gate();
    w.note =
      w.gate === "released"
        ? "Lane 2 is saved, so a gate that only looks at B's own lane opens. B's reply leaves the process, built on A's write, which is still only in memory. A crash now erases a fact the world has already seen."
        : `Lane 2 is saved. The gate still holds: lane ${lanes.join(", ")} has not been saved up to entry ${w.b[lanes[0]]}.`;
  }
  if (step >= 6) {
    w.durable[0] = 6;
    gate();
    w.note = join
      ? "Lane 0 is saved. Every entry on B's receipt is on disk, and only now does B's reply leave. A crash at any step loses nothing the world saw."
      : "Lane 0 syncs eventually, but the reply had already left before it did.";
  }
  return w;
}

export function CausalTaint() {
  const [step, setStep] = useState(0);
  const [join, setJoin] = useState(true);
  const [crashed, setCrashed] = useState(false);
  const w = world(step, join);
  const leaked = !join && step >= 5;

  // What a crash right now would lose: appended but not yet durable.
  const lost = w.appended.map((a, i) => a > w.durable[i]);
  const emitted = w.gate === "released";
  // B's reply depends on A's write from step 2 on; losing it after the
  // reply left is the one failure external synchrony exists to prevent.
  const unsafe = crashed && emitted && lost[0] && step >= 2;

  const go = (next: number) => {
    setCrashed(false);
    setStep(clamp(next, 0, STEPS.length));
  };

  return (
    <Fig
      n="Ω1b"
      title="CausalTokenVec: durability that follows causality across lanes"
      what={
        <>
          Four append-only logs (lanes) on the left. Each square is one entry,
          numbered by its position in that lane (its LSN). Hollow squares are
          written but not yet saved to disk; filled squares are saved. In the
          middle, each core keeps a receipt: for every lane, the highest entry
          number it depends on. Step through the story, then press{" "}
          <i>remove the join</i> and <i>crash here</i> to see what goes wrong
          without it.
        </>
      }
      caption="A core's receipt (its token vector) lists, per lane, the highest entry number it depends on. When a core reads another core's write, it merges that core's receipt into its own by taking the larger number in each slot. The engine's crash simulator checks exactly this rule across 10,000 randomised cross-lane crashes."
      controls={
        <>
          <button
            type="button"
            className="om-btn"
            onClick={() => go(step - 1)}
            disabled={step === 0}
          >
            ◂ back
          </button>
          <button
            type="button"
            className="om-btn om-btn-hot"
            onClick={() => go(step + 1)}
            disabled={step === STEPS.length}
          >
            {step < STEPS.length ? `step: ${STEPS[step]}` : "done"}
          </button>
          <button
            type="button"
            className="om-btn"
            onClick={() => setCrashed((c) => !c)}
            data-on={crashed || undefined}
          >
            {crashed ? "undo crash" : "crash here"}
          </button>
          <button
            type="button"
            className="om-btn"
            onClick={() => {
              setJoin((j) => !j);
              setCrashed(false);
            }}
            data-on={!join || undefined}
          >
            {join ? "remove the join" : "restore the join"}
          </button>
          <button type="button" className="om-btn" onClick={() => go(0)}>
            reset
          </button>
        </>
      }
    >
      <svg
        viewBox="0 0 1000 330"
        className="om-svg"
        role="img"
        aria-label="Four WAL lanes with appended and durable LSNs, and two cores' token vectors"
      >
        <text x={0} y={22} className="om-h">
          log lanes · written □ saved to disk ■
        </text>
        {Array.from({ length: LANES }, (_, lane) => {
          const y = 44 + lane * 44;
          const hot = w.b[lane] > 0 || w.a[lane] > 0;
          return (
            <g key={lane}>
              <text x={0} y={y + 20} className={hot ? "om-t-y" : "om-t"}>
                lane {lane}
              </text>
              {Array.from({ length: 7 }, (_, k) => {
                const lsn = k + 1;
                const isAppended = lsn <= w.appended[lane];
                const isDurable = lsn <= w.durable[lane];
                const isLost = crashed && isAppended && !isDurable;
                return (
                  <g key={k}>
                    <rect
                      x={80 + k * 40}
                      y={y}
                      width={34}
                      height={28}
                      className={
                        isLost
                          ? "om-frame-lost"
                          : isDurable
                            ? "om-frame-dur"
                            : isAppended
                              ? "om-frame-app"
                              : "om-frame-empty"
                      }
                    />
                    {isAppended && (
                      <text
                        x={80 + k * 40 + 17}
                        y={y + 19}
                        textAnchor="middle"
                        className={
                          isDurable ? "om-t-ink" : isLost ? "om-t-r" : "om-t-hi"
                        }
                      >
                        {lsn}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* Token vectors */}
        <Vec
          x={420}
          y={44}
          label="core A's receipt (vec_A)"
          v={w.a}
          pulse={w.pulse?.who === "a" ? w.pulse.lane : -1}
        />
        <Vec
          x={420}
          y={150}
          label="core B's receipt (vec_B)"
          v={w.b}
          pulse={w.pulse?.who === "b" ? w.pulse.lane : -1}
          durable={step >= 4 ? w.durable : undefined}
        />

        {/* Gate */}
        <g transform="translate(720 44)">
          <rect
            width={280}
            height={116}
            className={
              w.gate === "released"
                ? leaked
                  ? "om-gate-leak"
                  : "om-gate-open"
                : w.gate === "waiting"
                  ? "om-gate-wait"
                  : "om-gate-idle"
            }
          />
          <text x={16} y={28} className="om-t-hi">
            output_gate(vec_B)
          </text>
          <text
            x={16}
            y={62}
            className={
              w.gate === "released"
                ? leaked
                  ? "om-big-r"
                  : "om-big-y"
                : w.gate === "waiting"
                  ? "om-big"
                  : "om-big-dim"
            }
          >
            {w.gate === "idle"
              ? "not called"
              : w.gate === "waiting"
                ? "waiting"
                : leaked
                  ? "released early"
                  : "released"}
          </text>
          <text x={16} y={92} className="om-t">
            {w.gate === "idle"
              ? "B has nothing to emit yet"
              : "every lane saved up to B's receipt?"}
          </text>
        </g>

        {crashed && (
          <g transform="translate(720 176)">
            <text x={0} y={16} className={unsafe ? "om-t-r" : "om-t-y"}>
              {unsafe
                ? "crash: the reply was seen,"
                : emitted
                  ? "crash: nothing the world"
                  : "crash: unsynced writes lost,"}
            </text>
            <text x={0} y={34} className={unsafe ? "om-t-r" : "om-t-y"}>
              {unsafe
                ? "but A's write is gone"
                : emitted
                  ? "saw is lost"
                  : "but nothing was emitted"}
            </text>
          </g>
        )}

        <foreignObject x={0} y={246} width={1000} height={84}>
          <p className="om-note">
            <b>{step === 0 ? "start" : STEPS[step - 1]}.</b> {w.note}
          </p>
        </foreignObject>
      </svg>
    </Fig>
  );
}

function Vec({
  x,
  y,
  label,
  v,
  pulse,
  durable,
}: {
  x: number;
  y: number;
  label: string;
  v: number[];
  pulse: number;
  durable?: number[];
}) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <text x={0} y={-8} className="om-t">
        {label}
      </text>
      {v.map((lsn, i) => {
        const pending = durable && lsn > durable[i];
        return (
          <g key={i}>
            <rect
              x={i * 64}
              y={0}
              width={58}
              height={48}
              className={
                i === pulse
                  ? "om-cell om-cell-pulse"
                  : pending
                    ? "om-cell om-cell-wait"
                    : lsn
                      ? "om-cell om-cell-on"
                      : "om-cell"
              }
            />
            <text
              x={i * 64 + 29}
              y={31}
              textAnchor="middle"
              className={lsn ? "om-cell-v" : "om-cell-z"}
            >
              {lsn}
            </text>
            <text x={i * 64 + 29} y={64} textAnchor="middle" className="om-t-s">
              L{i}
            </text>
          </g>
        );
      })}
    </g>
  );
}
