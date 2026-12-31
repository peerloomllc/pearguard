package com.pearguard;

/**
 * Unkeyed BLAKE2b-256 (RFC 7693), matching libsodium's crypto_generichash with
 * a 32-byte output and no key. Used by AppBlockerModule to verify parent PINs
 * without shipping native libsodium or JNA libraries.
 */
final class Blake2b256 {
    static final int OUT_BYTES = 32;
    private static final int BLOCK_BYTES = 128;

    private static final long[] IV = {
        0x6a09e667f3bcc908L, 0xbb67ae8584caa73bL,
        0x3c6ef372fe94f82bL, 0xa54ff53a5f1d36f1L,
        0x510e527fade682d1L, 0x9b05688c2b3e6c1fL,
        0x1f83d9abfb41bd6bL, 0x5be0cd19137e2179L,
    };

    private static final int[][] SIGMA = {
        { 0,  1,  2,  3,  4,  5,  6,  7,  8,  9, 10, 11, 12, 13, 14, 15 },
        { 14, 10,  4,  8,  9, 15, 13,  6,  1, 12,  0,  2, 11,  7,  5,  3 },
        { 11,  8, 12,  0,  5,  2, 15, 13, 10, 14,  3,  6,  7,  1,  9,  4 },
        { 7,  9,  3,  1, 13, 12, 11, 14,  2,  6,  5, 10,  4,  0, 15,  8 },
        { 9,  0,  5,  7,  2,  4, 10, 15, 14,  1, 11, 12,  6,  8,  3, 13 },
        { 2, 12,  6, 10,  0, 11,  8,  3,  4, 13,  7,  5, 15, 14,  1,  9 },
        { 12,  5,  1, 15, 14, 13,  4, 10,  0,  7,  6,  3,  9,  2,  8, 11 },
        { 13, 11,  7, 14, 12,  1,  3,  9,  5,  0, 15,  4,  8,  6,  2, 10 },
        { 6, 15, 14,  9, 11,  3,  0,  8, 12,  2, 13,  7,  1,  4, 10,  5 },
        { 10,  2,  8,  4,  7,  6,  1,  5, 15, 11,  9, 14,  3, 12, 13,  0 },
    };

    private Blake2b256() {}

    static byte[] hash(byte[] input) {
        long[] h = IV.clone();
        // Parameter block: digest length = 32, key length = 0, fanout = 1, depth = 1.
        h[0] ^= 0x01010000L ^ OUT_BYTES;

        byte[] block = new byte[BLOCK_BYTES];
        int offset = 0;
        long t0 = 0;
        long t1 = 0;

        while (input.length - offset > BLOCK_BYTES) {
            System.arraycopy(input, offset, block, 0, BLOCK_BYTES);
            offset += BLOCK_BYTES;
            long prev = t0;
            t0 += BLOCK_BYTES;
            if (Long.compareUnsigned(t0, prev) < 0) t1++;
            compress(h, block, t0, t1, false);
        }

        int rem = input.length - offset;
        java.util.Arrays.fill(block, (byte) 0);
        if (rem > 0) System.arraycopy(input, offset, block, 0, rem);
        long prev = t0;
        t0 += rem;
        if (Long.compareUnsigned(t0, prev) < 0) t1++;
        compress(h, block, t0, t1, true);

        byte[] out = new byte[OUT_BYTES];
        for (int i = 0; i < OUT_BYTES; i++) {
            out[i] = (byte) (h[i >>> 3] >>> ((i & 7) << 3));
        }
        return out;
    }

    private static void compress(long[] h, byte[] block, long t0, long t1, boolean last) {
        long[] m = new long[16];
        for (int i = 0; i < 16; i++) {
            int o = i << 3;
            m[i] = ((long) block[o] & 0xffL)
                | (((long) block[o + 1] & 0xffL) << 8)
                | (((long) block[o + 2] & 0xffL) << 16)
                | (((long) block[o + 3] & 0xffL) << 24)
                | (((long) block[o + 4] & 0xffL) << 32)
                | (((long) block[o + 5] & 0xffL) << 40)
                | (((long) block[o + 6] & 0xffL) << 48)
                | (((long) block[o + 7] & 0xffL) << 56);
        }

        long[] v = new long[16];
        System.arraycopy(h, 0, v, 0, 8);
        System.arraycopy(IV, 0, v, 8, 8);
        v[12] ^= t0;
        v[13] ^= t1;
        if (last) v[14] = ~v[14];

        for (int r = 0; r < 12; r++) {
            int[] s = SIGMA[r % 10];
            g(v, 0, 4,  8, 12, m[s[0]],  m[s[1]]);
            g(v, 1, 5,  9, 13, m[s[2]],  m[s[3]]);
            g(v, 2, 6, 10, 14, m[s[4]],  m[s[5]]);
            g(v, 3, 7, 11, 15, m[s[6]],  m[s[7]]);
            g(v, 0, 5, 10, 15, m[s[8]],  m[s[9]]);
            g(v, 1, 6, 11, 12, m[s[10]], m[s[11]]);
            g(v, 2, 7,  8, 13, m[s[12]], m[s[13]]);
            g(v, 3, 4,  9, 14, m[s[14]], m[s[15]]);
        }

        for (int i = 0; i < 8; i++) {
            h[i] ^= v[i] ^ v[i + 8];
        }
    }

    private static void g(long[] v, int a, int b, int c, int d, long x, long y) {
        v[a] = v[a] + v[b] + x;
        v[d] = Long.rotateRight(v[d] ^ v[a], 32);
        v[c] = v[c] + v[d];
        v[b] = Long.rotateRight(v[b] ^ v[c], 24);
        v[a] = v[a] + v[b] + y;
        v[d] = Long.rotateRight(v[d] ^ v[a], 16);
        v[c] = v[c] + v[d];
        v[b] = Long.rotateRight(v[b] ^ v[c], 63);
    }
}
