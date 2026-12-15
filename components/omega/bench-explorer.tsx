"use client";

import { useState } from "react";
import {
  BLOCK_SHOWDOWN,
  DURABLE_HELIX,
  HERB,
  MODE_LABEL,
  NEGATIVE,
  W14,
  W6,
  W7,
  omegaSource,
  type Mode,
} from "@/lib/omega/data";
import { Fig, Segments, us } from "./kit";

// fig. Ω5: the head-to-head tables from the README, drawn rather than
// listed. Latency is shown as a tail (p50 dot, bar to p99, tick at p999) on a
// log axis, because the interesting differences span four decades.

type Row = {
  name: string;
  mode?: Mode;
  lead?: boolean;
  values: number[];
  extra?: string;
};
type Metric = {
  id: string;
  label: string;
  unit: string;
  better: "higher" | "lower";
  kind: "bar" | "tail";
  rows: Row[];
  fmt: (v: number) => string;
};

const kops = (v: number) => `${v.toFixed(2)} kops/s`;
const mb = (v: number) => `${v.toFixed(2)} MB`;
const pct = (v: number) => `${v.toFixed(1)}%`;

const TABS: {
  id: string;
  label: string;
  title: string;
  setup: string;
  contract: string;
  metrics: Metric[];
}[] = [
  {
    id: "w6",
    label: "W6 · 8 threads",
    title: W6.title,
    setup: W6.setup,
    contract: W6.contract,
    metrics: [
      {
        id: "ops",
        label: "throughput",
        unit: "kops/s",
        better: "higher",
        kind: "bar",
        fmt: kops,
        rows: W6.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: [r.ops],
        })),
      },
      {
        id: "write",
        label: "write tail",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: W6.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: r.write,
        })),
      },
      {
        id: "read",
        label: "read tail",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: W6.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: r.read,
        })),
      },
    ],
  },
  {
    id: "w7",
    label: "W7 · 500k cold",
    title: W7.title,
    setup: W7.setup,
    contract: W7.contract,
    metrics: [
      {
        id: "id",
        label: "ID recall",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: W7.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: r.id,
        })),
      },
      {
        id: "recent",
        label: "newest-10",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: W7.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: r.recent,
        })),
      },
      {
        id: "decay",
        label: "decay-10",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: W7.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: r.decay,
        })),
      },
      {
        id: "rss",
        label: "peak RSS",
        unit: "MiB",
        better: "lower",
        kind: "bar",
        fmt: (v) => `${v.toFixed(1)} MiB`,
        rows: W7.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: [r.rss],
        })),
      },
      {
        id: "disk",
        label: "disk",
        unit: "MB",
        better: "lower",
        kind: "bar",
        fmt: (v) => `${v.toFixed(1)} MB`,
        rows: W7.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: r.diskCold ? [r.disk, r.diskCold] : [r.disk],
          extra: r.diskCold ? `${r.diskCold} MB after compact()` : undefined,
        })),
      },
    ],
  },
  {
    id: "w14",
    label: "W1–W4 · one thread",
    title: W14.title,
    setup: W14.setup,
    contract: W14.contract,
    metrics: [
      {
        id: "ingest",
        label: "W1 ingest",
        unit: "kops/s",
        better: "higher",
        kind: "bar",
        fmt: kops,
        rows: W14.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: [r.ingest],
        })),
      },
      {
        id: "ingestP50",
        label: "W1 write p50",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: W14.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: [r.ingestP50],
        })),
      },
      {
        id: "id",
        label: "W2 ID",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: W14.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: r.id,
        })),
      },
      {
        id: "recent",
        label: "W3 newest-10",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: W14.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: r.recent,
        })),
      },
      {
        id: "decay",
        label: "W4 decay-10",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: W14.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: r.decay,
        })),
      },
      {
        id: "disk",
        label: "disk",
        unit: "MB",
        better: "lower",
        kind: "bar",
        fmt: mb,
        rows: W14.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: r.diskCold ? [r.disk, r.diskCold] : [r.disk],
          extra: r.diskCold ? `${r.diskCold} MB after compact()` : undefined,
        })),
      },
    ],
  },
  {
    id: "durable",
    label: "Durable · vs Helix",
    title: DURABLE_HELIX.title,
    setup: DURABLE_HELIX.setup,
    contract: DURABLE_HELIX.contract,
    metrics: [
      {
        id: "ops8t",
        label: "8-thread sync",
        unit: "kops/s",
        better: "higher",
        kind: "bar",
        fmt: kops,
        rows: DURABLE_HELIX.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: [r.ops8t],
        })),
      },
      {
        id: "ingest1t",
        label: "1-thread sync",
        unit: "kops/s",
        better: "higher",
        kind: "bar",
        fmt: kops,
        rows: DURABLE_HELIX.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: [r.ingest1t],
        })),
      },
      {
        id: "writeTail",
        label: "1T write p50/p99",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: DURABLE_HELIX.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: [r.writeP50, r.writeP99],
        })),
      },
      {
        id: "idTail",
        label: "ID read p50/p99",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: DURABLE_HELIX.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: [r.idP50, r.idP99],
        })),
      },
      {
        id: "disk",
        label: "disk (10k writes)",
        unit: "MB",
        better: "lower",
        kind: "bar",
        fmt: mb,
        rows: DURABLE_HELIX.rows.map((r) => ({
          name: r.name,
          mode: r.mode,
          lead: r.lead,
          values: [r.disk],
        })),
      },
    ],
  },
  {
    id: "block",
    label: "Block · vs Vector DBs",
    title: BLOCK_SHOWDOWN.title,
    setup: BLOCK_SHOWDOWN.setup,
    contract: BLOCK_SHOWDOWN.contract,
    metrics: [
      {
        id: "ingestP50",
        label: "write p50",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: BLOCK_SHOWDOWN.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: [r.ingestP50],
        })),
      },
      {
        id: "searchP50",
        label: "768d search p50",
        unit: "µs",
        better: "lower",
        kind: "tail",
        fmt: us,
        rows: BLOCK_SHOWDOWN.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: [r.searchP50],
        })),
      },
      {
        id: "disk",
        label: "disk",
        unit: "MB",
        better: "lower",
        kind: "bar",
        fmt: mb,
        rows: BLOCK_SHOWDOWN.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: [r.disk],
        })),
      },
    ],
  },
  {
    id: "herb",
    label: "HERB · 815q",
    title: HERB.title,
    setup: HERB.setup,
    contract: HERB.contract,
    metrics: [
      {
        id: "cover50",
        label: "cover@50",
        unit: "%",
        better: "higher",
        kind: "bar",
        fmt: pct,
        rows: HERB.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: [r.cover50],
        })),
      },
      {
        id: "cover20",
        label: "cover@20",
        unit: "%",
        better: "higher",
        kind: "bar",
        fmt: pct,
        rows: HERB.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: [r.cover20],
        })),
      },
      {
        id: "cover10",
        label: "cover@10",
        unit: "%",
        better: "higher",
        kind: "bar",
        fmt: pct,
        rows: HERB.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: [r.cover10],
        })),
      },
      {
        id: "cite20",
        label: "cite@20",
        unit: "%",
        better: "higher",
        kind: "bar",
        fmt: pct,
        rows: HERB.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: [r.cite20],
        })),
      },
      {
        id: "cite50",
        label: "cite@50",
        unit: "%",
        better: "higher",
        kind: "bar",
        fmt: pct,
        rows: HERB.rows.map((r) => ({
          name: r.name,
          lead: r.lead,
          values: [r.cite50],
        })),
      },
    ],
  },
];

