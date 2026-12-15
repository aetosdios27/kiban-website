// Every number on the Kiban-Ω page, copied from the engine's own reports at
// one commit. Nothing here is computed or rounded for the site: if a value
// changes, it changes in README.md / BENCHMARKS.md first.

export const OMEGA_REPO = "https://github.com/aetosdios27/kiban-omega";
export const OMEGA_COMMIT = "a86533d";
export const omegaSource = (file: string) =>
  `${OMEGA_REPO}/blob/${OMEGA_COMMIT}/${file}`;

export const HOST = {
  cpu: "Intel Core Ultra 9 185H",
  llc: "24 MiB L3",
  disk: "WD PC SN740 NVMe + dm-crypt + btrfs",
  corpus: "held-out natural-language corpus, avg 318.6 B",
};

/** How an engine promises durability in a benchmark row. */
export type Mode = "external" | "async" | "sync";

export const MODE_LABEL: Record<Mode, string> = {
  external: "external synchrony (output_gate)",
  async: "async, no per-op fdatasync",
  sync: "per-op fdatasync",
};

/** p50 / p99 / p999 in microseconds. */
export type Tail = [number, number, number];

// README.md, "8-Thread Concurrent Mixed Workload (W6)".
export const W6 = {
  title: "W6 · 8 threads, mixed turns",
  setup:
    "8 OS threads on disjoint agents: 20% writes, 30% get_id, 25% recent_for_agent(10), 25% top_important(10).",
  contract:
    "Each Kiban-Ω thread gates once at end of batch, modelling writes buffered before an LLM call. Competitors commit a transaction on every write.",
  rows: [
    {
      name: "Kiban-Ω (8-shard HotRaw)",
      mode: "external",
      ops: 462.5,
      write: [10.4, 24.5, 52.5],
      read: [0.11, 0.91, 1.31],
      lead: true,
    },
    {
      name: "LMDB (heed) NO_SYNC",
      mode: "async",
      ops: 309.7,
      write: [13.1, 888.9, 1078.8],
      read: [0.41, 1.42, 5.08],
    },
    {
      name: "SQLite WAL sync=NORMAL",
      mode: "async",
      ops: 57.6,
      write: [17.8, 4414.5, 103636.4],
      read: [1.33, 11.76, 38.94],
    },
    {
      name: "Kiban v2 (SharedKiban)",
      mode: "sync",
      ops: 7.3,
      write: [1487.1, 4909.9, 8646.4],
      read: [626.34, 4592.33, 8780.18],
    },
    {
      name: "SQLite WAL sync=FULL",
      mode: "sync",
      ops: 5.1,
      write: [699.0, 3163.4, 1230864.8],
      read: [1.91, 11.12, 28.35],
    },
    {
      name: "LMDB (heed) SYNC",
      mode: "sync",
      ops: 3.7,
      write: [1293.4, 66324.5, 91819.8],
      read: [0.83, 3.35, 7.22],
    },
  ] as {
    name: string;
    mode: Mode;
    ops: number;
    write: Tail;
    read: Tail;
    lead?: boolean;
  }[],
};

// README.md, "Cold > 4× LLC Scale — 500,000 Records × 5,000 Agents (W7)".
export const W7 = {
  title: "W7 · 500k records, 5,000 agents, cold",
  setup:
    "159.3 MB raw payload, 6.3× the L3 cache. 50,000 random verified queries per workload. Peak RSS measured in isolated per-engine subprocesses.",
  contract:
    "Kiban-Ω latencies are on hot-raw records before compact(); cold-compacted rANS reads drop from 1.07 µs uncached to 0.07 µs p50 under the SIEVE cache. Disk is shown before compact(), with the post-compact() footprint beside it.",
  rows: [
    {
      name: "Kiban-Ω (HotRawColdRans)",
      id: [0.36, 0.51, 0.65],
      recent: [0.38, 0.57, 0.68],
      decay: [0.06, 0.24, 0.34],
      rss: 249.8,
      disk: 286.6,
      diskCold: 162.5,
      lead: true,
    },
    {
      name: "LMDB (heed) 2 GiB map",
      id: [0.61, 2.16, 4.1],
      recent: [0.58, 0.86, 2.02],
      decay: [0.63, 0.94, 1.26],
      rss: 455.7,
      disk: 232.8,
    },
    {
      name: "SQLite WAL mmap=512 MiB",
      id: [1.1, 4.58, 12.99],
      recent: [1.27, 1.7, 4.2],
      decay: [1.4, 1.98, 4.38],
      rss: 209.2,
      disk: 408.5,
    },
    {
      name: "Kiban v2 (agent_memory)",
      id: [0.9, 1.57, 3.68],
      recent: [2.27, 3.02, 6.13],
      decay: [2.21, 2.95, 5.76],
      rss: 919.4,
      disk: 203.4,
    },
  ] as {
    name: string;
    id: Tail;
    recent: Tail;
    decay: Tail;
    rss: number;
    disk: number;
    diskCold?: number;
    lead?: boolean;
  }[],
};

