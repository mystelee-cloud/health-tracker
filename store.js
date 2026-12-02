// 기기 안(브라우저 localStorage)에만 저장한다. 서버로 보내는 코드는 없다.
const K = {
  records: 'ht.records',
  customItems: 'ht.customItems',
  overrides: 'ht.itemOverrides',
  settings: 'ht.settings'
};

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
  return { provider: typeof s.provider === 'string' && s.provider ? s.provider : 'anthropic', keys, models };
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

  upsertRecord(rec) {
    const rs = this.records().filter(r => r.id !== rec.id);
    rs.push(rec);
    this.saveRecords(rs);
  },
  deleteRecord(id) { this.saveRecords(this.records().filter(r => r.id !== id)); },

  // 내보내기 파일에는 API 키를 넣지 않는다
  exportData() {
    return {
      format: 'health-tracker-export', version: 1, exportedAt: new Date().toISOString(),
      records: this.records(), customItems: this.customItems(), itemOverrides: this.overrides()
    };
  },

  // 같은 id의 기록은 가져온 파일 쪽으로 바꾸고, 나머지는 합친다
  importData(data) {
    if (!data || data.format !== 'health-tracker-export' || !Array.isArray(data.records)) {
      throw new Error('건강검진 관리 앱에서 내보낸 파일이 아닙니다.');
    }
    const byId = new Map(this.records().map(r => [r.id, r]));
    data.records.forEach(r => byId.set(r.id, r));
    this.saveRecords([...byId.values()]);
    const ci = new Map(this.customItems().map(i => [i.id, i]));
    (data.customItems || []).forEach(i => ci.set(i.id, i));
    this.saveCustomItems([...ci.values()]);
    this.saveOverrides({ ...this.overrides(), ...(data.itemOverrides || {}) });
    return data.records.length;
  },

  clearAll() { Object.values(K).filter(k => k !== K.settings).forEach(k => localStorage.removeItem(k)); }
};