const NAME_W = 250;
const X0 = NAME_W + 10;
const X1 = 900;
const ROW_H = 40;

export function BenchExplorer() {
  const [tab, setTab] = useState("w6");
  const [metricId, setMetricId] = useState("ops");
  const [log, setLog] = useState(true);
  const [hover, setHover] = useState<number | null>(null);

  const current = TABS.find((t) => t.id === tab);
  const metric =
    current?.metrics.find((m) => m.id === metricId) ?? current?.metrics[0];

  const pick = (id: string) => {
    setTab(id);
    setHover(null);
    const next = TABS.find((t) => t.id === id);
    if (next) setMetricId(next.metrics[0].id);
  };

  return (
    <Fig
      n="Ω6"
      title="the head-to-head, and what we lost"
      what={
        <>
          Kiban-Ω against LMDB, SQLite, HelixDB, ChromaDB, Qdrant Local, Mem0
          OSS, and Vector/Hybrid RAG on Salesforce HERB. Pick a workload on the
          top row and a measurement below it. For speed charts, each row&apos;s
          dot is a typical request (the median) and the line stretches out to
          the slow 1-in-100 and 1-in-1,000 requests, so shorter and further left
          is better. Yellow is Kiban-Ω. The last tab lists where Kiban-Ω lost.
        </>
      }
      caption={
        <>
          Every value is copied from the engine&apos;s{" "}
          <a href={omegaSource("BENCHMARKS.md")}>BENCHMARKS.md at commit a86533d</a>,
          measured on one laptop-class Intel Core Ultra 9 185H with a real
          encrypted NVMe SSD, and every read was checked against what was
          written.
        </>
      }
    >
      <div className="om-bench-tabs">
        <Segments
          label="workload"
          value={tab}
          onChange={pick}
          options={[
            ...TABS.map((t) => ({ id: t.id, label: t.label })),
            { id: "neg", label: "what we lost" },
          ]}
        />
      </div>
      {current && metric ? (
        <div className="om-bench">
          <div className="om-bench-head">
            <p>
              <b>{current.title}.</b> {current.setup}
            </p>
            <p className="om-contract">
              <span>durability contract</span> {current.contract}
            </p>
          </div>
          <div className="om-bench-bar">
            <Segments
              label="metric"
              value={metric.id}
              onChange={(id) => {
                setMetricId(id);
                setHover(null);
              }}
              options={current.metrics.map((m) => ({
                id: m.id,
                label: m.label,
              }))}
            />
            {metric.kind === "bar" && (
              <button
                type="button"
                className="om-btn"
                data-on={log || undefined}
                onClick={() => setLog((l) => !l)}
              >
                {log ? "log scale" : "linear scale"}
              </button>
            )}
            <span className="om-hint">{metric.better} is better</span>
          </div>
          <Chart
            metric={metric}
            log={metric.kind === "tail" || log}
            hover={hover}
            setHover={setHover}
          />
          {(metric.kind === "tail" || log) && (
            <p className="om-scale-note">
              <b>Reading the log scale:</b> the axis is stretched so each equal
              step to the right is ten times more than the last (1, 10, 100,
              1,000).{" "}
              {metric.kind === "tail" ? (
                <>
                  A dot one gridline further right is not &ldquo;a bit
                  slower&rdquo;; it is ten times slower. Two gridlines is a
                  hundred times. That is the only way to fit a half-microsecond
                  answer and a multi-millisecond one on the same chart.
                </>
              ) : (
                <>
                  A bar that reaches one gridline further is not &ldquo;a bit
                  bigger&rdquo;; it is ten times bigger. Switch to linear scale
                  to see the raw proportions.
                </>
              )}
            </p>
          )}
          <p className="om-readout">
            {hover !== null && metric.rows[hover] ? (
              <>
                <b>{metric.rows[hover].name}</b>
                {metric.rows[hover].mode && (
                  <> · {MODE_LABEL[metric.rows[hover].mode!]}</>
                )}{" "}
                ·{" "}
                {metric.kind === "tail"
                  ? metric.rows[hover].values
                      .map(
                        (v, i) =>
                          `${["p50", "p99", "p999"][i]} ${metric.fmt(v)}`,
                      )
                      .join(" · ")
                  : metric.fmt(metric.rows[hover].values[0])}
                {metric.rows[hover].extra && <> · {metric.rows[hover].extra}</>}
              </>
            ) : (
              <>hover a row for its exact values</>
            )}
          </p>
          {metric.rows.some((r) => r.mode) && (
            <ul className="om-legend">
              <li data-mode="external">{MODE_LABEL.external}</li>
              <li data-mode="async">{MODE_LABEL.async}</li>
              <li data-mode="sync">{MODE_LABEL.sync}</li>
            </ul>
          )}
        </div>
      ) : (
        <Losses />
      )}
    </Fig>
  );
}