// README.md, "Single-Thread Showdown & Reopen Verification (W1–W4)".
export const W14 = {
  title: "W1–W4 · 50k records, 500 agents, one thread",
  setup:
    "15.90 MB raw payload. Every engine closed and reopened with 50,000 / 50,000 records verified bit-exact.",
  contract:
    "LC rows provide external synchrony, not per-op fdatasync. The Sync row is the same engine paying an fdatasync on every write, for a direct comparison. Synced W1 p50 values are medians over 100 individual commits.",
  rows: [
    {
      name: "Kiban-Ω LC HotRawColdRans",
      mode: "external",
      ingest: 110.9,
      ingestP50: 8.2,
      id: [0.25, 0.46],
      recent: [0.06, 0.09],
      decay: [0.04, 0.05],
      disk: 28.59,
      diskCold: 16.52,
      lead: true,
    },
    {
      name: "Kiban-Ω LC InlineRans",
      mode: "external",
      ingest: 81.2,
      ingestP50: 12.8,
      id: [2.45, 3.33],
      recent: [0.07, 0.31],
      decay: [0.04, 0.06],
      disk: 17.29,
    },
    {
      name: "LMDB (heed) NO_SYNC",
      mode: "async",
      ingest: 694.2,
      ingestP50: 5.5,
      id: [0.31, 0.89],
      recent: [0.21, 0.42],
      decay: [0.21, 0.37],
      disk: 31.71,
    },
    {
      name: "SQLite WAL sync=NORMAL",
      mode: "async",
      ingest: 50.0,
      ingestP50: 12.5,
      id: [0.99, 3.08],
      recent: [1.24, 1.86],
      decay: [1.28, 1.89],
      disk: 26.06,
    },
    {
      name: "Kiban-Ω Sync HotRawColdRans",
      mode: "sync",
      ingest: 86.7,
      ingestP50: 955.3,
      id: [0.24, 0.43],
      recent: [0.07, 0.1],
      decay: [0.04, 0.05],
      disk: 29.07,
      diskCold: 16.52,
    },
    {
      name: "Kiban v2 (agent_memory)",
      mode: "sync",
      ingest: 115.3,
      ingestP50: 575.4,
      id: [0.66, 1.2],
      recent: [0.98, 2.05],
      decay: [0.87, 1.76],
      disk: 23.21,
    },
    {
      name: "SQLite WAL sync=FULL",
      mode: "sync",
      ingest: 176.7,
      ingestP50: 565.9,
      id: [1.01, 1.72],
      recent: [1.22, 1.77],
      decay: [1.26, 1.89],
      disk: 26.06,
    },
    {
      name: "LMDB (heed) SYNC",
      mode: "sync",
      ingest: 106.0,
      ingestP50: 1052.6,
      id: [0.43, 0.85],
      recent: [0.22, 0.49],
      decay: [0.22, 0.48],
      disk: 31.71,
    },
  ] as {
    name: string;
    mode: Mode;
    ingest: number;
    ingestP50: number;
    id: [number, number];
    recent: [number, number];
    decay: [number, number];
    disk: number;
    diskCold?: number;
    lead?: boolean;
  }[],
};

