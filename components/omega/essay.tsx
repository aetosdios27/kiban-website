"use client";

import Link from "next/link";
import { Mark } from "@/components/library/essays/kit";
import { Term } from "@/components/library/term";
import {
  DECAY,
  DURABLE_HELIX,
  HERB,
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
import { QuantizationFigure } from "./quantization";

export function OmegaEssay() {
  const omega = W6.rows[0];
  const lmdbAsync = W6.rows[1];
  const cold = W7.rows[0];
  const single = W14.rows[0];
  const durableKiban = DURABLE_HELIX.rows[0];
  const durableHelix = DURABLE_HELIX.rows[1];
  const herbKiban = HERB.rows[0];
  const herbHybrid = HERB.rows[1];
  const herbVec = HERB.rows[2];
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
          General-purpose databases were built for bank ledgers, not autonomous
          agent fleets. Kiban-Ω throws out per-write disk stalls, global writer
          locks, and full-table rescoring — replacing them with five small
          algebraic tricks that let the engine skip almost all of the work.
        </p>
        <p className="lib-meta">
          15 min read · kiban-omega at{" "}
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
          Kiban is a general-purpose embedded store. Kiban-Ω is a clean-slate
          engine written in Rust specifically for high-concurrency agent memory.
          It runs embedded inside your process, speaks raw bytes, pulls in
          almost nothing (<code>blake3</code> and <code>libc</code> at the
          core), and ships with a C ABI, zero-dependency Python bindings, and a
          stdio MCP server.
        </p>
        <p>
          Think about what an agent actually does on every turn. It writes a
          handful of memories, pulls a few by ID, asks for its newest ten and
          its ten most important, and then fires off an LLM call that takes
          anywhere from 50 ms to a full second to come back. Now multiply that
          by thousands of agents hitting the same box at the same time.
        </p>
        <p>
          Every classic embedded engine — SQLite, LMDB, RocksDB — makes you pay
          the OLTP tax for that loop: stall on the SSD on every write, queue
          writers behind a single lock, and re-scan indexes to figure out what
          matters right now. Those are the right trade-offs if you&apos;re
          moving money.{" "}
          <Mark>
            For an agent fleet, you&apos;re burning milliseconds on guarantees
            nobody ever observes.
          </Mark>
        </p>

        <h2>1. durable before anyone can see it</h2>
        <p>
          When a program writes data, it lands in RAM first — and RAM vanishes
          if the machine loses power. To make a write actually <i>durable</i>,
          the engine has to ask the OS to flush it all the way down to NVMe
          media and wait for the drive to say &ldquo;got it.&rdquo; That call is{" "}
          <Term id="fdatasync" />, and on a real encrypted SSD it costs roughly
          a millisecond.
        </p>
        <Example>
          <p>
            Suppose an agent logs 16 memories, then calls an LLM that takes 150
            ms to reply. A classic durable store waits on the SSD 16 times in a
            row — burning <b>16 ms</b> before the prompt even leaves the
            machine. Then, for the entire 150 ms the model is thinking, the SSD
            sits completely idle.
          </p>
        </Example>
        <p>
          The fix comes from an underused systems idea called{" "}
          <i>external synchrony</i>. You don&apos;t care whether a write hit
          flash the microsecond <code>put()</code> returned; you care whether it
          hit flash <i>before anything that depends on it leaves the process</i>{" "}
          — an outbound LLM prompt, a tool call, or a reply to the user. If the
          box dies before any output escapes, nobody in the outside world ever
          saw that turn happen.
        </p>
        <p>
          So <code>put_new()</code> appends the memory to an in-RAM log buffer
          and hands you back a lightweight receipt called a{" "}
          <code>DurabilityToken</code>. A background flusher sweeps that buffer
          to disk every {LIGHT_CONE.flushIntervalMs} ms — collapsing an entire
          burst of writes into one <code>fdatasync</code>. Right before an
          outbound message leaves the agent, it passes through{" "}
          <code>output_gate()</code>, which makes sure every receipt it carries
          is safely on media. Because the LLM call took tens or hundreds of
          milliseconds, the gate is almost always already open.
        </p>
      </div>

      <LightConeTimeline />

      <div className="es-body">
        <p>
          On real NVMe, the gap isn&apos;t subtle. A Light-Cone write returns in{" "}
          <b>{LIGHT_CONE.lightPutNs} ns</b> at the median; waiting synchronously
          on <code>put_durable()</code> takes{" "}
          <b>{LIGHT_CONE.durablePutMs} ms</b> —{" "}
          {LIGHT_CONE.speedup.toLocaleString("en")}× slower. Under 50 ms, 300
          ms, and 1,000 ms model waits, 100% of gates were already satisfied on
          arrival. Zero wait.
        </p>
        <Engineers title="Double-buffered lanes and gate wakeups">
          <p>
            The write-ahead log (<Term id="WAL" />) is split into per-core
            lanes, each with a double buffer. Foreground writers append into the
            active buffer with no global lock; every{" "}
            {LIGHT_CONE.flushIntervalMs} ms the flusher swaps the pair, writes
            the frozen half, and issues a single <code>fdatasync</code> per
            lane. A <code>DurabilityToken</code> is just <code>(lane, LSN)</code>
            . When a flush lands, any thread blocked on{" "}
            <code>output_gate()</code> wakes in ~{LIGHT_CONE.gateWakeUs} µs at
            the median.
          </p>
        </Engineers>

        <h3>receipts that track causality across cores</h3>
        <p>
          Splitting the log into independent <i>lanes</i> eliminates writer
          contention. Each lane stamps its entries with a monotonically
          increasing <b>log sequence number</b> (<b>LSN</b>: 1, 2, 3, …). Saying
          &ldquo;lane 0 is durable to LSN 6&rdquo; just means entries 1 through
          6 of lane 0 are on media.
        </p>
        <p>
          Now here&apos;s the subtle case: agents read each other&apos;s
          memories. Say core A writes entry 6 on lane 0 (still in RAM). Core B
          reads it, writes entry 3 on lane 2, and replies. If B&apos;s{" "}
          <code>output_gate()</code> only waited for lane 2, a crash could wipe
          out A&apos;s write — leaving B&apos;s reply floating on top of a
          memory that vanished.
        </p>
        <p>
          Instead of a single number, every causal context carries a tiny fixed
          array — one LSN slot per lane — called a <code>CausalTokenVec</code>.
          Whenever you read another core&apos;s unsynced write, you merge its
          vector into yours by taking the larger number in every slot.
        </p>
        <Example>
          <p>
            With 4 lanes, A writes LSN 6 on lane 0: <code>[6, 0, 0, 0]</code>. B
            starts at <code>[0, 0, 0, 0]</code>, reads A&apos;s memory, and takes
            the elementwise max: <code>[6, 0, 0, 0]</code>. B then writes LSN 3
            on lane 2: <code>[6, 0, 3, 0]</code>. When B hits{" "}
            <code>output_gate()</code>, it waits until lane 0 reaches 6{" "}
            <i>and</i> lane 2 reaches 3.
          </p>
        </Example>
        <p>
          Why does elementwise <code>max</code> scale across cores with zero
          coordination? Because it obeys three algebraic laws:
        </p>
        <ul>
          <li>
            <b>commutative</b> — order doesn&apos;t matter:{" "}
            <code>max(a, b) = max(b, a)</code>
          </li>
          <li>
            <b>associative</b> — grouping doesn&apos;t matter:{" "}
            <code>max(max(a, b), c) = max(a, max(b, c))</code>
          </li>
          <li>
            <b>idempotent</b> — applying it twice changes nothing:{" "}
            <code>max(a, a) = a</code>
          </li>
        </ul>
        <p>
          An operation with all three is a <i>join-semilattice</i>. Cores can
          pass receipts in any order, duplicate them, or merge them out of
          sequence and still land on the exact same durability frontier.{" "}
          <Mark>
            Transitive causality across cores — with zero global sequence
            counter.
          </Mark>
        </p>
      </div>

      <CausalTaint />

      <div className="es-body">
        <p>
          To be crystal clear about the contract: Light-Cone gives you{" "}
          <i>external synchrony</i>, not per-call <code>fdatasync</code>. If you
          bypass <code>output_gate()</code>, you bypass the guarantee. In every
          benchmark below where we race synchronous engines, we also run Kiban-Ω
          in full per-op <code>sync_all()</code> mode right next to it so
          there&apos;s no sleight of hand.
        </p>

        <h2>2. a decaying ranking that never moves</h2>
        <p>
          Good agent memory fades over time — old trivia should naturally sink
          behind fresh, high-importance facts. Most engines treat time decay as
          an expensive query-time problem. It isn&apos;t.
        </p>
        <Example>
          <p>
            Take two memories with scores <b>8</b> and <b>4</b>, and cut every
            score in half every hour. An hour later they&apos;re <b>4</b> and{" "}
            <b>2</b>. Another hour: <b>2</b> and <b>1</b>. Both numbers keep
            shrinking, but the first is always twice the second. The ratio stays
            2 : 1 forever — so <b>their order never changes</b>.
          </p>
        </Example>
        <p>
          That single observation kills the entire query-time rescore. Even when
          memories arrive at completely different times, once a memory enters
          the pool its ratio to every other memory is frozen forever.
          &ldquo;What are my top 10 most important memories right now?&rdquo;
          looks like a function of the clock, but its answer hasn&apos;t moved
          since the last write.
        </p>
        <p>
          Written out cleanly: a memory created at time <b>t₀</b> with starting
          importance <b>s₀</b> and decay rate <b>λ</b> has score s₀·e
          <sup>−λ(t−t₀)</sup> at time <b>t</b>. The exponential e<sup>…</sup>{" "}
          is just smooth halving — the score halves once every ln 2 / λ seconds
          (its <i>half-life</i>; λ = 0.693/hr is literally &ldquo;halve every
          hour&rdquo;).
        </p>
        <p>
          The naive approach loops over every memory on every read, recomputes
          the exponential, and sorts. At 100,000 memories, that burns{" "}
          <b>{DECAY.warmNaiveNs.toLocaleString("en")} ns</b> every single time
          the agent asks.
        </p>
        <p>
          To freeze that constant ratio into a single static key, take the log.
          Logs turn multiplication into addition: log₂(8) = 3 and log₂(4) = 2;
          halve both and you get 2 and 1 — both dropped by 1.{" "}
          <i>A constant ratio becomes a constant gap.</i> Under natural log
          (ln), the score splits cleanly into <code>(ln s₀ + λt₀)</code> — fixed
          the instant the memory is written — minus <code>λt</code>, which is
          identical for every memory in the agent. Subtracting the same number
          from every score cannot swap two ranks.{" "}
          <Mark>The order at write time is the order forever.</Mark>
        </p>
        <p>
          Play with the scrubber below. In <b>halving view</b>, watch the raw
          scores collapse on the left while each memory&apos;s share of the
          leader stays completely frozen on the right. Flip to <b>log view</b>{" "}
          to see what the engine actually stores: every drop arrow has the exact
          same length.
        </p>
      </div>

      <DecayProof />

      <div className="es-body">
        <p>
          At write time, Kiban-Ω computes one static <code>RankKey</code> = ln
          s₀ + λt₀ and folds it into a fixed {DECAY.crystalBytes}-byte{" "}
          <code>DecayTopK&lt;10&gt;</code> crystal. Answering &ldquo;top 10 most
          important right now&rdquo; becomes a single cache-line read:{" "}
          <b>{DECAY.warmCrystalNs} ns</b> instead of{" "}
          {DECAY.warmNaiveNs.toLocaleString("en")} ns.
        </p>
        <p>
          Where does this break? The moment two memories decay at{" "}
          <i>different</i> rates. Flip &ldquo;λ per memory&rdquo; on in the
          figure above and you&apos;ll see the ratios drift and ranks cross over
          time. For single-λ agents, Kiban-Ω uses the static{" "}
          <code>RankKey</code> crystal (and treats changing λ as an explicit
          re-rank). When an agent genuinely needs per-memory half-lives, you
          need convex-hull peeling in tropical geometry — which we built too.
        </p>
        <Engineers title="IEEE-754 order-preserving bits and 10-year rebasing">
          <p>
            <code>RankKey</code> packs the <code>f64</code> into a{" "}
            <code>u64</code> whose unsigned integer order matches float order:
            flip the sign bit for positives, flip all 64 bits for negatives.
            Every comparison inside <code>DecayTopK</code> becomes a single
            branchless integer compare.
          </p>
          <p>
            Because λt₀ grows indefinitely over years, keys are stored relative
            to a namespace <code>t_base</code> and periodically rebased by
            subtracting a constant from every key (preserving order). Our test
            suite replays 10 years of monthly rebases to verify zero{" "}
            <code>f64</code> precision drift.
          </p>
        </Engineers>
        <p>
          Because each agent lives on a single shard, a decaying top-10 read
          takes <b>{single.decay[0]} µs</b> at the{" "}
          <Term id="p50">median</Term> over 50k records, and{" "}
          <b>{cold.decay[0]} µs</b> over 500k records well outside L3 cache.
          Newest-10 works the exact same way — just sorted by timestamp instead
          of decay.
        </p>

        <h2>3. an ID that is its own index</h2>
        <p>
          Every traditional store answers &ldquo;fetch record X&rdquo; by
          walking a B-tree or LSM levels to discover where X lives on disk.
          Kiban-Ω skips the search entirely — because the engine minted X
          itself. It&apos;s a concert ticket with the section, row, and seat
          printed right on the stub.
        </p>
        <p>
          <code>put_new()</code> returns a 128-bit <code>MemoryId</code> that
          encodes the exact arena and byte offset where the payload sits, plus
          check bits tied to the payload&apos;s hardware CRC32C. Calling{" "}
          <code>get_id()</code> decodes the address in a couple of bit-shifts,
          jumps straight to the bytes, verifies the ID and checksum, and
          returns. Zero tree traversal.
        </p>
        <Engineers title="128-bit MemoryId bit layout">
          <p>
            MSB to LSB: 24-bit epoch, 24-bit global arena ID, 40-bit byte
            offset, 8-bit length class (exact under 64 B, then 64 + bit-length),
            and 32 check bits (a 64-bit mix of every coordinate plus the
            payload&apos;s SSE4.2 CRC32C, folded to 32 bits). All records align
            to 16-byte granules.
          </p>
        </Engineers>
        <p>
          The obvious objection: what happens during garbage collection? Once
          you delete memories, arenas get Swiss-cheesed with dead holes.
          Compacting an arena closes those gaps by moving live records forward —
          which changes their byte offsets. Meanwhile, the old{" "}
          <code>MemoryId</code> is already sitting in another memory or an
          agent&apos;s prompt history. You can&apos;t invalidate it.
        </p>
        <p>
          Think of standing in a line. A few people step out, and everyone
          behind them shuffles forward to close the gaps. Where do you land?
          Your new spot is simply{" "}
          <b>the number of people who were still standing in front of you</b>.
          Nobody needs a giant lookup table of old-spot → new-spot; you only
          need to know who stayed.
        </p>
        <p>
          Kiban-Ω splits each arena into 16-byte <i>granules</i>, preserves
          record order during compaction, and stores a single bit per granule: 1
          if it stayed live, 0 if it was freed. A record&apos;s new granule
          offset is just <code>rank1(live_bits, g)</code> — how many 1-bits sit
          before its old slot <code>g</code>.
        </p>
        <Example>
          <p>
            Say an arena&apos;s live bitmap is{" "}
            <code>1 1 0 0 1 1 1 0 1 1</code> (slots 0–9), and a record used to
            start at slot 4. Count the 1s before slot 4: slots 0 and 1 →{" "}
            <code>rank1 = 2</code>. Its new location is slot 2 (byte 2 × 16 =
            32). The minted <code>MemoryId</code> never changes; the engine
            computes the new address on the fly.
          </p>
        </Example>
        <p>
          <Mark>The ID stays immutable; the address is pure arithmetic.</Mark>
        </p>
      </div>

      <MemoryIdFigure />

      <div className="es-body">
        <p>
          One bit per 16 bytes is under 1% overhead. Across 100,000 records with
          50% deleted and relocated, remapped lookups take <b>60 ns</b> at the
          median using just <b>1.49 bytes/record</b> — 21.2× smaller than an
          explicit hash-map remap table.
        </p>
        <Engineers title="O(1) POPCNT rank directory and compressed slack">
          <p>
            <code>rank1</code> runs in O(1) regardless of arena size using a
            cumulative 32-bit checkpoint every 256 granules plus hardware{" "}
            <code>POPCNT</code> over the remaining 64-bit words. Compressed
            records keep their <code>FLAG_COMPRESSED</code> bit across GC while
            any slack granules freed by compression are marked 0 and reclaimed
            (fixed and regression-tested in{" "}
            <a href={`${OMEGA_REPO}/commit/17b462d`}>17b462d</a>).
          </p>
        </Engineers>

        <h2>4. sharded, language-compressed, self-healing</h2>
        <p>
          Instead of a single global write lock, Kiban-Ω partitions everything
          into <i>N</i> independent shards via <code>agent_id % N</code> (with 8
          shards, agent 42 hashes straight to shard 2). Each shard owns its own
          arenas, its own top-K crystals, and its own WAL lane. Two agents on
          different shards never touch the same cache line, let alone wait on
          the same lock.
        </p>
        <Engineers title="Routing a bare MemoryId with zero lookup table">
          <p>
            Global arena IDs interleave as <code>local · N + shard</code>, so
            even a bare <code>MemoryId</code> without an agent ID routes
            directly via <code>arena_id % N</code>.
          </p>
        </Engineers>
      </div>

      <ShardPipeline />

      <div className="es-body">
        <p>
          Hot writes stay raw so live recalls hit <b>{single.id[0]} µs</b>. When
          you run <code>compact()</code>, cold tiers get compressed with an
          Order-1 rANS natural-language coder and deduplicated across exact and
          near-duplicate repeats. On 500,000 real records, total on-disk size
          drops from {cold.disk} MB to <b>{cold.diskCold} MB</b> — 0.969× the
          raw text size, <i>including</i> WAL framing, indexes, and parity.
        </p>
        <Engineers title="HotRawColdRans policy">
          <p>
            <code>HotRawColdRans</code> (the default) skips compression on the
            hot path and recodes cold arenas at 3.82 bits/char via Order-1 rANS,
            paired with BLAKE3 exact dedup and MinHash/LSH near-duplicate deltas
            bounded to chain depth ≤ 2. Uncached cold reads decode in ~2.45 µs.
          </p>
        </Engineers>
        <p>
          Now for the ugly hardware reality: SSDs can tear a 4 KiB WAL frame
          mid-write on power loss, leaving one 512-byte sector stale. Every
          frame carries a CRC32C checksum and a 64-bit hash linked to the frame
          before it, so replay immediately catches the tear. Without parity,
          though, replay would have to stop there and drop every committed write
          that came after it.
        </p>
        <p>
          So every four frames, the lane writes a tiny piece of algebra that can
          reconstruct a torn frame bit-for-bit. Start with the simplest version:
        </p>
        <Example title="The missing-number puzzle">
          <p>
            I tell you four numbers add up to <b>20</b>, and hand you three of
            them: 3, 5, and 4. You instantly know the missing one is 20 − 3 − 5
            − 4 = <b>8</b>. That one extra sum — the <i>parity</i> — rescues any
            single lost number.
          </p>
        </Example>
        <p>
          Real WAL frames are bytes (0–255), and normal addition overflows a
          byte (200 + 100 = 300 doesn&apos;t fit). Swap addition for <b>XOR</b>{" "}
          (⊕) — bit-by-bit addition with carries thrown away. Two bytes XORed
          always produce another byte, and XOR is its own inverse:{" "}
          <code>0101 ⊕ 0011 = 0110</code>, and{" "}
          <code>0110 ⊕ 0011 = 0101</code> gives you the original byte right
          back.
        </p>
        <p>
          <Mark>
            For a single torn frame, plain XOR parity already does the job
          </Mark>
          : store P = D₀ ⊕ D₁ ⊕ D₂ ⊕ D₃, and any missing frame is just P XORed
          with the three survivors.
        </p>
        <p>
          Kiban-Ω writes the slightly more general form: P = 1·D₀ ⊕ 2·D₁ ⊕ 3·D₂
          ⊕ 4·D₃ in the finite field <b>GF(2⁸)</b>. Think of GF(2⁸) as a custom
          arithmetic over all 256 byte values where addition is XOR and every
          non-zero byte has an exact multiplicative inverse (unlike mod-256
          arithmetic, where 2 × 128 = 0 = 2 × 0 so dividing by 2 is impossible).
          To rebuild a torn frame, XOR out the weighted survivors and divide by
          the missing frame&apos;s weight. With one parity frame, it heals the
          same single-frame tears as plain XOR — and uses the exact Reed–Solomon
          machinery that generalizes to multiple simultaneous losses.
        </p>
      </div>

      <TornSectorHeal />

      <div className="es-body">
        <p>
          Two torn frames in the same 4-frame stripe is two unknowns and one
          equation — unsolvable, so recovery cleanly halts at the first bad
          frame and never replays garbage. Parity here heals torn sectors on a
          single drive; it&apos;s not RAID across separate disks.
        </p>
        <Engineers title="Polynomial 0x11D, Vandermonde weights, and VGF2P8AFFINEQB">
          <p>
            Field multiplication is modulo x⁸ + x⁴ + x³ + x + 1 (
            <code>0x11D</code>). The weights 1, 2, 3, 4 are the second row of a
            Vandermonde matrix over points 1–4 (row 1, all ones, is plain XOR);
            any two rows have determinant x<sub>j</sub> ⊕ x<sub>i</sub> ≠ 0 and
            recover any two simultaneous losses.
          </p>
          <p>
            On x86-64 with <code>GFNI</code>, a 32-byte multiply-accumulate is a
            single <code>VGF2P8AFFINEQB</code> instruction — measured at{" "}
            <b>60.01 GB/s</b> in L1. Every reconstructed frame re-verifies both
            its CRC32C and its 64-bit per-lane chain hash before replay accepts
            it.
          </p>
        </Engineers>

        <h2>5. 3-bit vectors and 3-way retrieval</h2>
        <p>
          Agent memory isn&apos;t just point lookups and time decay — agents
          need semantic recall over millions of embeddings without dragging
          gigabytes of <code>f32</code> vectors from DRAM. Naive 2-bit
          quantization fails on real transformer embeddings because they are
          heavily anisotropic: almost every vector sits inside one narrow cone
          around a shared mean <code>μ</code> (measured at{" "}
          <b>0.754 mean cosine</b> for random unrelated pairs on 768-dim{" "}
          <code>nomic-embed-text</code>), wasting a fixed 2-bit codebook on 2 of
          16 cells.
        </p>
        <p>
          Kiban-Ω fixes the geometry in four steps before touching a single
          float: subtract the corpus mean <code>μ</code> (
          <code>⟨q, x⟩ = ⟨q, x − μ⟩ + ⟨q, μ⟩</code>, where{" "}
          <code>⟨q, μ⟩</code> is one scalar constant per query), rotate with a
          random orthogonal Walsh–Hadamard butterfly{" "}
          <code>P = H·D / √d</code> in <code>O(d log d)</code> additions so
          outlier dimensions smear flat into <code>N(0, 1/d)</code> and 4
          analytical Lloyd–Max levels work with zero k-means training, attach a
          1-bit RaBitQ/QJL residual sign sketch{" "}
          <code>z = sign(P_qjl · r)</code> with exact scale{" "}
          <code>α = ‖r‖₂² / ‖P_qjl · r‖₁</code> to cancel quantization bias to
          zero, and scan 32 vectors per cycle via AVX2 <code>VPSHUFB</code>{" "}
          lookup tables before exact <code>f16</code> reranking over the top-256
          candidate pool.
        </p>
      </div>

      <QuantizationFigure />

      <div className="es-body">
        <p>
          Vector similarity alone still misses exact identifiers and multi-hop
          entity trails across Slack threads, PRs, and meetings. Kiban-Ω fuses
          three independent retrieval signals — <b>TurboQuant 2b+QJL</b>,{" "}
          <b>Seismic BM25</b> over Elias–Fano postings, and{" "}
          <b>HippoRAG-2 sparse Personalized PageRank</b> over an automatic
          entity graph — using scale-invariant <b>3-way Reciprocal Rank Fusion</b>{" "}
          (<code>k = 60</code>) so flat cosine bands never drown out power-law
          graph hop scores, alongside full <b>bitemporal memory</b> (valid time
          × transaction time).
        </p>
        <p>
          On Salesforce&apos;s 815-question <b>HERB</b> enterprise benchmark
          (38,600 workplace artifacts, 41,315 chunks, <b>24 untouched holdout
          products</b>, zero external metadata, zero tuning), Kiban-Ω beats
          exact <code>f32</code> Vector RAG by{" "}
          <b>+{(herbKiban.cover50 - herbVec.cover50).toFixed(1)} pts</b> on{" "}
          <code>cover@50</code> ({herbKiban.cover50}% vs {herbVec.cover50}%) and
          beats exact <code>f32</code> + BM25 Hybrid RAG on every coverage
          cutoff (<b>{herbKiban.cover10}% / {herbKiban.cover20}% /{" "}
          {herbKiban.cover50}%</b> vs {herbHybrid.cover10}% /{" "}
          {herbHybrid.cover20}% / {herbHybrid.cover50}%) while compressing
          vectors 7.8× to 2 bits.
        </p>

        <h2>6. the scoreboard</h2>
        <p>
          Every benchmark below was run on real hardware — a single Intel Core
          Ultra 9 185H (24 MiB <Term id="LLC" />) on a real encrypted NVMe SSD (
          <code>dm-crypt</code> + <code>btrfs</code>, never <code>tmpfs</code>).
          Competitors were tuned properly: <Term id="LMDB" /> with dedicated ID,
          recency, and rank databases; SQLite in WAL mode with composite indexes
          and a 256–512 MiB mmap; HelixDB 2.3.5, ChromaDB 1.5.9, Qdrant Local
          1.20, and Mem0 OSS 2.2.1 on identical cached{" "}
          <code>nomic-embed-text</code> embeddings. Every single read verifies
          its payload, and every engine is closed, reopened, and verified record
          for record.
        </p>
        <p>
          Even when Light-Cone mode is turned off and every single write waits
          for a real <code>fdatasync</code> before returning, leader-follower
          group commit, off-path parity sync, and alternating 2-slot frame
          packing hit <b>{durableKiban.ingest1t}k writes/s</b> (
          <b>{durableKiban.writeP50} µs</b> p50 — right next to the NVMe&apos;s
          ~600 µs hardware floor) on 1 thread and{" "}
          <b>{durableKiban.ops8t}k ops/s</b> on 8 threads:{" "}
          <b>{(durableKiban.ops8t / durableHelix.ops8t).toFixed(1)}× faster</b>{" "}
          than HelixDB 2.3.5 ({durableHelix.ops8t}k ops/s) with{" "}
          <b>{(durableHelix.disk / durableKiban.disk).toFixed(1)}× less disk</b>{" "}
          ({durableKiban.disk} MB vs {durableHelix.disk} MB).
        </p>
        <p>
          In Light-Cone mode on the 8-thread concurrent workload, Kiban-Ω hits{" "}
          <b>{omega.ops}k ops/sec</b> —{" "}
          {(omega.ops / lmdbAsync.ops).toFixed(2)}× faster than LMDB with
          syncing turned off — while cutting write <Term id="p99" /> latency
          from {lmdbAsync.write[1]} µs down to <b>{omega.write[1]} µs</b>. At
          500,000 cold records (6.3× larger than L3 cache), it recalls by ID in{" "}
          <b>{cold.id[0]} µs</b>, newest-10 in <b>{cold.recent[0]} µs</b>, and
          decayed top-10 in <b>{cold.decay[0]} µs</b> at{" "}
          <b>{cold.rss} MiB Peak RSS</b>.
        </p>
        <p>
          One quick reading note on the charts: latency uses a{" "}
          <b>log scale</b>. Each equal tick to the right is <b>10× slower</b> (1
          µs → 10 µs → 100 µs → 1 ms). If a dot sits one tick further right,
          it&apos;s not slightly behind — it&apos;s an order of magnitude
          slower.
        </p>
      </div>

      <BenchExplorer />

      <div className="es-body">
        <h2>where it loses</h2>
        <p>
          We don&apos;t hide losses. On single-threaded bulk uncompressed
          loading, LMDB <code>NO_SYNC</code> hits {W14.rows[2].ingest}k ops/sec
          vs Kiban-Ω&apos;s {single.ingest}k — because Kiban-Ω does real
          per-record WAL framing, parity, and live crystal maintenance on every
          write. At 500k records, SQLite uses less Peak{" "}
          <Term id="RSS">RSS</Term> ({W7.rows[2].rss} MiB vs {cold.rss} MiB),
          though it burns 2.65× more disk and reads 3×–7× slower. And two classic
          textbook tricks we built — fractional cascading and sparse
          sort-then-sweep — lost to simpler cache-friendly baselines on cold
          DRAM, so we kept them tested in the repo and off the hot path.
        </p>

        <h2>crash proofs and what&apos;s next</h2>
        <p>
          We wrote a deterministic volatile-device simulator that models power
          loss, volatile OS page caches, per-lane <code>fdatasync</code>,
          reordered and duplicated unsynced frames, torn 512 B and 4 KiB sectors
          in both data and parity files, blocking <code>output_gate()</code>{" "}
          under a live background flusher, and crashes mid-compaction. Across{" "}
          <b>{VERIFY.crashSeeds.toLocaleString("en")} randomized crash seeds</b>{" "}
          ({VERIFY.singleLane.toLocaleString("en")} single-lane,{" "}
          {VERIFY.crossLane.toLocaleString("en")} cross-lane causal taint,{" "}
          {VERIFY.openFrameRewrites.toLocaleString("en")} mid-rewrite open-frame
          crashes, {VERIFY.tornSectors.toLocaleString("en")} torn-sector heals,
          and {VERIFY.e2e.toLocaleString("en")} full-engine E2E runs), plus{" "}
          <b>{VERIFY.stress8Thread}/{VERIFY.stress8Thread}</b> 8-thread
          concurrent reopen stress runs and{" "}
          <b>{VERIFY.tests}/{VERIFY.tests}</b> passing unit &amp; property
          tests, zero writes released through <code>output_gate()</code> or{" "}
          <code>sync()</code> have ever been lost. Every SIMD kernel has a
          portable scalar twin verified bit-for-bit by differential property
          tests.
        </p>
        <p>
          <Mark>
            Next up on the testing side: physical power-cut and{" "}
            <code>dm-flakey</code> fault injection
          </Mark>{" "}
          on top of our {VERIFY.crashSeeds.toLocaleString("en")} simulator seeds
          and multi-machine benchmarks. Everything here is open, reproducible,
          and built to be pushed harder.
        </p>

        <aside className="es-end">
          <p>Want the raw numbers, microbenchmarks, and repro commands?</p>
          <a href={omegaSource("README.md")}>read the README</a> ·{" "}
          <a href={omegaSource("ARCHITECTURE.md")}>architecture notes</a> ·{" "}
          <a href={omegaSource("BENCHMARKS.md")}>benchmark log</a>
        </aside>
      </div>
    </main>
  );
}
