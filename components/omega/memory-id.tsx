"use client";

import { motion } from "motion/react";
import { useState } from "react";
import { Fig } from "./kit";
import { checkBits, crc32c, hex8, lenClass, packHex } from "./math";

// fig. Ω3: a MemoryId is its own index. The 128 bits name the epoch, arena,
// offset and length class of the record, plus 32 check bits that bind them
// to the payload's CRC32C. GC moves records without changing a single bit:
// old offsets resolve through a rank1 over the arena's live-granule bitmap.

const FIELDS = [
  {
    id: "epoch",
    bits: 24,
    hi: 127,
    note: "Manifold epoch the record was minted in.",
  },
  {
    id: "arena_id",
    bits: 24,
    hi: 103,
    note: "Global arena: local · N + shard. The shard is arena_id mod N, so no lookup is needed to route a read.",
  },
  {
    id: "offset",
    bits: 40,
    hi: 79,
    note: "Byte offset inside the arena. Records start on 16-byte granules, which is what makes the GC remap a rank.",
  },
  {
    id: "len_class",
    bits: 8,
    hi: 39,
    note: "Payload length: exact below 64 bytes, then 64 + bit length.",
  },
  {
    id: "check_bits",
    bits: 32,
    hi: 31,
    note: "A 64-bit mix of every coordinate and the payload CRC32C, folded to 32 bits. A forged or stale ID fails verification.",
  },
] as const;
type FieldId = (typeof FIELDS)[number]["id"];

const GRANULE = 16;
const HEADER = 28;
const SHARDS = 8;
const SHARD = 5;
const OLD_ARENA = 2 * SHARDS + SHARD; // local arena 2 on shard 5
const NEW_ARENA = 3 * SHARDS + SHARD; // the fresh arena GC copies into
const EPOCH = 1;

const TEXT =
  "user prefers Rust storage engines; meeting moved to thursday; the deploy key rotates monthly; agent 42 summarised the incident; ";
const payload = (len: number, seed: number) =>
  new TextEncoder().encode((TEXT.slice(seed % 40) + TEXT + TEXT).slice(0, len));

// Minted length is what the ID encodes. Compressed records were shrunk in
// place by compaction, leaving slack granules behind them.
const RECORDS = [
  { minted: 20, stored: 20, compressed: false },
  { minted: 100, stored: 100, compressed: false },
  { minted: 80, stored: 52, compressed: true },
  { minted: 36, stored: 36, compressed: false },
  { minted: 84, stored: 68, compressed: true },
  { minted: 4, stored: 4, compressed: false },
  { minted: 84, stored: 84, compressed: false },
].reduce<
  {
    i: number;
    start: number;
    span: number;
    slack: number;
    minted: number;
    stored: number;
    compressed: boolean;
    crc: number;
    lc: number;
    check: number;
  }[]
>((acc, r, i) => {
  const prev = acc.at(-1);
  const start = prev ? prev.start + prev.span + prev.slack : 0;
  const granules = (len: number) => Math.ceil((HEADER + len) / GRANULE);
  const span = granules(r.stored);
  const slack = granules(r.minted) - span;
  const crc = crc32c(payload(r.minted, i * 7));
  const lc = lenClass(r.minted);
  const check = checkBits(EPOCH, OLD_ARENA, start * GRANULE, lc, crc);
  acc.push({ i, start, span, slack, ...r, crc, lc, check });
  return acc;
}, []);
const TOTAL = RECORDS.reduce((n, r) => n + r.span + r.slack, 0);

const AX0 = 20;
const AX1 = 980;
const GW = (AX1 - AX0) / TOTAL;
const gx = (g: number) => AX0 + g * GW;

