import { Bytes } from 'firebase/firestore';

/**
 * Compresses a UTF-8 string into a gzip Uint8Array using the browser's native CompressionStream.
 * Returns null if CompressionStream is unavailable so callers can fall back to plain JSON.
 */
export async function gzipString(input: string): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined' || typeof Blob === 'undefined') {
    return null;
  }
  try {
    const stream = new Blob([input]).stream().pipeThrough(new CompressionStream('gzip'));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch (err) {
    console.warn('Gzip compression failed, falling back to plain JSON:', err);
    return null;
  }
}

/**
 * Decompresses a gzip Uint8Array back into a UTF-8 string.
 */
export async function gunzipToString(compressed: Uint8Array): Promise<string> {
  if (typeof DecompressionStream === 'undefined' || typeof Blob === 'undefined') {
    throw new Error('DecompressionStream is not supported in this browser.');
  }
  const stream = new Blob([compressed as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}

/**
 * Builds a Firestore document payload using gzip Bytes when supported,
 * shrinking JSON payloads by ~75-85% to stay well below Firestore's 1 MiB document limit.
 */
export async function buildCompressedFirestorePayload(
  data: unknown,
  updatedAt: string,
  updatedByClient: string
): Promise<Record<string, unknown>> {
  const json = JSON.stringify(data);
  const compressed = await gzipString(json);
  if (compressed) {
    return {
      payloadGzip: Bytes.fromUint8Array(compressed),
      encoding: 'gzip',
      rawBytes: json.length,
      compressedBytes: compressed.byteLength,
      updatedAt,
      updatedByClient,
    };
  }
  return {
    payloadJson: json,
    encoding: 'plain',
    updatedAt,
    updatedByClient,
  };
}

/**
 * Reads either a new gzip-compressed Firestore payload or a legacy payloadJson string.
 */
export async function parseCompressedFirestorePayload<T>(
  docData: Record<string, unknown> | undefined
): Promise<T | null> {
  if (!docData) return null;

  const gzipField = docData.payloadGzip as { toUint8Array?: () => Uint8Array } | undefined;
  if (gzipField && typeof gzipField.toUint8Array === 'function') {
    try {
      const json = await gunzipToString(gzipField.toUint8Array());
      return JSON.parse(json) as T;
    } catch (err) {
      console.error('Failed to decompress Firestore payloadGzip:', err);
      return null;
    }
  }

  if (typeof docData.payloadJson === 'string') {
    try {
      return JSON.parse(docData.payloadJson) as T;
    } catch (err) {
      console.error('Failed to parse Firestore payloadJson:', err);
      return null;
    }
  }

  return null;
}

/**
 * Compact 64-bit dual-FNV-1a hash (~12-13 base36 chars) for transaction row deduplication.
 * Replaces ~70-byte raw fingerprint strings so 100,000+ rows compress cleanly.
 */
export function hashFingerprint(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
}