function Chart({
  metric,
  log,
  hover,
  setHover,
}: {
  metric: Metric;
  log: boolean;
  hover: number | null;
  setHover: (i: number | null) => void;
}) {
  const all = metric.rows.flatMap((r) => r.values);
  const max = Math.max(...all);
  const min = Math.min(...all);
  const lo = log ? 10 ** Math.floor(Math.log10(min)) : 0;
  const hi = log ? 10 ** Math.ceil(Math.log10(max)) : max * 1.08;
  const x = (v: number) =>
    log
      ? X0 +
        ((Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))) *
          (X1 - X0)
      : X0 + (v / hi) * (X1 - X0);
  const ticks = log
    ? Array.from(
        { length: Math.round(Math.log10(hi / lo)) + 1 },
        (_, i) => lo * 10 ** i,
      )
    : [0, 0.25, 0.5, 0.75, 1].map((f) => f * hi);
  const height = metric.rows.length * ROW_H + 50;
  const best =
    metric.better === "higher"
      ? Math.max(...metric.rows.map((r) => r.values[0]))
      : Math.min(...metric.rows.map((r) => r.values[0]));

  return (
    <svg
      viewBox={`0 0 1000 ${height}`}
      className="om-svg"
      role="img"
      aria-label={`${metric.label} by engine`}
    >
      <defs>
        <pattern
          id="om5-hatch"
          width="5"
          height="5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2="5" className="om-hatch-g" />
        </pattern>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line
            x1={x(t)}
            x2={x(t)}
            y1={6}
            y2={height - 34}
            className="om-grid"
          />
          <text x={x(t)} y={height - 16} textAnchor="middle" className="om-t-s">
            {metric.unit === "µs"
              ? us(t)
              : t >= 1
                ? Math.round(t).toLocaleString("en")
                : t}
          </text>
        </g>
      ))}
      {metric.rows.map((r, i) => {
        const y = 10 + i * ROW_H;
        const mode = r.mode ?? (r.lead ? "lead" : "plain");
        const dim = hover !== null && hover !== i;
        const isBest = r.values[0] === best;
        return (
          <g
            key={r.name}
            opacity={dim ? 0.35 : 1}
            onPointerEnter={() => setHover(i)}
            onPointerLeave={() => setHover(null)}
            className="om-row"
            data-mode={mode}
          >
            <rect
              x={0}
              y={y - 4}
              width={1000}
              height={ROW_H}
              className="om-row-hit"
            />
            <text
              x={NAME_W}
              y={y + 18}
              textAnchor="end"
              className={r.lead ? "om-t-y" : "om-t-hi"}
            >
              {r.name}
            </text>
            {metric.kind === "bar" ? (
              <>
                <rect
                  x={X0}
                  y={y + 4}
                  width={Math.max(2, x(r.values[0]) - X0)}
                  height={20}
                  className="om-bar"
                />
                {r.values[1] !== undefined && (
                  <rect
                    x={X0}
                    y={y + 4}
                    width={Math.max(2, x(r.values[1]) - X0)}
                    height={20}
                    className="om-bar-cold"
                  />
                )}
                <text
                  x={x(r.values[0]) + 8}
                  y={y + 19}
                  className={isBest ? "om-t-y" : "om-t"}
                >
                  {metric.fmt(r.values[0])}
                  {r.values[1] !== undefined
                    ? ` → ${metric.fmt(r.values[1])}`
                    : ""}
                </text>
              </>
            ) : (
              <>
                {r.values.length > 1 && (
                  <line
                    x1={x(r.values[0])}
                    x2={x(r.values[1])}
                    y1={y + 14}
                    y2={y + 14}
                    className="om-tail"
                  />
                )}
                {r.values[2] !== undefined && (
                  <>
                    <line
                      x1={x(r.values[1])}
                      x2={x(r.values[2])}
                      y1={y + 14}
                      y2={y + 14}
                      className="om-tail-far"
                    />
                    <line
                      x1={x(r.values[2])}
                      x2={x(r.values[2])}
                      y1={y + 7}
                      y2={y + 21}
                      className="om-tail-far"
                    />
                  </>
                )}
                {r.values[1] !== undefined && (
                  <line
                    x1={x(r.values[1])}
                    x2={x(r.values[1])}
                    y1={y + 5}
                    y2={y + 23}
                    className="om-tail"
                  />
                )}
                <circle
                  cx={x(r.values[0])}
                  cy={y + 14}
                  r={6}
                  className="om-p50"
                />
                <text
                  x={Math.max(...r.values.map(x)) + 12}
                  y={y + 19}
                  className={isBest ? "om-t-y" : "om-t"}
                >
                  {metric.fmt(r.values[0])}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function Losses() {
  return (
    <div className="om-losses">
      <p className="om-bench-head">
        Non-winning designs stay in the tree, tested, and documented. These are
        the ones that lost, with the numbers that beat them.
      </p>
      <ol>
        {NEGATIVE.map((n) => (
          <li key={n.id}>
            <h4>{n.title}</h4>
            <dl>
              <div>
                <dt>Kiban-Ω</dt>
                <dd className="om-lost">{n.ours}</dd>
              </div>
              <div>
                <dt>beaten by</dt>
                <dd>{n.theirs}</dd>
              </div>
            </dl>
            <p>{n.why}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