export function MemoryIdFigure() {
  const [selected, setSelected] = useState(2);
  const [dead, setDead] = useState<Set<number>>(() => new Set([1, 5]));
  const [phase, setPhase] = useState(0);
  const [field, setField] = useState<FieldId | null>(null);

  const rec = RECORDS[selected];
  const values: Record<FieldId, number> = {
    epoch: EPOCH,
    arena_id: OLD_ARENA,
    offset: rec.start * GRANULE,
    len_class: rec.lc,
    check_bits: rec.check,
  };
  const hex = packHex(EPOCH, OLD_ARENA, rec.start * GRANULE, rec.lc, rec.check);
  const bits = BigInt(`0x${hex}`).toString(2).padStart(128, "0");

  // Live bitmap: every granule a live record's aligned length covers. Slack
  // and dead records stay 0, which is how GC squeezes them out.
  const live = new Array<boolean>(TOTAL).fill(false);
  for (const r of RECORDS)
    if (!dead.has(r.i))
      for (let g = r.start; g < r.start + r.span; g++) live[g] = true;
  const rankBefore = (g: number) => live.slice(0, g).filter(Boolean).length;
  const target = (r: (typeof RECORDS)[number]) => rankBefore(r.start);

  const isLive = !dead.has(selected);
  const g = rec.start;
  const rank = rankBefore(g);

  const toggle = () => {
    setPhase(0);
    setDead((d) => {
      const next = new Set(d);
      if (next.has(selected)) next.delete(selected);
      else next.add(selected);
      return next;
    });
  };

  const BIT_X0 = 20;
  const BW = (980 - BIT_X0) / 128;

  return (
    <Fig
      n="Ω3"
      title="the 128-bit MemoryId, and GC that never changes it"
      what={
        <>
          Top: one record&apos;s ID, drawn as its 128 bits and split into the
          fields that say where the record lives. Middle: the storage area
          (arena), cut into 16-byte slots (granules), with seven records in it.
          Delete a record or two, then step through garbage collection: the
          survivors slide left to close the gaps, like a queue stepping forward,
          and the last panel shows how the old ID still finds its record&apos;s
          new spot by counting the live slots in front of it.
        </>
      }
      caption={
        <>
          The ID and its check bits are computed live with the engine&apos;s own
          functions, and record sizes are to scale: each slot is 16 bytes and
          each record carries a 28-byte header. A record&apos;s new position is
          simply &ldquo;how many live slots came before it&rdquo;, which the
          engine counts with a few machine instructions; the details are in the
          engineers&apos; note under this figure.
        </>
      }
      controls={
        <>
          <button type="button" className="om-btn" onClick={toggle}>
            {dead.has(selected)
              ? `restore r${selected}`
              : `delete r${selected}`}
          </button>
          <button
            type="button"
            className="om-btn om-btn-hot"
            onClick={() => setPhase((p) => Math.min(3, p + 1))}
            disabled={phase === 3}
          >
            {
              [
                "gc: mark live granules",
                "gc: copy live records in order",
                "gc: drop old bytes, install remap",
                "gc done",
              ][phase]
            }
          </button>
          <button
            type="button"
            className="om-btn"
            onClick={() => setPhase(0)}
            disabled={phase === 0}
          >
            reset gc
          </button>
          <span className="om-hint">click a record to inspect its ID</span>
        </>
      }
    >
      <svg
        viewBox="0 0 1000 560"
        className="om-svg"
        role="img"
        aria-label="Bit fields of a MemoryId above an arena being compacted"
      >
        <defs>
          <pattern
            id="om3-hatch"
            width="5"
            height="5"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line x1="0" y1="0" x2="0" y2="5" className="om-hatch-y" />
          </pattern>
        </defs>
        {/* The 128 bits */}
        <text x={BIT_X0} y={20} className="om-h">
          MemoryId(r{selected}) = 0x{hex}
        </text>
        {FIELDS.map((fd) => {
          const from = 127 - fd.hi;
          const x = BIT_X0 + from * BW;
          const w = fd.bits * BW;
          const on = field === fd.id;
          const end = fd.id === "check_bits";
          return (
            <g
              key={fd.id}
              onPointerEnter={() => setField(fd.id)}
              onPointerLeave={() => setField(null)}
              className="om-field"
              data-on={on || undefined}
            >
              <rect
                x={x}
                y={32}
                width={w}
                height={46}
                className="om-field-box"
              />
              {Array.from({ length: fd.bits }, (_, k) => {
                const bit = bits[from + k];
                return (
                  <rect
                    key={k}
                    x={x + k * BW + 0.8}
                    y={44}
                    width={BW - 1.6}
                    height={22}
                    className={bit === "1" ? "om-bit-1" : "om-bit-0"}
                  />
                );
              })}
              <text
                x={end ? x + w - 4 : x + 4}
                y={96}
                textAnchor={end ? "end" : "start"}
                className={on ? "om-t-y" : "om-t-hi"}
              >
                {fd.id}
              </text>
              <text
                x={end ? x + w - 4 : x + 4}
                y={112}
                textAnchor={end ? "end" : "start"}
                className="om-t-s"
              >
                {fd.bits}b · {fd.hi}–{fd.hi - fd.bits + 1}
              </text>
              <text
                x={end ? x + w - 4 : x + 4}
                y={128}
                textAnchor={end ? "end" : "start"}
                className="om-t"
              >
                {fd.id === "check_bits"
                  ? `0x${hex8(values[fd.id])}`
                  : values[fd.id]}
              </text>
            </g>
          );
        })}
        <text x={BIT_X0} y={154} className="om-t">
          {field
            ? FIELDS.find((fd) => fd.id === field)!.note
            : `arena ${OLD_ARENA} = local 2 · ${SHARDS} + shard ${SHARD} · len_class ${rec.lc} encodes the ${rec.minted}-byte payload it was minted with · hover a field`}
        </text>

        {/* Old arena */}
        <text x={AX0} y={196} className="om-h">
          arena {OLD_ARENA}{" "}
          {phase >= 3
            ? "· old bytes dropped, only the live map kept"
            : "· old arena, in 16-byte slots"}
        </text>
        <g opacity={phase >= 3 ? 0.35 : 1}>
          {RECORDS.map((r) => {
            const isDead = dead.has(r.i);
            const sel = r.i === selected;
            return (
              <g
                key={r.i}
                onClick={() => setSelected(r.i)}
                className="om-rec"
                data-sel={sel || undefined}
              >
                <rect
                  x={gx(r.start)}
                  y={208}
                  width={r.span * GW - 2}
                  height={44}
                  className={
                    isDead
                      ? "om-rec-dead"
                      : r.compressed
                        ? "om-rec-comp"
                        : "om-rec-raw"
                  }
                />
                {r.slack > 0 && (
                  <rect
                    x={gx(r.start + r.span)}
                    y={208}
                    width={r.slack * GW - 2}
                    height={44}
                    className="om-rec-slack"
                  />
                )}
                <text
                  x={gx(r.start) + 6}
                  y={226}
                  className={isDead ? "om-t-s" : "om-t-hi"}
                >
                  r{r.i}
                </text>
                <text x={gx(r.start) + 6} y={243} className="om-t-s">
                  {isDead ? "dead" : r.compressed ? "rANS" : "raw"}
                </text>
                {r.slack > 1 && (
                  <text x={gx(r.start + r.span) + 5} y={243} className="om-t-s">
                    slack
                  </text>
                )}
              </g>
            );
          })}
          {Array.from({ length: TOTAL + 1 }, (_, k) => (
            <line
              key={k}
              x1={gx(k)}
              x2={gx(k)}
              y1={252}
              y2={258}
              className="om-tick"
            />
          ))}
        </g>

        {/* Live bitmap */}
        {phase >= 1 && (
          <g>
            <text x={AX0} y={282} className="om-t">
              live map
            </text>
            {live.map((on, k) => {
              const counted = phase >= 3 && isLive && k < g;
              return (
                <g key={k}>
                  <rect
                    x={gx(k) + 1}
                    y={290}
                    width={GW - 3}
                    height={18}
                    className={
                      counted
                        ? on
                          ? "om-bit-count"
                          : "om-bit-0"
                        : on
                          ? "om-bit-1"
                          : "om-bit-0"
                    }
                  />
                  <text
                    x={gx(k) + GW / 2 - 1}
                    y={303}
                    textAnchor="middle"
                    className={on ? "om-t-ink" : "om-t-s"}
                  >
                    {on ? 1 : 0}
                  </text>
                </g>
              );
            })}
            {phase >= 3 && (
              <line
                x1={gx(g)}
                x2={gx(g)}
                y1={284}
                y2={314}
                className="om-cursor"
              />
            )}
          </g>
        )}

        {/* New arena */}
        <text x={AX0} y={348} className="om-h">
          arena {NEW_ARENA}{" "}
          {phase >= 2
            ? "· new arena: survivors, same order, gaps closed"
            : "· new arena, empty"}
        </text>
        <rect
          x={AX0}
          y={360}
          width={AX1 - AX0}
          height={44}
          className="om-arena-empty"
        />
        {RECORDS.filter((r) => !dead.has(r.i)).map((r) => {
          const copied = phase >= 2;
          const x = copied ? gx(target(r)) : gx(r.start);
          const y = copied ? 360 : 208;
          return (
            <motion.g
              key={r.i}
              initial={false}
              animate={{ x, y, opacity: copied ? 1 : 0 }}
              transition={{ duration: 0.9, ease: [0.2, 0.7, 0.2, 1] }}
              onClick={() => setSelected(r.i)}
              className="om-rec"
              data-sel={r.i === selected || undefined}
            >
              <rect
                x={0}
                y={0}
                width={r.span * GW - 2}
                height={44}
                className={r.compressed ? "om-rec-comp" : "om-rec-raw"}
              />
              <text x={6} y={18} className="om-t-hi">
                r{r.i}
              </text>
              <text x={6} y={35} className="om-t-s">
                {r.compressed ? "rANS" : "raw"}
              </text>
            </motion.g>
          );
        })}

        {/* Resolve */}
        <text x={AX0} y={446} className="om-h">
          reading r{selected} by its old ID after gc
        </text>
        {phase < 3 ? (
          <text x={AX0} y={474} className="om-t">
            Before GC: the ID says arena {OLD_ARENA}, byte {g * GRANULE}. Jump
            there, check the stored ID and checksum, return. No search.
          </text>
        ) : isLive ? (
          <>
            <text x={AX0} y={474} className="om-t-hi">
              old slot g = {g * GRANULE} / 16 = {g} · live slots before it:
              rank1(live map, {g}) = {rank}
            </text>
            <text x={AX0} y={498} className="om-t-y">
              new_offset = base 0 + {rank} · 16 = {rank * GRANULE} in arena{" "}
              {NEW_ARENA}
              {rec.compressed ? " · FLAG_COMPRESSED kept" : ""}
            </text>
            <text x={AX0} y={522} className="om-t">
              The caller&apos;s ID is unchanged, bit for bit. The stored ID and
              checksum 0x{hex8(rec.crc)} are still verified on the read.
            </text>
          </>
        ) : (
          <text x={AX0} y={474} className="om-t-r">
            r{selected} was deleted before GC: its slots are 0 in the live map,
            so the lookup finds nothing and the read reports not found.
          </text>
        )}
        <text x={AX0} y={550} className="om-t-s">
          {RECORDS.filter((r) => !dead.has(r.i)).length} live of{" "}
          {RECORDS.length} records · {live.filter(Boolean).length} of {TOTAL}{" "}
          slots kept · map cost: 1 bit per slot + one 32-bit count per 256 slots
        </text>
      </svg>
    </Fig>
  );
}