// BENCHMARKS.md, Part A Item 3 (A1): Light-Cone Commit on the real NVMe.
export const LIGHT_CONE = {
  /** Classic put_durable(): synchronous fdatasync per write, p50, ms. */
  durablePutMs: 1.022,
  /** Light-Cone put(): lock-free append, p50, ns (4 lanes, 2 ms batch). */
  lightPutNs: 490,
  speedup: 2086.6,
  /** Default background flush interval, ms (WalConfig::bg_flush_interval). */
  flushIntervalMs: 2,
  /** fsync_done → gate_release wake latency, p50, µs. */
  gateWakeUs: 5.05,
  /** Gates already satisfied when a synthetic LLM call returned. */
  presatisfied: [
    { delayMs: 50, trials: 10, satisfied: 1 },
    { delayMs: 300, trials: 5, satisfied: 1 },
    { delayMs: 1000, trials: 3, satisfied: 1 },
  ],
};

// BENCHMARKS.md Part A (A3) and README W4.
export const DECAY = {
  /** W4 Decay-10 p50 / p99, µs, 50k records. */
  w4: W14.rows[0].decay,
  /** A3 warm, N = 100,000, DecayTopK<10> read p50 ns vs naive rescore + heap. */
  warmCrystalNs: 21.5,
  warmNaiveNs: 409099,
  crystalBytes: 416,
};

// README trade-offs plus the W1 and W7 tables above.
export const NEGATIVE = [
  {
    id: "w1",
    title: "Single-thread bulk ingest (W1)",
    ours: "110.9 kops/s",
    theirs: "694.2 kops/s LMDB NO_SYNC · 176.7 SQLite FULL · 115.3 Kiban v2",
    why: "put_new maintains per-record Light-Cone WAL framing, GF(2⁸) parity and live Crystal state. Engines without that bookkeeping win single-thread batched uncompressed ingest.",
  },
  {
    id: "rss",
    title: "Peak RSS at 500k records (W7)",
    ours: "249.8 MiB",
    theirs: "210.4 MiB SQLite",
    why: "SQLite holds slightly less in memory, at the cost of 410.3 MB on disk (2.52× larger) and 3×–22× slower cold reads.",
  },
  {
    id: "b6",
    title: "Fractional cascading (B6)",
    ours: "804 ns",
    theirs: "617 ns independent Eytzinger",
    why: "1.30× slower and +24 B/key: pointer-chasing stalls on cold data larger than 4× LLC. Kept tested, excluded from the hot path.",
  },
  {
    id: "b8",
    title: "Sparse sort-then-sweep (B8)",
    ours: "441–989 ns/key",
    theirs: "67–102 ns/key 16-way prefetch pipeline",
    why: "Sorting a sparse batch costs more than it saves. The 16-way software-prefetch pipeline stays; this does not.",
  },
  {
    id: "gf64",
    title: "Scalar GF(2⁶⁴) syndrome diff (in RAM)",
    ours: "slower than a RAM scan (scalar)",
    theirs: "contiguous local RAM scan",
    why: "It cuts remote snapshot sync bandwidth 780× (1 KB instead of 800 KB), but the scalar implementation, without VPCLMULQDQ, is slower than simply scanning local memory.",
  },
] as {
  id: string;
  title: string;
  ours: string;
  theirs: string;
  why: string;
}[];

