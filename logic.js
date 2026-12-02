// 비교·판정·검색 로직. DOM을 쓰지 않는다.
import { ITEMS, SYNONYMS, FINDING_TAG_RULES } from './items.js';

export const SAME_THRESHOLD = 0.02; // 2% 미만 변화는 '변화 없음'

export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = v.replace(/,/g, '').match(/^\s*[<>]?\s*(-?\d+(?:\.\d+)?)\s*$/);
  return m ? parseFloat(m[1]) : null;
}

// 정성 결과의 이상 정도: 0 정상, 1 경계, 2 이상, 3~ 더 심함
export function qualRank(item, v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).replace(/\s/g, '');
  const normal = item.normal || '음성';
  if (normal === '양성') return s.startsWith('양성') ? 0 : 1;
  if (s.startsWith(normal) || /^(음성|정상|특이소견없음|없음)/.test(s)) return 0;
  if (/\+\/-|약양성|경계|미량/.test(s)) return 1;
  const plus = s.match(/(\d)\+/);
  if (plus) return 1 + parseInt(plus[1], 10);
  if (/^0-\d/.test(s)) { const n = parseInt(s.split('-')[1], 10); return n <= 2 ? 0 : 2; }
  return 2;
}

// 참고범위 밖인지: 'high' | 'low' | 'abnormal' | null
// maxExcl/minExcl: '40 미만'처럼 경계값 자체가 범위 밖인 경우
export function outOfRange(item, v) {
  if (item.better === 'qual') return qualRank(item, v) > 0 ? 'abnormal' : null;
  const n = toNumber(v);
  if (n === null) return null;
  if (item.max !== undefined && (item.maxExcl ? n >= item.max : n > item.max)) return 'high';
  if (item.min !== undefined && (item.minExcl ? n <= item.min : n < item.min)) return 'low';
  return null;
}

// ---------- 결과지 참고치 해석 ----------
const NUM = '(-?\\d+(?:\\.\\d+)?)';
const RANGE_RE = new RegExp(`${NUM}\\s*(?:~|–|—|-)\\s*${NUM}`);
const LE_RE = new RegExp(`(?:≤|<=|=<)\\s*${NUM}|${NUM}\\s*이하`);
const LT_RE = new RegExp(`<\\s*${NUM}|${NUM}\\s*미만`);
const GE_RE = new RegExp(`(?:≥|>=|=>)\\s*${NUM}|${NUM}\\s*이상`);
const GT_RE = new RegExp(`>\\s*${NUM}|${NUM}\\s*초과`);
// 성별 표시 뒤에는 숫자나 부등호가 와야 한다(mg 같은 단위 글자와 헷갈리지 않게)
const SEX_RE = /(^|[\s(\[\/,;|])(남자|남성|남|여자|여성|여|male|female|m|f)\s*[:：)\]]?\s*(?=[<>≤≥=\-\d.]|\d)/gi;

const num = m => parseFloat(m.slice(1).find(x => x !== undefined));

// 성별 표시가 없는 한 덩어리 → { min?, max?, minExcl?, maxExcl? } | null
function parseSimple(s) {
  let m = s.match(RANGE_RE);
  if (m) return { min: parseFloat(m[1]), max: parseFloat(m[2]) };
  if ((m = s.match(LE_RE))) return { max: num(m) };
  if ((m = s.match(LT_RE))) return { max: num(m), maxExcl: true };
  if ((m = s.match(GE_RE))) return { min: num(m) };
  if ((m = s.match(GT_RE))) return { min: num(m), minExcl: true };
  return null;
}

// 결과지 참고치 문자열 → 범위 | { male, female } | null(읽지 못함)
export function parseRef(ref) {
  const s = String(ref ?? '').replace(/,(?=\d{3}\b)/g, '').trim();
  if (!s) return null;
  const marks = [...s.matchAll(SEX_RE)].map(m => ({
    sex: /^(남|m)/i.test(m[2]) ? 'male' : 'female',
    start: m.index + m[1].length,
    end: m.index + m[0].length
  }));
  if (marks.length) {
    const out = {};
    marks.forEach((mk, i) => {
      const seg = s.slice(mk.end, i + 1 < marks.length ? marks[i + 1].start : s.length);
      const r = parseSimple(seg);
      if (r && !out[mk.sex]) out[mk.sex] = r;
    });
    return out.male || out.female ? out : null;
  }
  return parseSimple(s);
}

// 해석한 참고치에서 이 사람에게 맞는 범위를 고른다. 남녀가 함께 적혔는데 성별을 모르면 null.
export function pickRange(parsed, sex) {
  if (!parsed) return null;
  if (parsed.male || parsed.female) return sex ? parsed[sex] || null : null;
  return parsed;
}

// 기록에 저장된 결과지 참고치가 있으면 그 범위로 바꾼 항목을 돌려준다
export function withRef(item, ref, sex) {
  if (!ref || item.better === 'qual') return item;
  const r = pickRange(parseRef(ref), sex);
  if (!r) return item;
  const { min, max, minExcl, maxExcl, refText, needsSex, ...rest } = item;
  return { ...rest, ...r, refText: String(ref).trim(), fromReport: true };
}

