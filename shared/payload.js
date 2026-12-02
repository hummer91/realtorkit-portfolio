// Representation and byte budgets shared by the extension and server. No Node I/O.
export const GZIP_RESULT_FORMAT = 'gzip-pages-v1';
export const LARGE_COLLECTION_PROFILE = 'large-collection-v1';
export const MAX_PAGE_BYTES = 8_388_608;
export const MAX_LOGICAL_BYTES = 67_108_864; // Exclusive, including the result array and metadata.
export const MAX_INGEST_BYTES = 16_777_216;
export const MAX_PAGES_PER_TARGET = 102;

export class PayloadError extends Error {
  constructor(message, status = 400) {
    super(message); this.name = 'PayloadError'; this.status = status;
    this.code = status === 413 ? 'payload_too_large' : 'invalid_payload';
  }
}
const invalid = () => { throw new PayloadError('Invalid gzip page envelope or content'); };
const tooLarge = () => { throw new PayloadError('Decoded result exceeds its byte limit', 413); };
const encoder = new TextEncoder();
export const jsonBytes = value => encoder.encode(JSON.stringify(value)).byteLength;

function base64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16_384)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16_384));
  return btoa(binary);
}

export function validateEnvelope(envelope, maxBytes = MAX_PAGE_BYTES) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > MAX_PAGE_BYTES) invalid();
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) ||
      Object.keys(envelope).length !== 3 ||
      !['encoding', 'decoded_bytes', 'data'].every(key => Object.hasOwn(envelope, key)) ||
      envelope.encoding !== 'gzip-base64' || !Number.isSafeInteger(envelope.decoded_bytes) ||
      envelope.decoded_bytes < 0 || typeof envelope.data !== 'string') invalid();
  if (envelope.decoded_bytes > maxBytes || envelope.data.length > MAX_INGEST_BYTES) tooLarge();
  // Canonical, padded base64 only; permissive decoders otherwise ignore junk and pad bits.
  const data = envelope.data, alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  // A repeated four-character regexp exhausts V8's regexp stack on large,
  // poorly compressed pages. Scan the alphabet with no backtracking groups.
  if (!data.length || data.length % 4 || /[^A-Za-z0-9+/]/.test(data.slice(0, data.length - padding)) ||
      data.endsWith('==') && (alphabet.indexOf(data.at(-3)) & 15) ||
      !data.endsWith('==') && data.endsWith('=') && (alphabet.indexOf(data.at(-2)) & 3)) invalid();
  let bytes;
  try {
    const binary = atob(data); bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  }
  catch { invalid(); }
  if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes[2] !== 8 || (bytes[3] & 0xe0)) invalid();
  return bytes;
}

// Async iteration closes/cancels its source on the first over-budget chunk.
// Count actual output; a forged decoded_bytes may never enlarge this budget.
export async function readBoundedBytes(chunks, maxBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) invalid();
  const saved = []; let length = 0;
  for await (const chunk of chunks) {
    if (!(chunk instanceof Uint8Array)) invalid();
    if (chunk.byteLength > maxBytes - length) tooLarge();
    length += chunk.byteLength; saved.push(chunk);
  }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of saved) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export function parseDecodedPage(bytes, decodedBytes) {
  if (bytes.byteLength !== decodedBytes) invalid();
  try {
    // Retain a BOM instead of silently removing bytes; reject invalid UTF-8.
    return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch { invalid(); }
}

function webInput(bytes, chunkSize) {
  let offset = 0;
  return new ReadableStream({ pull(controller) {
    if (offset === bytes.length) { controller.close(); return; }
    const end = Math.min(bytes.length, offset + chunkSize);
    controller.enqueue(bytes.subarray(offset, end)); offset = end;
  } });
}
async function* webChunks(stream) {
  const reader = stream.getReader();
  try { while (true) { const { value, done } = await reader.read(); if (done) return; yield value; } }
  finally { try { await reader.cancel(); } catch {} reader.releaseLock(); }
}

export async function encodePage(page) {
  const bytes = encoder.encode(JSON.stringify(page));
  if (bytes.length > MAX_PAGE_BYTES) tooLarge();
  const stream = webInput(bytes, 16_384).pipeThrough(new CompressionStream('gzip'));
  const compressed = await readBoundedBytes(webChunks(stream), MAX_INGEST_BYTES);
  const envelope = { encoding: 'gzip-base64', decoded_bytes: bytes.length, data: base64(compressed) };
  validateEnvelope(envelope);
  return envelope;
}

export async function decodePage(envelope, { maxBytes = MAX_PAGE_BYTES } = {}) {
  const compressed = validateEnvelope(envelope, maxBytes);
  try {
    // Small compressed chunks bound work before each output-budget check.
    const stream = webInput(compressed, 256).pipeThrough(new DecompressionStream('gzip'));
    return parseDecodedPage(await readBoundedBytes(webChunks(stream), maxBytes), envelope.decoded_bytes);
  } catch (error) { if (error instanceof PayloadError) throw error; invalid(); }
}

// Count JSON scaffolding without constructing the uncompressed result string.
// Each page's actual UTF-8 byte length is added after its bounded decode succeeds.
export function logicalMetadataBytes(complexes) {
  return jsonBytes(complexes.map(item => Array.isArray(item.pages) ? { ...item, pages: [] } : item)) +
    complexes.reduce((sum, item) => sum + Math.max(0, (item.pages?.length ?? 0) - 1), 0);
}
