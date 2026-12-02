// 기기 안(브라우저 localStorage)에만 저장한다. 서버로 보내는 코드는 없다.
const K = {
  records: 'ht.records',
  customItems: 'ht.customItems',
  overrides: 'ht.itemOverrides',
  settings: 'ht.settings',
  profile: 'ht.profile',
  consent: 'ht.consent'
};

const SEXES = ['male', 'female'];

// 예시 데이터 기록 id는 이 글자로 시작한다. 내보내기에는 넣지 않는다.
export const SAMPLE_PREFIX = 'sample-';
export const isSample = r => typeof r?.id === 'string' && r.id.startsWith(SAMPLE_PREFIX);

// 가져올 수 있는 기록인지: id 문자열, 날짜 YYYY-MM-DD, values·refs는 객체, findings는 배열
export function validRecord(r) {
  const obj = v => v === undefined || (v !== null && typeof v === 'object' && !Array.isArray(v));
  return !!r && typeof r === 'object' && typeof r.id === 'string' && r.id !== '' &&
    typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) &&
    obj(r.values) && obj(r.refs) && (r.findings === undefined || Array.isArray(r.findings));
}

function checkFormat(data) {
  if (!data || data.format !== 'health-tracker-export' || !Array.isArray(data.records)) {
    throw new Error('건강검진 관리 앱에서 내보낸 파일이 아닙니다.');
  }
}

function read(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
  catch { return fallback; }
}
function write(key, value) { localStorage.setItem(key, JSON.stringify(value)); }

// 설정 형식: { provider, keys: { 서비스id: 키 }, models: { 서비스id: 모델 } }
// v4까지의 { apiKey, model }은 Claude(anthropic) 설정으로 옮긴다. 키와 모델은 그대로 유지된다.
export function migrateSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const keys = { ...(s.keys || {}) };
  const models = { ...(s.models || {}) };
  if (typeof s.apiKey === 'string' && s.apiKey && !keys.anthropic) keys.anthropic = s.apiKey;
  if (typeof s.model === 'string' && s.model && !models.anthropic) models.anthropic = s.model;
  // acks: 학습 사용 경고를 확인한 서비스별 키 지문(키 자체가 아니다)
  const acks = s.acks && typeof s.acks === 'object' ? { ...s.acks } : {};
  return { provider: typeof s.provider === 'string' && s.provider ? s.provider : 'anthropic', keys, models, acks };
}

export const store = {
  records: () => read(K.records, []),
  saveRecords: rs => write(K.records, rs),
  customItems: () => read(K.customItems, []),
  saveCustomItems: xs => write(K.customItems, xs),
  overrides: () => read(K.overrides, {}),
  saveOverrides: o => write(K.overrides, o),
  settings: () => migrateSettings(read(K.settings, {})),
  saveSettings: s => write(K.settings, migrateSettings(s)),
  // 판정 기준용 성별. 기기에만 저장하고, 사용자가 내보내기를 할 때만 파일에 들어간다.
  profile: () => { const p = read(K.profile, {}); return { sex: SEXES.includes(p.sex) ? p.sex : '' }; },
  saveProfile: p => write(K.profile, { sex: SEXES.includes(p.sex) ? p.sex : '' }),
  // "확인하고 시작하기" 기록. 기기에만 저장한다.
  consent: () => read(K.consent, null),
  saveConsent: c => write(K.consent, c),

  upsertRecord(rec) {
    const rs = this.records().filter(r => r.id !== rec.id);
    rs.push(rec);
    this.saveRecords(rs);
  },
  deleteRecord(id) { this.saveRecords(this.records().filter(r => r.id !== id)); },

  // 내보내기 파일에는 API 키를 넣지 않는다
  exportData() {
    return {
      format: 'health-tracker-export', version: 2, exportedAt: new Date().toISOString(),
      records: this.records().filter(r => !isSample(r)), customItems: this.customItems(), itemOverrides: this.overrides(), profile: this.profile()
    };
  },

  // 같은 id의 기록은 가져온 파일 쪽으로 바꾸고, 나머지는 합친다.
  // v1 파일(성별·결과지 참고치 없음)도 그대로 가져온다. v2에서 늘어난 것은 기록의 refs와 profile뿐이라 변환이 필요 없다.
  // 성별은 이 기기에 아직 고르지 않았을 때만 파일 쪽 값을 쓴다.
  // 가져오기 전에 보여 줄 요약: 기록 수, 날짜 범위, 덮어쓸 기록 수, 형식이 틀려 버릴 기록 수
  previewImport(data) {
    checkFormat(data);
    const ok = data.records.filter(validRecord);
    const have = new Set(this.records().map(r => r.id));
    const dates = ok.map(r => r.date).sort();
    return {
      count: ok.length,
      invalid: data.records.length - ok.length,
      overwrite: ok.filter(r => have.has(r.id)).length,
      from: dates[0] || '', to: dates[dates.length - 1] || '',
      customItems: Array.isArray(data.customItems) ? data.customItems.length : 0,
      sex: SEXES.includes(data.profile?.sex) ? data.profile.sex : ''
    };
  },

  importData(data) {
    checkFormat(data);
    const ok = data.records.filter(validRecord);
    const byId = new Map(this.records().map(r => [r.id, r]));
    ok.forEach(r => byId.set(r.id, r));
    this.saveRecords([...byId.values()]);
    const ci = new Map(this.customItems().map(i => [i.id, i]));
    (data.customItems || []).forEach(i => ci.set(i.id, i));
    this.saveCustomItems([...ci.values()]);
    this.saveOverrides({ ...this.overrides(), ...(data.itemOverrides || {}) });
    if (!this.profile().sex && SEXES.includes(data.profile?.sex)) this.saveProfile({ sex: data.profile.sex });
    return ok.length;
  },

  clearAll() { Object.values(K).filter(k => k !== K.settings).forEach(k => localStorage.removeItem(k)); }
};
