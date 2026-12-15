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
import { Engineers, Example } from "./kit";
import { CausalTaint, LightConeTimeline } from "./light-cone";
import { MemoryIdFigure } from "./memory-id";
import { ShardPipeline, TornSectorHeal } from "./parity";

// The Kiban-Ω essay. Every section runs the same way: an everyday picture,
// one worked example with real numbers, then the precise statement. Engine
// internals live in folded "For engineers" notes so the main line stays
// readable without losing any of the rigour.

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
          Kiban-Ω is a storage engine for one job: many AI agents writing and
          recalling memories at once. Five ideas carry it, and each is a small
          piece of algebra that lets the engine skip work other engines do on
          every call.
        </p>
        <p className="lib-meta">
          18 min read · kiban-omega at{" "}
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
          Each idea below starts with an everyday picture and a worked example
          with real numbers, and only then the precise version. Every symbol is
          explained in words the first time it appears. The lowest-level engine
          details are folded into notes marked <b>For engineers</b>; open them
          if you want the exact mechanics, skip them if you don&apos;t. Nothing
          in the main line depends on them.
        </p>
        <p>
          Kiban, the engine the rest of this site describes, is a
          general-purpose store. Kiban-Ω is a different engine, written from
          scratch in Rust for agent memory. It stores keys and values as plain
          bytes, runs inside your program rather than as a separate server, and
          depends on only two libraries, <code>blake3</code> and{" "}
          <code>libc</code>. It can be called from C, from Python, or by an AI
          assistant through an MCP server.
        </p>
        <p>
          The workload is narrow on purpose. In each turn an agent writes a few
          memories, recalls some by ID, asks for its newest ten and its ten most
          important, and then calls a language model that takes somewhere
          between fifty milliseconds and a second to answer. Thousands of agents
          do this at once.
        </p>
        <p>
          General-purpose engines were shaped by a different job. They wait for
          the disk on every save, make writers take turns behind one lock, and
          answer &ldquo;what are the top ten?&rdquo; by re-examining everything.
          Each of those is the right call for a bank ledger.{" "}
          <Mark>For an agent fleet, each one is paid for and never used.</Mark>
        </p>

        <h2>durable before it is seen</h2>
        <p>
          Programs write to memory (RAM) first, and memory is wiped by a power
          cut. To make a write <i>durable</i>, meaning it survives a crash, the
          program must ask the operating system to push it all the way onto the
          disk and wait for the disk to confirm. That request is called{" "}
          <Term id="fdatasync" />, and on the benchmark SSD it takes about a
          millisecond.
        </p>
        <Example>
          <p>
            An agent saves 16 memories, then asks a model that takes 150 ms to
            answer. An engine that waits for the disk on every save spends 16 ×
            1 ms = 16 ms doing nothing but waiting, <i>before</i> it may even
            ask the model. Then, for the next 150 ms, while the model thinks,
            the disk sits idle.
          </p>
        </Example>
        <p>
          The way out is an old idea from operating systems called{" "}
          <i>external synchrony</i>. Think of writing a letter in ink: you can
          keep writing while the ink dries; what matters is that it is dry
          before you post it. A write only has to be durable before anything
          that depends on it becomes visible outside the program. Nobody can
          observe a memory that was lost before it influenced an output.
        </p>
        <p>
          So Kiban-Ω&apos;s write call, <code>put_new()</code>, appends the
          memory to a log in RAM and returns immediately with a receipt, a{" "}
          <code>DurabilityToken</code>. A background helper (the
          &ldquo;flusher&rdquo;) pushes the log to disk every{" "}
          {LIGHT_CONE.flushIntervalMs} ms, covering every write since the last
          push with one disk wait. Before any reply, tool call or message leaves
          the program, it passes through <code>output_gate()</code>, which waits
          until every receipt it carries is on disk. Usually, by then, it
          already is.
        </p>
      </div>

      <LightConeTimeline />

      <div className="es-body">
        <p>
          The measured numbers are not close. A write that does not wait for the
          disk returns in {LIGHT_CONE.lightPutNs} nanoseconds (half a millionth
          of a second) at the median; a write that does,{" "}
          <code>put_durable()</code>, takes {LIGHT_CONE.durablePutMs} ms,{" "}
          {LIGHT_CONE.speedup.toLocaleString("en")}× longer. With pretend model
          calls of 50, 300 and 1,000 ms, every gate in the benchmark was already
          open by the time the call returned. The longest wait was zero.
        </p>
        <Engineers title="the log, the flusher and the gate">
          <p>
            The write-ahead log (<Term id="WAL" />) is split into lanes, each
            with a double buffer. Appends go into the active buffer without a
            global lock. Every {LIGHT_CONE.flushIntervalMs} ms the flusher swaps
            the buffers, writes the inactive one, and issues one{" "}
            <code>fdatasync</code> per lane, which group-commits every write in
            that batch. A <code>DurabilityToken</code> is a (lane, LSN) pair;
            the gate blocks until each lane&apos;s durable LSN reaches the
            token&apos;s. When a sync finishes, waiting gates wake in about{" "}
            {LIGHT_CONE.gateWakeUs} µs at the median.
          </p>
        </Engineers>

        <h3>receipts that follow what you read</h3>
        <p>
          There is a catch, and it is the interesting part. To keep cores from
          queueing behind each other, the log is split into several independent
          append-only logs called <i>lanes</i>. Within a lane, every entry gets
          a running number, its <b>log sequence number</b> or <b>LSN</b>: 1, 2,
          3, and so on. &ldquo;Lane 0 is durable up to LSN 6&rdquo; just means
          entries 1 through 6 of lane 0 are safely on disk.
        </p>
        <p>
          Agents read each other&apos;s memories. Suppose core A writes entry 6
          on lane 0. Core B reads it, then writes entry 3 on lane 2, then
          replies. Waiting for lane 2 alone is not enough: B&apos;s reply was
          built on A&apos;s write, and a crash could still erase it.
        </p>
        <p>
          So a receipt is not one number but a short list, one LSN per lane,
          called a <code>CausalTokenVec</code>. When a core reads someone
          else&apos;s write, it merges their list into its own by keeping the
          bigger number in each slot. The gate then waits until every lane is
          durable up to the number in its slot.
        </p>
        <Example>
          <p>
            Four lanes. A writes entry 6 on lane 0, so A&apos;s list is{" "}
            <code>[6, 0, 0, 0]</code>. B starts at <code>[0, 0, 0, 0]</code>,
            reads A&apos;s write and merges slot by slot:{" "}
            <code>[max(0,6), max(0,0), max(0,0), max(0,0)] = [6, 0, 0, 0]</code>
            . B writes entry 3 on lane 2: <code>[6, 0, 3, 0]</code>. Before B
            replies, the gate waits until lane 0 is durable up to 6 and lane 2
            up to 3.
          </p>
        </Example>
        <p>
          Why &ldquo;keep the bigger number&rdquo;? Because it is impossible to
          get wrong. Taking the bigger of two page numbers gives the same answer
          no matter what order you compare them in, or if you compare the same
          one twice. Mathematicians name those three facts:
        </p>
        <ul>
          <li>
            <b>commutative</b>: order doesn&apos;t matter, max(a, b) = max(b,
            a);
          </li>
          <li>
            <b>associative</b>: grouping doesn&apos;t matter, max(max(a, b), c)
            = max(a, max(b, c));
          </li>
          <li>
            <b>idempotent</b>: repeating changes nothing, max(a, a) = a.
          </li>
        </ul>
        <p>
          An operation with all three is called a <i>join</i>. It means cores
          can merge receipts in whatever order messages happen to arrive, and
          merging the same receipt twice is harmless.{" "}
          <Mark>
            Durability follows causality without a single global counter.
          </Mark>
        </p>
      </div>

      <CausalTaint />

      <div className="es-body">
        <p>
          This is a different promise from &ldquo;every write is on disk when
          the call returns&rdquo;, and the benchmarks label it that way. If your
          program sends output without passing it through{" "}
          <code>output_gate()</code>, the guarantee does not cover it. Where
          Kiban-Ω is compared with engines that wait on every write, the same
          engine is also measured waiting on every write.
        </p>

        <h2>a ranking that never moves</h2>
        <p>
          Agents forget gracefully: a memory&apos;s importance fades over time.
          Start with the simplest version of that.
        </p>
        <Example>
          <p>
            Two memories have scores 8 and 4, and every score halves every hour.
            After one hour they are 4 and 2. After two hours, 2 and 1. The
            scores keep shrinking, but the first is always exactly twice the
            second. The ratio stays 2 : 1 forever, so{" "}
            <b>the ranking never changes</b>.
          </p>
        </Example>
        <p>
          That is the whole idea. The same holds for any number of memories, and
          for memories written at different times: a newer memory enters the
          ranking at its own place, and from then on keeps a fixed ratio to
          everyone else. So &ldquo;the ten most important memories right
          now&rdquo;, a question whose answer seems to change every instant, has
          the same answer it had the moment the last memory was written.
        </p>
        <p>
          Precisely: a memory is written at time <b>t₀</b> (&ldquo;t
          nought&rdquo;, its birth time) with a starting importance <b>s₀</b>.
          It fades at a rate <b>λ</b> (lambda), the fraction it loses per unit
          of time, so that at a later time <b>t</b> its score is s₀·e
          <sup>−λ(t−t₀)</sup>. The e<sup>…</sup> is just a smooth way of saying
          &ldquo;halve every so often&rdquo;: the score halves once every ln 2 /
          λ time units, its <i>half-life</i>. A λ of 0.693 per hour is exactly
          the &ldquo;halve every hour&rdquo; of the example.
        </p>
        <p>
          The obvious implementation recomputes every score at query time and
          sorts. At 100,000 memories that took{" "}
          {DECAY.warmNaiveNs.toLocaleString("en")} nanoseconds, every single
          time someone asked.
        </p>
        <p>
          To store a fixed ratio as one fixed number, the engine uses
          logarithms. A logarithm turns &ldquo;times&rdquo; into
          &ldquo;plus&rdquo;: log₂ 8 = 3 and log₂ 4 = 2; halve both and you get
          log₂ 4 = 2 and log₂ 2 = 1. Each dropped by exactly 1.{" "}
          <i>A constant ratio becomes a constant gap.</i> In the engine&apos;s
          natural logarithm (ln), the log of the score splits into two parts: ln
          s₀ + λt₀, which is known the moment the memory is written and never
          changes, and −λt, which is the same for every memory. Subtracting the
          same number from everyone cannot change their order.{" "}
          <Mark>The ranking at write time is the ranking forever.</Mark>
        </p>
        <p>
          The figure opens in <b>halving view</b>: watch the left bars shrink
          while each memory&apos;s share of the leader, on the right, stays
          still. Then switch to <b>log view</b>, which is the same picture the
          way the engine stores it: every arrow is the same length.
        </p>
      </div>

      <DecayProof />

      <div className="es-body">
        <p>
          So the engine stores one number per memory, ln s₀ + λt₀, called its{" "}
          <code>RankKey</code>, and keeps the ten largest in a fixed{" "}
          {DECAY.crystalBytes}-byte structure, <code>DecayTopK&lt;10&gt;</code>.
          Answering &ldquo;top ten now&rdquo; is reading that structure:{" "}
          {DECAY.warmCrystalNs} ns, against the rescore&apos;s{" "}
          {DECAY.warmNaiveNs.toLocaleString("en")}.
        </p>
        <p>
          The trick has one honest limit: every memory being ranked together
          must fade at the same rate, so Kiban-Ω uses one λ per agent. Toggle
          &ldquo;λ per memory&rdquo; in the figure to see why: in halving view
          the shares start drifting; in log view the arrows stop being equal.
          Either way the order starts to swap. Changing an agent&apos;s λ is a
          real re-rank, and the engine treats it as one.
        </p>
        <Engineers title="RankKey bits and rebasing">
          <p>
            A <code>RankKey</code> is an <code>f64</code> mapped into a{" "}
            <code>u64</code> so that integer order matches float order: flip
            only the sign bit of a positive value, flip every bit of a negative
            one (the IEEE-754 total-order trick). Comparisons in{" "}
            <code>DecayTopK</code> are then plain integer compares.
          </p>
          <p>
            The λt term grows without bound, so keys are stored relative to a
            base time and periodically <i>rebased</i> by subtracting one
            constant from all of them, which again preserves order. A test
            replays ten years of monthly rebases to check that <code>f64</code>{" "}
            precision holds.
          </p>
        </Engineers>
        <p>
          Because an agent lives in exactly one shard (more on shards below), a
          decayed top-10 is one local read: {single.decay[0]} µs at the{" "}
          <Term id="p50">median</Term> over 50,000 records, and {cold.decay[0]}{" "}
          µs over 500,000 records that do not fit in the CPU&apos;s cache. The
          newest-10 query uses the same kind of fixed top-K structure, sorted by
          timestamp instead of decay.
        </p>

        <h2>an id that is its own index</h2>
        <p>
          Most engines answer &ldquo;get record X&rdquo; by searching for X in
          an index, the way you would look up a word in a dictionary. Kiban-Ω
          never has to search, because it chose X. Think of a concert ticket
          with the seat number printed on it: you don&apos;t ask anyone where to
          sit.
        </p>
        <p>
          <code>put_new()</code> returns a 128-bit <code>MemoryId</code> that
          spells out where the record lives: which storage area (an <i>arena</i>
          ), and how many bytes into it. It also carries check bits tied to a
          checksum of the contents, so a stale or forged ID is caught. A read
          decodes the ID, jumps straight to that spot, checks the stored ID and
          checksum, and returns.
        </p>
        <Engineers title="the 128-bit layout">
          <p>
            From the top bit down: a 24-bit epoch, a 24-bit global arena id, a
            40-bit byte offset, an 8-bit length class (exact below 64 bytes,
            then 64 + bit length), and 32 check bits. The check bits are a
            64-bit mix of every coordinate and the payload&apos;s CRC32C, folded
            to 32 bits. Records start on 16-byte boundaries.
          </p>
        </Engineers>
        <p>
          The hard part is cleaning up. Deleted records leave holes, so every so
          often an arena is <i>compacted</i>: its live records are copied into a
          fresh arena with the gaps closed. That moves records. But an ID, once
          handed out, may already sit in another memory or in a model&apos;s
          context window. It must never change.
        </p>
        <p>
          Picture a queue. A few people leave, and everyone behind them steps
          forward to close the gaps. Where do you end up? Your new spot is
          simply <b>the number of people still ahead of you</b>. Nobody has to
          keep a list of who moved where; it is enough to know who stayed.
        </p>
        <p>
          Kiban-Ω does exactly that. An arena is divided into 16-byte slots
          called <i>granules</i>. Compaction keeps the records in their original
          order and remembers just one bit per granule: 1 if it held live data,
          0 if not. That row of bits is the <i>live map</i>. A record&apos;s new
          position is the number of 1s before its old position, a count written{" "}
          <code>rank1(live_bits, g)</code>: &ldquo;how many 1s come before slot
          g&rdquo;.
        </p>
        <Example>
          <p>
            The live map of a small arena is <code>1 1 0 0 1 1 1 0 1 1</code>{" "}
            (slots 0 to 9). A record used to start at slot 4. Count the 1s
            before slot 4: slots 0 and 1, so rank1 = 2. The record now starts at
            slot 2, which is byte 2 × 16 = 32 of the new arena. Its ID still
            says &ldquo;slot 4 of the old arena&rdquo;, and that is fine: the
            engine works out the rest.
          </p>
        </Example>
        <p>
          <Mark>The ID stays the same; the address is computed.</Mark>
        </p>
      </div>

      <MemoryIdFigure />

      <div className="es-body">
        <p>
          The live map costs about one bit for every 16 bytes it describes,
          under one percent of the arena. Over 100,000 records with half deleted
          and the rest moved, lookups through it take 60 ns at the median, using
          1.4858 bytes of map per record, 21.2× less than the explicit
          old-to-new table it replaced.
        </p>
        <Engineers title="rank in constant time, and compressed records">
          <p>
            <code>rank1</code> is answered with the <code>POPCNT</code>{" "}
            instruction over 64-bit words of the bitmap plus a small directory
            holding one cumulative 32-bit count per 256 granules, so a lookup is
            one directory read and a handful of popcounts: O(1) regardless of
            arena size.
          </p>
          <p>
            Compressed records keep their <code>FLAG_COMPRESSED</code> bit
            through the move, and the slack granules left behind when compaction
            shrank them are marked 0 and squeezed out. An earlier version got
            exactly that wrong; the fix and its test landed in{" "}
            <a href={`${OMEGA_REPO}/commit/17b462d`}>17b462d</a>.
          </p>
        </Engineers>

        <h2>sharded, compressed, self-healing</h2>
        <p>
          The engine is split into N independent pieces called <i>shards</i>.
          Every agent is sent to one of them by <code>agent_id % N</code>, the
          remainder when its number is divided by N: with N = 8, agent 42 goes
          to shard 2, because 42 = 5 × 8 + 2. Each shard owns its own storage
          arenas, its own top-10 structures and its own log lane, so two agents
          on different shards never wait for each other.
        </p>
        <Engineers title="routing a bare ID">
          <p>
            Global arena ids interleave as <code>local · N + shard</code>, so
            even a bare <code>MemoryId</code> says which shard to ask:{" "}
            <code>arena_id % N</code>. No routing table is consulted.
          </p>
        </Engineers>
      </div>

      <ShardPipeline />

      <div className="es-body">
        <p>
          Records start uncompressed, so recent memories read in {single.id[0]}{" "}
          µs. The default policy lets <code>compact()</code> compress older,
          rarely read records and remove exact and near-duplicate copies. Over
          500,000 records that took the footprint from {cold.disk} MB to{" "}
          {cold.diskCold} MB, 0.969× the size of the raw text, with the log,
          indexes and parity included. Reading a compressed record costs about
          2.45 µs to decode.
        </p>
        <Engineers title="the compression policy">
          <p>
            The policy is <code>HotRawColdRans</code>: cold records are recoded
            with an order-1 rANS coder tuned for natural-language text, at 3.82
            bits per character. Exact duplicates are found with BLAKE3 hashes
            and near-duplicates with MinHash.
          </p>
        </Engineers>
        <p>
          Now the part that keeps the log trustworthy. The log is written in 4
          KiB blocks called <i>frames</i>. Each carries a checksum (CRC32C, a
          32-bit fingerprint of its contents) and a link to the frame before it,
          forming a chain. A power cut can tear a frame mid-write, leaving one
          512-byte piece of it (a <i>sector</i>) stale. The checksum catches
          that, and replay after the crash stops at the first bad frame. On its
          own, that would throw away every committed write after it.
        </p>
        <p>
          So the log also writes a little extra information that lets it rebuild
          a damaged frame. Here is the idea in miniature.
        </p>
        <Example title="The missing-number puzzle">
          <p>
            I tell you four numbers add up to 20, and show you three of them: 3,
            5 and 4. The hidden one must be 20 − 3 − 5 − 4 = <b>8</b>. Storing
            that one total let you recover any one missing number. That total is
            a <i>parity</i> value.
          </p>
        </Example>
        <p>
          Frames are bytes, not small numbers, and ordinary addition misbehaves
          on bytes: a byte holds 0 to 255, and 200 + 100 = 300 does not fit. So
          the engine swaps addition for <b>XOR</b> (written ⊕), which compares
          two numbers bit by bit and writes 1 wherever they differ. It is
          addition with the carries thrown away: <code>0101 ⊕ 0011 = 0110</code>
          , and the result is always another byte. It also undoes itself:{" "}
          <code>0110 ⊕ 0011 = 0101</code> gets the first number back, because
          anything XORed with itself is 0.
        </p>
        <p>
          <Mark>
            For a single missing frame, plain XOR parity is already enough
          </Mark>
          : store P = D₀ ⊕ D₁ ⊕ D₂ ⊕ D₃ and any one lost frame is P XORed with
          the three survivors. The figure&apos;s first two steps show exactly
          that.
        </p>
        <p>
          The engine writes a slightly more general form. Every four frames, a
          lane writes a parity frame P = 1·D₀ ⊕ 2·D₁ ⊕ 3·D₂ ⊕ 4·D₃, each frame
          multiplied by a different weight, in a number system called{" "}
          <b>GF(2⁸)</b>. GF(2⁸) has exactly 256 values, one per possible byte.
          Adding is XOR, and multiplying is defined so that it can always be
          undone by dividing, which ordinary byte arithmetic cannot promise: if
          you wrap around at 256, then 2 × 128 = 0 = 2 × 0, so a multiply by 2
          can&apos;t be reversed. To rebuild a lost frame, XOR the weighted
          survivors out of P and divide by the lost frame&apos;s weight.
        </p>
        <p>
          With one parity frame, the weights do the same job plain XOR would.
          They are there because this is the general Reed–Solomon form, the one
          that extends to more parity frames and therefore more simultaneous
          losses.
        </p>
      </div>

      <TornSectorHeal />

      <div className="es-body">
        <p>
          Two tears in one group of four are two unknowns and one equation, just
          like two hidden numbers in the puzzle. Recovery then keeps every frame
          up to the first damaged one, and the figure shows that too. Parity
          here repairs torn sectors after a crash. It is not a backup copy and
          does not survive losing the whole drive.
        </p>
        <Engineers title="the field, the instruction and the framing">
          <p>
            Multiplication is modulo the polynomial x⁸ + x⁴ + x³ + x + 1. The
            weights 1, 2, 3, 4 are the second row of a Vandermonde matrix over
            the distinct points 1 to 4 (the first row, all ones, is plain XOR
            parity). Any two rows of it can solve for any two lost frames,
            because the 2 × 2 determinant is x<sub>j</sub> ⊕ x<sub>i</sub> ≠ 0;
            one row solves for one.
          </p>
          <p>
            A multiply-accumulate is one <code>GFNI</code> instruction (
            <code>VGF2P8AFFINEQB</code>) per 32 bytes, measured at 60.01 GB/s in L1,
            which is why healing runs at memory speed. Frames are 4 KiB with a
            per-frame CRC32C and a 64-bit hash chained from a per-lane seed;
            parity stripes cover four frames and live in a separate parity file.
            After a rebuild, recovery rechecks both the CRC32C and the chain
            before replaying.
          </p>
        </Engineers>

        <h2>the numbers</h2>
        <p>
          The head-to-head runs on one laptop-class CPU with a 24 MiB{" "}
          <Term id="LLC" />, over a real encrypted SSD, never a RAM disk.
          Competitors are tuned: <Term id="LMDB" /> with dedicated recency and
          rank databases, SQLite in its write-ahead-log mode with composite
          indexes and a large memory map, each in both its fast unsynced mode
          and its fully synced mode. Every read is checked against what was
          written, and every engine is reopened and checked record by record.
        </p>
        <p>
          With eight threads on a mixed agent workload, Kiban-Ω handles{" "}
          <b>{omega.ops} thousand operations per second</b>,{" "}
          {(omega.ops / lmdbAsync.ops).toFixed(2)}× LMDB with syncing turned
          off. Its <Term id="p99" /> write time (the time 99 of every 100 writes
          beat) is {omega.write[1]} µs against {lmdbAsync.write[1]} µs. That
          comparison is between two promises, external synchrony and none at
          all, and it is labelled as such. Over 500,000 records with a cold
          cache it recalls by ID in {cold.id[0]} µs, newest-10 in{" "}
          {cold.recent[0]} µs and decayed top-10 in {cold.decay[0]} µs.
        </p>
        <p>
          Most charts below use a <b>logarithmic axis</b>. Each equal step to
          the right is ten times more than the last: 1 µs, 10 µs, 100 µs. So a
          dot one step further right isn&apos;t &ldquo;slightly&rdquo; slower,
          it is ten times slower, and two steps is a hundred times. That is the
          only way to fit a half-microsecond answer and a multi-millisecond one
          on the same chart.
        </p>
      </div>

      <BenchExplorer />

      <div className="es-body">
        <h2>what it lost</h2>
        <p>
          Single-threaded bulk loading is the clearest loss. Every{" "}
          <code>put_new()</code> frames its record for the log, updates parity
          and maintains its top-K structures, and engines without that
          bookkeeping win: LMDB without sync loads {W14.rows[2].ingest} thousand
          records per second against Kiban-Ω&apos;s {single.ingest}. SQLite
          holds less in memory at 500,000 records, {W7.rows[2].rss}{" "}
          <Term id="RSS">MiB of RSS</Term> against {cold.rss}, while using 2.65×
          the disk. Fractional cascading and a sort-then-sweep batch path were
          built, measured slower, and left off the hot path. All of them stay in
          the repository, tested.
        </p>

        <h2>how it is checked</h2>
        <p>
          A deterministic simulator plays out crashes: it models a page cache
          that loses unsynced data, per-lane fdatasync, unsynced frames
          reordered or replayed twice, torn 512-byte and 4 KiB sectors in both
          data and parity, a blocking gate with a live flusher, and crashes in
          the middle of compaction. It runs{" "}
          {VERIFY.crashSeeds.toLocaleString("en")} randomised scenarios (seeds):{" "}
          {VERIFY.singleLane.toLocaleString("en")} single-lane crashes,{" "}
          {VERIFY.crossLane.toLocaleString("en")} cross-lane crashes testing the
          receipt merging above, {VERIFY.tornSectors.toLocaleString("en")}{" "}
          torn-sector heals and {VERIFY.e2e.toLocaleString("en")} end-to-end
          runs. None of them has lost a write that passed{" "}
          <code>output_gate()</code> or <code>sync()</code>. Every hand-tuned
          vector (SIMD) routine has a plain scalar twin and a property test that
          they agree bit for bit.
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
          <a href={omegaSource("ARCHITECTURE.md")}>the architecture notes</a> ·{" "}
          <a href={omegaSource("BENCHMARKS.md")}>the benchmark log</a>
        </aside>
      </div>
    </main>
  );
}
