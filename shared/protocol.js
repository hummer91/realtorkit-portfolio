// Collection contract shared by the server and the web app (the extension half is not in this public copy).
import { GZIP_RESULT_FORMAT, LARGE_COLLECTION_PROFILE } from './payload.js';
export { GZIP_RESULT_FORMAT, LARGE_COLLECTION_PROFILE } from './payload.js';
export const PROTOCOL_VERSION = 3;
export const REDEVELOPMENT_CAPABILITY = 'redevelopment_next_page';

const nextPageKeys = ['ok', 'list_found', 'scroll_moved', 'list_changed', 'visibility_state'];
export function readNextPageDiagnostic(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== nextPageKeys.length || !nextPageKeys.every(key => Object.hasOwn(value, key)) ||
      typeof value.ok !== 'boolean' || typeof value.list_found !== 'boolean' ||
      ![true, false, 'unknown'].includes(value.scroll_moved) || ![true, false, 'unknown'].includes(value.list_changed) ||
      !['hidden', 'visible', 'unknown'].includes(value.visibility_state)) return null;
  return Object.fromEntries(nextPageKeys.map(key => [key, value[key]]));
}
export function nextPageDetail(value) {
  const d = readNextPageDiagnostic(value);
  if (!d) return '';
  const movement = d.scroll_moved === 'unknown' ? '확인 불가' : d.scroll_moved ? '이동' : '이동 없음';
  const change = d.list_changed === 'unknown' ? '확인 불가' : d.list_changed ? '있음' : '없음';
  return `다음 페이지 진단: 트리거 ${d.ok ? '처리' : '실패'}. 목록 ${d.list_found ? '있음' : '없음'}. 스크롤 ${movement}. 목록 변화 ${change}. 표시 상태 ${d.visibility_state}.`;
}
export function readNextPageVisibility(detail) {
  if (typeof detail !== 'string') return null;
  return /^다음 페이지 진단: 트리거 (?:처리|실패)\. 목록 (?:있음|없음)\. 스크롤 (?:이동|이동 없음|확인 불가)\. 목록 변화 (?:있음|없음|확인 불가)\. 표시 상태 (hidden|visible|unknown)\.$/.exec(detail)?.[1] ?? null;
}
export const MINIMAL_PAGES_CAPABILITY = 'minimal_pages_v1';
export const TRADE_TYPES = Object.freeze(['A1', 'B1', 'B2']);
export const NEXT_PAGE_UNSUPPORTED = '다음 페이지 미지원 — 첫 페이지만 저장';
export const supportsRedevelopment = extension => extension?.ok === true &&
  extension.protocol_version === PROTOCOL_VERSION && Array.isArray(extension.capabilities) &&
  extension.capabilities.includes(REDEVELOPMENT_CAPABILITY);
export const supportsLargeCollection = extension => extension?.ok === true &&
  extension.protocol_version === PROTOCOL_VERSION && Array.isArray(extension.capabilities) &&
  [GZIP_RESULT_FORMAT, LARGE_COLLECTION_PROFILE].every(capability => extension.capabilities.includes(capability));
export function targetIdentity(target) {
  const kind = target?.kind ?? 'complex', source_no = target?.source_no ?? target?.complex_no;
  if (!['complex', 'redevelopment'].includes(kind) || typeof source_no !== 'string' ||
      !/^[1-9]\d*$/.test(source_no) || !Number.isSafeInteger(Number(source_no)) ||
      target.complex_no !== (kind === 'redevelopment' ? `redevelopment:${source_no}` : source_no)) return null;
  return { complex_no: target.complex_no, kind, source_no };
}
export function isRedevelopmentRequest(request, target, trade, expectedCursor = null) {
  const keys = ['size', 'redevelopmentAreaNumber', 'tradeTypes', 'userChannelType', 'articleSortType', 'lastInfo', 'seed'];
  return targetIdentity(target)?.kind === 'redevelopment' && request &&
    Object.keys(request).every(key => keys.includes(key)) &&
    String(request.redevelopmentAreaNumber) === target.source_no &&
    request.size === 30 && request.userChannelType === 'PC' && request.articleSortType === 'RANKING_DESC' &&
    Array.isArray(request.tradeTypes) && request.tradeTypes.length === 1 &&
    TRADE_TYPES.includes(trade) && request.tradeTypes[0] === trade &&
    (expectedCursor ? deepEqual(request.lastInfo, expectedCursor.lastInfo) && deepEqual(request.seed, expectedCursor.seed) :
      Array.isArray(request.lastInfo) && request.lastInfo.length === 0 && request.seed === undefined);
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
}
