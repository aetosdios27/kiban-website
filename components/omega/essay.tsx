"use client";

import Link from "next/link";
import { Mark } from "@/components/library/essays/kit";
import { Term } from "@/components/library/term";
import {
  DECAY,
  LIGHT_CONE,
  OMEGA_REPO,
  VERIFY,
  W14,
  W6,
  W7,
  omegaSource,
} from "@/lib/omega/data";
import { BenchExplorer } from "./bench-explorer";
import { DecayProof } from "./decay";
import { CausalTaint, LightConeTimeline } from "./light-cone";
import { MemoryIdFigure } from "./memory-id";
import { ShardPipeline, TornSectorHeal } from "./parity";

export function OmegaEssay() {
  const omega = W6.rows[0];
  const lmdbAsync = W6.rows[1];
  const cold = W7.rows[0];
  const single = W14.rows[0];
  return (
    <main id="main-content" className="es om">
      <header className="es-head">
        <p className="lib-crumb">
          <Link href="/library">library</Link> · new engine
        </p>
        <h1>
          storage as <span className="px">algebra.</span>
        </h1>
        <p className="es-lead">
          Kiban-Ω is an embedded engine for one workload: many agents writing
          and recalling memories at once. Five ideas carry it, and each is a
          small piece of algebra that lets the engine skip work other engines do
          on every call.
        </p>
        <p className="lib-meta">
          14 min read · kiban-omega at{" "}
          <a
            href={`${OMEGA_REPO}/tree/35ab06769cca6bfb7a26d3704bcf660b2c8322bf`}
          >
            35ab067
          </a>{" "}
          · <a href={OMEGA_REPO}>source on GitHub</a>
        </p>
      </header>

      <div className="es-body">
        <p>
          Kiban, the LSM engine the rest of this site describes, is a general
          store. Kiban-Ω is a different engine, written from scratch in Rust for
          agent memory. It stores ordered byte keys and byte values, links into
          your process, and has two core dependencies, <code>blake3</code> and{" "}
          <code>libc</code>. It ships a C ABI, Python bindings and a stdio MCP
          server.
        </p>
        <p>
          The workload is narrow on purpose. In each turn an agent writes a few
          memories, recalls some by ID, asks for its newest ten and its ten most
          important, and then calls a language model that takes somewhere
          between fifty milliseconds and a second to answer. Thousands of agents
          do this at once.
        </p>
        <p>
          General-purpose engines were shaped by a different job. They sync
          every commit before returning, serialise writers behind one lock, and
          answer a ranked question by walking an index. Each of those is the
          right call for a bank ledger.{" "}
          <Mark>For an agent fleet, each one is paid for and never used.</Mark>
        </p>

        <h2>durable before it is seen</h2>
        <p>
          An <Term id="fdatasync" /> on the benchmark NVMe costs about a
          millisecond. An engine that syncs every write makes the agent pay that
          millisecond per memory, in series, before it is allowed to call the
          model. Then the model takes hundreds of milliseconds, during which the
          disk sits idle.
        </p>
        <p>
          The way out is an old idea from operating systems, external synchrony:
          a write only has to be durable before anything that depends on it
          becomes visible outside the process. Nobody can observe a memory that
          was lost before it influenced an output. So <code>put_new()</code>{" "}
          appends to a lane of the <Term id="WAL" />, returns a{" "}
          <code>DurabilityToken</code> at once, and a background flusher swaps
          the lane&apos;s double buffer and syncs it every{" "}
          {LIGHT_CONE.flushIntervalMs} ms. Before any reply, tool call or MCP
          response leaves, <code>output_gate()</code> waits until every token it
          carries is on media.
        </p>
      </div>

      <LightConeTimeline />

      <div className="es-body">
        <p>
          The measured numbers are not close. A Light-Cone <code>put()</code>{" "}
          returns in {LIGHT_CONE.lightPutNs} ns at the median; a synced{" "}
          <code>put_durable()</code> takes {LIGHT_CONE.durablePutMs} ms,{" "}
          {LIGHT_CONE.speedup.toLocaleString("en")}× longer. With synthetic
          model calls of 50, 300 and 1,000 ms, every gate in the benchmark was
          already satisfied by the time the call returned. The longest wait was
          zero.
        </p>
        <p>
          There is a catch, and it is the interesting part. Agents read each
          other&apos;s memories. If core B reads a write that core A made on
          lane 0, then writes on lane 2 and replies, it is not enough to wait
          for lane 2. B&apos;s reply was built on A&apos;s write, and a crash
          could still erase it.
        </p>
        <p>
          So a token is not a number but a vector, one LSN per lane, and reading
          someone else&apos;s write merges their vector into yours by
          elementwise max. That merge is a join: associative, commutative and
          idempotent. The order in which cores merge does not matter, and
          merging the same thing twice changes nothing.{" "}
          <Mark>
            Durability follows causality without a single global counter.
          </Mark>
        </p>
      </div>

      <CausalTaint />

      <div className="es-body">
        <p>
          This is a different promise from per-operation durability, and the
          benchmarks label it that way. If your program emits output without
          passing it through <code>output_gate()</code>, the guarantee does not
          cover it. Where Kiban-Ω is compared with engines that sync every
          write, the same engine is also measured syncing every write.
        </p>

        <h2>a ranking that never moves</h2>
        <p>
          Agents forget gracefully. A memory starts with an importance s₀ at
          time t₀ and fades as s₀·e<sup>−λ(t−t₀)</sup>. &quot;The ten most
          important memories right now&quot; is therefore a question whose
          answer seems to change every instant. The obvious implementation
          rescores everything at query time and keeps a heap. At 100,000
          memories that took {DECAY.warmNaiveNs.toLocaleString("en")} ns.
        </p>
        <p>
          Take the logarithm and the problem falls apart. The log of the score
          splits into two terms. The first, ln s₀ + λt₀, is known the moment the
          memory is written and never changes. The second, −λt, is the same for
          every memory that shares a decay rate. Subtracting the same number
          from every item cannot change their order.{" "}
          <Mark>The ranking at write time is the ranking forever.</Mark> Drag
          the time slider and watch the right-hand panel: every arrow is the
          same length.
        </p>
      </div>

      <DecayProof />

      <div className="es-body">
        <p>
          Kiban-Ω stores the first term as a <code>RankKey</code>, an f64 mapped
          into a u64 so that integer order matches float order: flip the sign
          bit of a positive value, flip every bit of a negative one. Comparisons
          are then plain integer compares, and <code>DecayTopK&lt;10&gt;</code>{" "}
          is a fixed {DECAY.crystalBytes}-byte structure that keeps the ten
          largest keys. Reading it costs {DECAY.warmCrystalNs} ns warm, against
          the rescore&apos;s {DECAY.warmNaiveNs.toLocaleString("en")}.
        </p>
        <p>
          Two details keep it honest. λt grows without bound, so keys are stored
          relative to a base time and periodically rebased by subtracting one
          constant from all of them, which again preserves order; a test replays
          ten years of monthly rebases to check f64 precision. And the trick
          needs one λ per agent. Toggle &quot;λ per memory&quot; in the figure
          to see why: the arrows stop being equal and the order starts to swap.
          Changing an agent&apos;s λ is a real re-rank, and the engine treats it
          as one.
        </p>
        <p>
          Because an agent lives in exactly one shard, a decayed top-10 is one
          shard-local load: {single.decay[0]} µs <Term id="p50" /> over 50,000
          records, and {cold.decay[0]} µs over 500,000 records that do not fit
          in cache. The newest-10 query uses the same kind of bounded top-K
          crystal, keyed by timestamp instead of decay.
        </p>

        <h2>an id that is its own index</h2>
        <p>
          Most engines answer &quot;get record X&quot; by searching for X.
          Kiban-Ω never has to, because it chose X. <code>put_new()</code>{" "}
          returns a 128-bit <code>MemoryId</code> that encodes where the record
          lives: an epoch, an arena, a byte offset and a length class, plus 32
          check bits that bind those coordinates to the CRC32C of the payload. A
          read decodes the ID, loads the record, checks the stored ID and the
          CRC, and returns. There is no tree to walk.
        </p>
        <p>
          The hard part is garbage collection. Deleted records leave holes, and
          an arena has to be compacted, which moves records. But an ID, once
          handed out, may already sit in another memory or in a model&apos;s
          context window. It must never change.
        </p>
        <p>
          The answer is to move records in order and remember only which 16-byte
          granules were live. A record&apos;s new offset is then the number of
          live granules before its old one, a rank query over a bitmap, answered
          with <code>POPCNT</code> and a small directory of running counts.{" "}
          <Mark>The ID stays the same; the address is computed.</Mark>
        </p>
      </div>

      <MemoryIdFigure />

      <div className="es-body">
        <p>
          The remap costs one bit per 16 bytes plus one 32-bit count per 256
          granules, under one percent of the arena. Over 100,000 records with
          half deleted and relocated, lookups through it take 60 ns at the
          median with 1.4858 bytes of remap per key, 21.2× less than the
          explicit table it replaced. Compressed records keep their{" "}
          <code>FLAG_COMPRESSED</code> bit through the move, and the slack they
          left when compaction shrank them is squeezed out. An earlier version
          got exactly that wrong; the fix and its test landed in{" "}
          <a href={`${OMEGA_REPO}/commit/17b462d`}>17b462d</a>.
        </p>

        <h2>sharded, compressed, self-healing</h2>
        <p>
          Every agent is routed by <code>agent_id % N</code> to one of N shards.
          Each shard owns its own value arenas, query crystals, decayed top-10
          and WAL lane, so two agents on different shards share nothing on the
          hot path. Arena IDs interleave as <code>local · N + shard</code>, so
          even a bare <code>MemoryId</code> says which shard to ask.
        </p>
      </div>

      <ShardPipeline />

      <div className="es-body">
        <p>
          Records start raw, so recent memories read in {single.id[0]} µs. The
          default policy, <code>HotRawColdRans</code>, lets{" "}
          <code>compact()</code> recode cold records with an order-1 rANS
          natural-language coder, at 3.82 bits per character, and deduplicate
          exact and near copies with BLAKE3 and MinHash. Over 500,000 records
          that took the footprint from {cold.disk} MB to {cold.diskCold} MB,
          0.969× the raw payload with WAL framing, indexes and parity included.
          Cold reads pay for it: about 2.45 µs to decode.
        </p>
        <p>
          The WAL is written as 4 KiB frames, each with its own CRC32C and a
          hash that chains it to the frame before. A power cut can tear a frame
          mid-write, leaving one 512-byte sector stale. The checksum catches
          that, and the chain stops replay at the first bad frame, which on its
          own would throw away every committed write after it. So every four
          frames, the lane also writes a parity frame: the sum of the four, each
          scaled by a different constant, in the field GF(2⁸).
        </p>
      </div>

      <TornSectorHeal />

      <div className="es-body">
        <p>
          Because the constants 1 to 4 are distinct and non-zero, any one
          missing frame can be solved for: subtract the known frames from the
          parity and divide by the missing frame&apos;s constant. Addition in
          GF(2⁸) is XOR and multiplication is a single <code>GFNI</code>{" "}
          instruction per 32 bytes, which is why healing runs at memory speed.
          Two tears in one stripe are two unknowns and one equation; recovery
          then keeps the valid prefix, and the figure shows that too. Parity
          here repairs torn sectors after a crash. It is not replication and
          does not survive a lost device.
        </p>

        <h2>the numbers</h2>
        <p>
          The head-to-head runs on one laptop-class CPU with a 24 MiB{" "}
          <Term id="LLC" />, over a real NVMe behind dm-crypt and btrfs, never
          tmpfs. Competitors are tuned: <Term id="LMDB" /> with dedicated
          recency and rank databases, SQLite in WAL mode with composite indexes
          and a large mmap, each in both its async and fully synced modes. Every
          read is verified against its payload, and every engine is reopened and
          checked record by record.
        </p>
        <p>
          With eight threads on a mixed agent workload, Kiban-Ω reaches{" "}
          <b>{omega.ops} kops/s</b>, {(omega.ops / lmdbAsync.ops).toFixed(2)}×
          LMDB with syncing turned off, with a write <Term id="p99" /> of{" "}
          {omega.write[1]} µs against {lmdbAsync.write[1]} µs. That comparison
          is between two contracts, external synchrony and none, and it is
          labelled as such. Over 500,000 records on cold cache it recalls by ID
          in {cold.id[0]} µs, newest-10 in {cold.recent[0]} µs and decayed
          top-10 in {cold.decay[0]} µs.
        </p>
      </div>

      <BenchExplorer />

      <div className="es-body">
        <h2>what it lost</h2>
        <p>
          Single-threaded bulk ingest is the clearest loss. Every{" "}
          <code>put_new()</code> frames its record for the WAL, updates parity
          and maintains live crystal state, and engines without that bookkeeping
          win: LMDB without sync ingests {W14.rows[2].ingest} kops/s against
          Kiban-Ω&apos;s {single.ingest}. SQLite holds less in memory at 500,000
          records, {W7.rows[2].rss} <Term id="RSS">MiB of RSS</Term> against{" "}
          {cold.rss}, while using 2.65× the disk. Fractional cascading and a
          sort-then-sweep batch path were built, measured slower, and left off
          the hot path. All of them stay in the repository, tested.
        </p>

        <h2>how it is checked</h2>
        <p>
          A deterministic simulator models a volatile page cache, per-lane
          fdatasync, reordered unsynced frames, duplicate replay, torn 512-byte
          and 4 KiB sectors in data and parity, a blocking gate with a live
          flusher, and crashes mid-compaction. It runs{" "}
          {VERIFY.crashSeeds.toLocaleString("en")} seeds:{" "}
          {VERIFY.singleLane.toLocaleString("en")} single-lane crashes,{" "}
          {VERIFY.crossLane.toLocaleString("en")} cross-lane causal-taint
          crashes, {VERIFY.tornSectors.toLocaleString("en")} torn-sector heals
          and {VERIFY.e2e.toLocaleString("en")} end-to-end runs. None of them
          has lost a write that passed <code>output_gate()</code> or{" "}
          <code>sync()</code>. Every SIMD kernel has a scalar twin and a
          property test that they agree bit for bit.
        </p>
        <p>
          The limits are stated as plainly.{" "}
          <Mark>
            A simulator is not a power cut, and physical fault injection is
            still future work.
          </Mark>{" "}
          The numbers come from one machine. RocksDB was not installed on it and
          is missing from every table. Kiban-Ω is young and Linux-first.
        </p>

        <aside className="es-end">
          <p>Want every table, microbenchmark and seed count?</p>
          <a href={omegaSource("README.md")}>read the README</a> ·{" "}
          <a href={omegaSource("BENCHMARKS.md")}>the benchmark log</a> ·{" "}
          <a href={omegaSource("ARCHITECTURE.md")}>the architecture notes</a>
        </aside>
      </div>
    </main>
  );
}