// 성별에 따라 기준이 다른 항목(female 범위가 있는 항목)을 고른 성별로 맞춘다.
// 기본 min/max는 남성 기준이다. 성별을 모르면 범위를 빼고 needsSex를 붙인다.
export function resolveSex(item, sex) {
  if (!item.female) return item;
  const { female, min, max, minExcl, maxExcl, refText, ...rest } = item;
  if (sex === 'female') return { ...rest, ...female };
  if (sex === 'male') return { ...rest, min, max, minExcl, maxExcl, refText };
  return { ...rest, needsSex: true };
}

function rangeDistance(item, n) {
  if (item.min !== undefined && n < item.min) return item.min - n;
  if (item.max !== undefined && n > item.max) return n - item.max;
  return 0;
}

// 직전값 대비 변화: 'better' | 'worse' | 'same' | null(비교 불가)
export function compare(item, prev, cur) {
  if (prev === null || prev === undefined || prev === '' || cur === null || cur === undefined || cur === '') return null;
  if (item.better === 'none') return null;
  if (item.better === 'qual') {
    const a = qualRank(item, prev), b = qualRank(item, cur);
    if (a === null || b === null) return null;
    return b < a ? 'better' : b > a ? 'worse' : 'same';
  }
  const p = toNumber(prev), c = toNumber(cur);
  if (p === null || c === null) return null;
  if (item.better === 'range') {
    const dp = rangeDistance(item, p), dc = rangeDistance(item, c);
    if (dp === 0 && dc === 0) return 'same';
    const width = (item.max ?? c) - (item.min ?? 0) || Math.abs(p) || 1;
    if (Math.abs(dc - dp) / Math.abs(width) < SAME_THRESHOLD) return 'same';
    return dc < dp ? 'better' : 'worse';
  }
  const base = Math.abs(p) || 1;
  if (Math.abs(c - p) / base < SAME_THRESHOLD) return 'same';
  const up = c > p;
  if (item.better === 'lower') return up ? 'worse' : 'better';
  if (item.better === 'higher') return up ? 'better' : 'worse';
  return null;
}

// 항목 목록 = 기본 항목 + 사용자 항목, 태그 덮어쓰기 반영, 성별 기준 적용
export function buildItems(customItems = [], overrides = {}, sex = '') {
  return [...ITEMS, ...customItems].map(it => {
    const o = overrides[it.id];
    return resolveSex(o ? { ...it, ...o } : it, sex);
  });
}

export function sortRecords(records) {
  return [...records].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

// 각 기록·항목 칸에 직전 측정값과 비교한 결과를 붙인다.
// 판정 순서: ① 그 기록의 결과지 참고치(r.refs) ② 고른 성별의 기본 범위 ③ 공통 기본 범위
// (②③은 buildItems가 미리 맞춰 둔다)
export function annotate(items, records, { sex = '' } = {}) {
  const sorted = sortRecords(records);
  const out = {};
  for (const it of items) {
    let prev = null;
    out[it.id] = sorted.map(r => {
      const v = r.values?.[it.id];
      if (v === undefined || v === null || v === '') return null;
      const jit = withRef(it, r.refs?.[it.id], sex);
      const cell = { value: v, change: compare(jit, prev, v), flag: outOfRange(jit, v), prev };
      if (jit.fromReport) cell.ref = jit.refText;
      prev = v;
      return cell;
    });
  }
  return { sorted, cells: out };
}

export function findingTags(f) {
  const text = `${f.exam} ${f.text}`;
  const tags = new Set(f.tags || []);
  for (const [re, ts] of FINDING_TAG_RULES) if (re.test(text)) ts.forEach(t => tags.add(t));
  return [...tags];
}

function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ''); }

export function expandQuery(q) {
  const words = String(q).trim().split(/[\s,]+/).filter(Boolean);
  // 사전에 있는 말(예: '위', '간')은 태그로만 찾는다. '위험'처럼 글자만 겹치는 결과를 막기 위해서다.
  return words.map(w => ({ word: w, tags: new Set([w, ...(SYNONYMS[w] || [])]), tagOnly: !!SYNONYMS[w] }));
}

// 모든 검색어가 항목 이름·별칭·분류·태그 중 하나와 맞아야 결과에 넣는다
export function searchItems(items, q) {
  const terms = expandQuery(q);
  if (!terms.length) return [];
  return items.filter(it => terms.every(t => {
    if ((it.tags || []).some(tag => t.tags.has(tag))) return true;
    if (t.tagOnly) return (it.aliases || []).some(a => norm(a) === norm(t.word));
    const hay = norm([it.name, it.category, ...(it.aliases || [])].join(' '));
    return hay.includes(norm(t.word));
  }));
}

export function searchFindings(records, q) {
  const terms = expandQuery(q);
  if (!terms.length) return [];
  const res = [];
  for (const r of sortRecords(records)) {
    for (const f of r.findings || []) {
      const tags = findingTags(f);
      const hay = norm(`${f.exam} ${f.text}`);
      if (terms.every(t => tags.some(tag => t.tags.has(tag)) || (!t.tagOnly && hay.includes(norm(t.word))))) {
        res.push({ record: r, finding: f });
      }
    }
  }
  return res;
}
