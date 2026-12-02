import { createInflateRaw, crc32 } from 'node:zlib';
import { GZIP_RESULT_FORMAT, MAX_PAGE_BYTES, MAX_LOGICAL_BYTES, MAX_PAGES_PER_TARGET,
  PayloadError, validateEnvelope, readBoundedBytes, parseDecodedPage, logicalMetadataBytes } from '../../shared/payload.js';

const invalid = () => { throw new PayloadError('Invalid gzip page envelope or content'); };
const u16 = (bytes, offset) => bytes[offset] | bytes[offset + 1] << 8;
const u32 = (bytes, offset) => new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true);
function headerLength(bytes) {
  const flags = bytes[3], end = bytes.length - 8; let offset = 10;
  if (flags & 4) { if (offset + 2 > end) invalid(); const length = u16(bytes, offset); offset += 2 + length; }
  for (const flag of [8, 16]) if (flags & flag) {
    while (offset < end && bytes[offset] !== 0) offset++;
    if (offset >= end) invalid(); offset++;
  }
  if (flags & 2) {
    if (offset + 2 > end || (crc32(bytes.subarray(0, offset)) & 0xffff) !== u16(bytes, offset)) invalid();
    offset += 2;
  }
  if (offset >= end) invalid();
  return offset;
}

export async function decodeGzipPage(envelope, { maxBytes = MAX_PAGE_BYTES } = {}) {
  const compressed = validateEnvelope(envelope, maxBytes), offset = headerLength(compressed);
  // Validate a single gzip member explicitly: Gunzip accepts concatenated members
  // and zero padding, whereas the browser's DecompressionStream rejects them.
  // InflateRaw still uses the native zlib stream with output backpressure.
  const stream = createInflateRaw({ chunkSize: 16_384 });
  try {
    stream.end(compressed.subarray(offset));
    const bytes = await readBoundedBytes(stream, maxBytes);
    if (stream.bytesWritten !== compressed.length - offset - 8 ||
        crc32(bytes) !== u32(compressed, compressed.length - 8) ||
        bytes.length !== u32(compressed, compressed.length - 4)) invalid();
    return parseDecodedPage(bytes, envelope.decoded_bytes);
  } catch (error) {
    if (error instanceof PayloadError) throw error;
    invalid();
  } finally { stream.destroy(); }
}

export async function decodeCompressedResults(complexes) {
  let logicalBytes = logicalMetadataBytes(complexes);
  if (logicalBytes >= MAX_LOGICAL_BYTES) throw new PayloadError('Logical result must be below 64 MiB', 413);
  // Validate every small envelope and page count before starting any decompressor.
  for (const item of complexes) {
    if (!item.pages) continue;
    const maxPages = MAX_PAGES_PER_TARGET * (item.kind === 'redevelopment' ? 3 : 1);
    if (item.pages.length > maxPages) throw new PayloadError('Too many compressed pages');
    for (const envelope of item.pages) validateEnvelope(envelope);
  }
  const results = [];
  for (const item of complexes) {
    if (!item.pages) { results.push(item); continue; }
    const pages = [];
    for (const envelope of item.pages) {
      const page = await decodeGzipPage(envelope, { maxBytes: Math.min(MAX_PAGE_BYTES, MAX_LOGICAL_BYTES - 1 - logicalBytes) });
      // decoded_bytes is usable only after actual stream output matches it.
      logicalBytes += envelope.decoded_bytes; pages.push(page);
    }
    if (item.kind === 'redevelopment') for (const trade of ['A1', 'B1', 'B2'])
      if (pages.filter(page => page?.request?.tradeTypes?.[0] === trade).length > MAX_PAGES_PER_TARGET)
        throw new PayloadError('Too many compressed pages for a trade');
    results.push({ ...item, pages });
  }
  return { result_format: GZIP_RESULT_FORMAT, complexes: results };
}
