// 결과지 PDF·사진에서 수치를 뽑는 공통 진입점.
// 사용자가 고른 AI 서비스(providers/)로, 추출하는 순간에만 파일을 보낸다. 결과는 확인 화면을 거쳐 기기에만 저장된다.
// 서비스마다 다른 것(요청 형식, 오류 문구)은 연결부가 맡고, 여기서는 파일 준비·프롬프트·결과 정리를 공통으로 한다.
import { getProvider } from './providers/index.js';

const MAX_IMAGE_SIDE = 2000;

export const SCHEMA = {
  type: 'object',
  properties: {
    exam_date: { type: 'string', description: 'YYYY-MM-DD, 모르면 빈 문자열' },
    place: { type: 'string', description: '검진 기관 이름, 모르면 빈 문자열' },
    values: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          item_id: { type: 'string', description: '목록에 있는 항목이면 그 id, 없으면 빈 문자열' },
          name: { type: 'string', description: '결과지에 적힌 항목 이름' },
          value: { type: 'string', description: '현재 결과 값 그대로(숫자 또는 음성/양성(1+) 등)' },
          unit: { type: 'string' },
          ref: { type: 'string', description: '참고치 문자열, 없으면 빈 문자열' }
        },
        required: ['item_id', 'name', 'value', 'unit', 'ref'],
        additionalProperties: false
      }
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          exam: { type: 'string' },
          text: { type: 'string' },
          abnormal: { type: 'boolean' }
        },
        required: ['exam', 'text', 'abnormal'],
        additionalProperties: false
      }
    }
  },
  required: ['exam_date', 'place', 'values', 'findings'],
  additionalProperties: false
};

export function buildPrompt(items) {
  const list = items.map(i => `${i.id}: ${i.name}${i.aliases ? ' / ' + i.aliases.join(', ') : ''}${i.unit ? ' [' + i.unit + ']' : ''}`).join('\n');
  return `첨부한 건강검진 또는 혈액검사 결과지에서 검사 결과를 뽑아 주세요.

규칙:
- '현재 결과(이번 검사)' 값만 뽑습니다. '이전 결과' 열은 무시합니다.
- 각 값은 아래 항목 목록의 id에 맞춥니다. 같은 검사가 여러 장에 반복되면 한 번만 넣습니다.
- 목록에 없는 검사는 item_id를 빈 문자열로 두고 name에 결과지의 이름을 적습니다.
- 정성 결과는 결과지 표기 그대로 적습니다(예: 음성, 양성(1+), 약양성(+/-), 정상, 질환의심).
- 빈 칸이거나 검사하지 않은 항목은 넣지 않습니다. 값을 추측하지 않습니다.
- 영상·내시경·심전도 등 문장으로 된 소견과 종합 판정은 findings에 넣고, 이상이 있으면 abnormal을 true로 둡니다.
- 이름, 주민등록번호, 주소, 등록번호 같은 개인 식별 정보는 어디에도 넣지 않습니다.

항목 목록 (id: 이름 / 별칭 [단위]):
${list}`;
}

function readAsDataURL(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

// 큰 사진은 줄여서 보낸다(요청 크기 제한 대비)
async function imagePart(file) {
  const url = await readAsDataURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { kind: 'image', mediaType: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.9).split(',')[1] };
}

async function pdfPart(file) {
  return { kind: 'pdf', mediaType: 'application/pdf', data: (await readAsDataURL(file)).split(',')[1] };
}

// 서비스 응답 글에서 JSON 하나를 꺼낸다. 앞뒤에 설명이나 ``` 표시가 붙어 있어도 된다.
export function parseJsonText(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('추출 결과를 읽지 못했습니다.');
  try { return JSON.parse(m[0]); }
  catch { throw new Error('추출 결과를 읽지 못했습니다.'); }
}

const str = v => (v === null || v === undefined ? '' : String(v));

// 어느 서비스에서 왔든 같은 모양으로 맞춘다. 확인 화면은 이 모양만 받는다.
export function normalize(raw, items) {
  const ids = new Set(items.map(i => i.id));
  const date = str(raw?.exam_date).trim();
  const out = {
    exam_date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
    place: str(raw?.place).trim(),
    values: (Array.isArray(raw?.values) ? raw.values : [])
      .filter(v => v && typeof v === 'object')
      .map(v => ({
        item_id: ids.has(str(v.item_id)) ? str(v.item_id) : '',
        name: str(v.name).trim(),
        value: str(v.value).trim(),
        unit: str(v.unit).trim(),
        ref: str(v.ref).trim()
      }))
      .filter(v => v.value !== '' && (v.item_id || v.name)),
    findings: (Array.isArray(raw?.findings) ? raw.findings : [])
      .filter(f => f && typeof f === 'object')
      .map(f => ({ exam: str(f.exam).trim(), text: str(f.text).trim(), abnormal: f.abnormal === true }))
      .filter(f => f.exam || f.text)
  };
  if (raw?.truncated) out.truncated = true;
  return out;
}

export async function extractFromFiles(files, items, settings, onStatus = () => {}) {
  const provider = getProvider(settings.provider);
  const apiKey = settings.keys?.[provider.id] || '';
  const model = settings.models?.[provider.id] || provider.models[0].id;
  if (!apiKey) throw new Error(`설정에서 ${provider.label} API 키를 먼저 넣어 주세요.`);

  onStatus('파일을 준비하는 중…');
  const parts = [];
  for (const f of files) {
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) parts.push(await pdfPart(f));
    else if (f.type.startsWith('image/')) parts.push(await imagePart(f));
    else throw new Error(`지원하지 않는 파일입니다: ${f.name}`);
  }

  onStatus(`${provider.label}이(가) 결과지를 읽는 중… (1~2분 걸릴 수 있습니다)`);
  let res;
  try {
    res = await provider.extract({ apiKey, model, parts, prompt: buildPrompt(items), schema: SCHEMA });
  } catch (e) {
    // fetch 자체가 실패하면(네트워크 끊김, 회사망 차단 등) TypeError가 난다
    if (e instanceof TypeError) throw new Error(`${provider.host}에 연결하지 못했습니다. 인터넷 연결을 확인하거나, 회사망이라면 이 주소가 막혀 있는지 확인해 주세요.`);
    throw e;
  }
  if (res.stopReason === 'refusal') throw new Error(`${provider.label}이(가) 이 요청을 처리하지 않았습니다. 다른 파일로 다시 시도해 주세요.`);
  const parsed = parseJsonText(res.text);
  if (res.stopReason === 'max_tokens') parsed.truncated = true;
  return normalize(parsed, items);
}
