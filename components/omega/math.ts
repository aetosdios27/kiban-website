// Exact ports of the small kiban-omega routines the figures compute live, so
// the numbers on screen are the numbers the engine would produce:
//   src/manifold/memory_id.rs  pack, encode_len_class, compute_check_bits
//   src/manifold/memory_id.rs  fast_crc32 (CRC32C, Castagnoli)
//   src/wal/frame.rs           chain_hash
//   src/simd/gf256.rs          gf256_mul mod 0x11B, ldc parity + reconstruct

const B = BigInt;
const U64 = (v: bigint) => BigInt.asUintN(64, v);
const K1 = B("0x9E3779B97F4A7C15");
const K2 = B("0xBF58476D1CE4E5B9");
const K3 = B("0x94D049BB133111EB");
const K4 = B("0x517CC1B727220A95");

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC32C (Castagnoli), as SSE4.2 `crc32` computes it. */
export function crc32c(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** `MemoryId::encode_len_class`: exact below 64, then 64 + bit length. */
export function lenClass(len: number) {
  return len < 64 ? len : 64 + Math.floor(Math.log2(len)) + 1;
}

/** `MemoryId::compute_check_bits`. */
export function checkBits(
  epoch: number,
  arena: number,
  offset: number,
  lc: number,
  payloadCrc: number,
) {
  let h = K1;
  h ^= (B(epoch) << B(32)) | B(arena);
  h = U64(h * K2);
  h ^= B(offset) ^ (B(lc) << B(48));
  h = U64(h * K3);
  h ^= U64(B(payloadCrc) * K4);
  h ^= h >> B(32);
  return Number(h & B(0xffffffff));
}

/** `MemoryId::pack` → 32 hex digits. */
export function packHex(
  epoch: number,
  arena: number,
  offset: number,
  lc: number,
  check: number,
) {
  const v =
    (B(epoch & 0xffffff) << B(104)) |
    (B(arena & 0xffffff) << B(80)) |
    (B(offset) << B(40)) |
    (B(lc & 0xff) << B(32)) |
    B(check >>> 0);
  return v.toString(16).padStart(32, "0");
}

/** `frame::chain_hash`. */
export function chainHash(
  prev: bigint,
  lane: number,
  lsn: number,
  crc: number,
) {
  let h = prev ^ (B(lane) << B(48)) ^ U64(B(lsn) * K1);
  h = U64(h * K2);
  h ^= U64(B(crc) * K3);
  return h ^ (h >> B(31));
}

/** A lane's chain seed: `0x517C_C1B7_2722_0A95 ^ lane_id`. */
export const chainSeed = (lane: number) => K4 ^ B(lane);

export const hex64 = (v: bigint) => v.toString(16).padStart(16, "0");

/** `gf256_mul` modulo x⁸ + x⁴ + x³ + x + 1. */
export function gfMul(a: number, b: number) {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    const carry = a & 0x80;
    a = (a << 1) & 0xff;
    if (carry) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

/** Multiplicative inverse by search: the field has 255 non-zero elements. */
export function gfInv(a: number) {
  for (let x = 1; x < 256; x++) if (gfMul(a, x) === 1) return x;
  return 0;
}

/** `ldc_encode_parity`: P = Σ (i+1)·Dᵢ over GF(2⁸), byte by byte. */
export function encodeParity(data: Uint8Array[]) {
  const out = new Uint8Array(data[0].length);
  data.forEach((stripe, i) => {
    for (let j = 0; j < out.length; j++) out[j] ^= gfMul(stripe[j], i + 1);
  });
  return out;
}

/** `ldc_reconstruct_stripe`: Dₘ = (m+1)⁻¹ · (P ⊕ Σ_{i≠m} (i+1)·Dᵢ). */
export function reconstruct(
  missing: number,
  data: Uint8Array[],
  parity: Uint8Array,
) {
  const acc = parity.slice();
  data.forEach((stripe, i) => {
    if (i === missing) return;
    for (let j = 0; j < acc.length; j++) acc[j] ^= gfMul(stripe[j], i + 1);
  });
  const inv = gfInv(missing + 1);
  for (let j = 0; j < acc.length; j++) acc[j] = gfMul(acc[j], inv);
  return acc;
}

/** Deterministic PRNG, so every reader sees the same bytes. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const hex2 = (b: number) => b.toString(16).padStart(2, "0");
export const hex8 = (v: number) => (v >>> 0).toString(16).padStart(8, "0");