// BENCHMARKS.md, "Strict Per-Write fsync Head-to-Head: KibanOmega vs HelixDB 2.3.5 (Idle CPU)".
export const DURABLE_HELIX = {
  title: "Strict per-write fsync · Kiban-Ω vs HelixDB 2.3.5 (idle CPU)",
  setup:
    "Idle machine (~89% CPU idle), real encrypted NVMe. Every write in both engines is durably flushed to disk before acknowledgement. 10,000 / 10,000 reopen verified.",
  contract:
    "Kiban-Ω uses leader-follower group commit, off-path parity sync, and alternating 2-slot frame packing (verified by 3,000 mid-rewrite crash seeds). HelixDB 2.3.5 runs over loopback HTTP backed by LMDB sync (HTTP Noop floor: 81.4 µs p50).",
  rows: [
    {
      name: "Kiban-Ω (Python ctypes, durable ack)",
      mode: "sync" as Mode,
      ingest1t: 1.18,
      writeP50: 859.1,
      writeP99: 1691.4,
      idP50: 2.0,
      idP99: 3.3,
      ops8t: 26.84,
      write8tP99: 18874.7,
      disk: 4.89,
      lead: true,
    },
    {
      name: "HelixDB 2.3.5 (HTTP loopback, LMDB sync)",
      mode: "sync" as Mode,
      ingest1t: 0.1,
      writeP50: 4126.1,
      writeP99: 158686.2,
      idP50: 100.3,
      idP99: 732.8,
      ops8t: 1.23,
      write8tP99: 101592.9,
      disk: 28.57,
    },
  ],
};

// BENCHMARKS.md, "Everyone on the Block" Agent-Memory Showdown.
export const BLOCK_SHOWDOWN = {
  title: "Agent-memory showdown · local vector & memory engines",
  setup:
    "Same NVMe host, identical 10,000-record text corpus (B-W1..B-W3) and identical cached 768-dim nomic-embed-text vectors (B-W4, 2,640 docs / 100 queries). 100% payload & reopen verified.",
  contract:
    "Kiban-Ω LC runs external synchrony; ChromaDB and Qdrant Local are local persistent clients; Mem0 OSS runs local Ollama qwen2.5:3b inside add().",
  rows: [
    {
      name: "Kiban-Ω (Python ctypes, LC)",
      ingestP50: 9.3,
      searchP50: 167,
      disk: 3.02,
      lead: true,
    },
    {
      name: "ChromaDB 1.5.9 (PersistentClient)",
      ingestP50: 10471,
      searchP50: 631,
      disk: 11.66,
    },
    {
      name: "Qdrant Local 1.20 (Mem0 backend)",
      ingestP50: 2322,
      searchP50: 3639,
      disk: 20.73,
    },
    {
      name: "Mem0 OSS 2.2.1 (qwen2.5:3b + Qdrant)",
      ingestP50: 29192700,
      searchP50: 15337,
      disk: 0.01,
    },
  ],
};

// BENCHMARKS.md, "Salesforce HERB Enterprise Retrieval Benchmark (24 Held-Out Products)".
export const HERB = {
  title: "Salesforce HERB · 815q enterprise retrieval (24 held-out products)",
  setup:
    "30 enterprise products, 38,600 workplace artifacts (Slack, PRs, meetings, docs), 41,315 chunks, 815 questions. All 3 arms receive byte-for-byte identical raw text chunks and cached 768-dim nomic-embed-text embeddings.",
  contract:
    "Zero external metadata (entities=[]), zero HERB-specific weight tuning (pure 3-way RRF k=60 engine defaults), reported on the 24 completely untouched holdout products. Kiban-Ω compresses vectors 7.8× to 2-bit TurboQuant+QJL while Vector and Hybrid use exact f32.",
  rows: [
    {
      name: "Kiban-Ω Cognitive (3-way RRF, 2-bit vectors)",
      cite10: 7.0,
      cover10: 30.4,
      cite20: 12.4,
      cover20: 43.3,
      cite50: 22.6,
      cover50: 57.7,
      lead: true,
    },
    {
      name: "Hybrid RAG (exact f32 + BM25 RRF)",
      cite10: 6.7,
      cover10: 27.9,
      cite20: 11.2,
      cover20: 41.2,
      cite50: 20.1,
      cover50: 55.2,
    },
    {
      name: "Vector RAG (exact f32 cosine)",
      cite10: 5.1,
      cover10: 25.2,
      cite20: 8.7,
      cover20: 33.1,
      cite50: 16.9,
      cover50: 42.6,
    },
  ],
};

export const VERIFY = {
  crashSeeds: 25000,
  tests: 108,
  singleLane: 10000,
  crossLane: 10000,
  openFrameRewrites: 3000,
  tornSectors: 1000,
  e2e: 1000,
  stress8Thread: 180,
};
