// 결과지 PDF·사진에서 수치를 뽑는다.
// 이 순간에만 파일이 Claude API(api.anthropic.com)로 전송된다. 결과는 확인 화면을 거쳐 기기에만 저장된다.
// 빌드 도구 없이 쓰는 정적 웹앱이라 SDK 대신 fetch로 Messages API를 직접 부른다.

const API_URL = 'https://api.anthropic.com/v1/messages';
const MAX_IMAGE_SIDE = 2000;

const SCHEMA = {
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

function prompt(items) {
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
async function imageBlock(file) {
  const url = await readAsDataURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const data = c.toDataURL('image/jpeg', 0.9).split(',')[1];
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } };
}

async function pdfBlock(file) {
  const data = (await readAsDataURL(file)).split(',')[1];
  return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
}

async function call(apiKey, body, beta) {
  const headers = {
    'content-type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true'
  };
  if (beta) headers['anthropic-beta'] = beta;
  const res = await fetch(API_URL, { method: 'POST', headers, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

export async function extractFromFiles(files, items, { apiKey, model }, onStatus = () => {}) {
  if (!apiKey) throw new Error('설정에서 Claude API 키를 먼저 넣어 주세요.');
  onStatus('파일을 준비하는 중…');
  const blocks = [];
  for (const f of files) {
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) blocks.push(await pdfBlock(f));
    else if (f.type.startsWith('image/')) blocks.push(await imageBlock(f));
    else throw new Error(`지원하지 않는 파일입니다: ${f.name}`);
  }
  blocks.push({ type: 'text', text: prompt(items) });

  const base = {
    model: model || 'claude-opus-5-5',
    max_tokens: 16000,
    messages: [{ role: 'user', content: blocks }]
  };
  // 1순위: 구조화 출력 + 거절 시 서버 측 대체 모델. 거부되면 단계적으로 옵션을 줄여 다시 시도한다.
  const attempts = [
    { body: { ...base, output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } }, fallbacks: 'default' }, beta: 'server-side-fallback-2026-07-01' },
    { body: { ...base, output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } } } },
    { body: { ...base, messages: [{ role: 'user', content: [...blocks.slice(0, -1), { type: 'text', text: prompt(items) + '\n\n결과는 다음 JSON 스키마에 맞는 JSON 하나만 출력하세요:\n' + JSON.stringify(SCHEMA) }] }] } }
  ];

  onStatus('Claude가 결과지를 읽는 중… (1~2분 걸릴 수 있습니다)');
  let r;
  for (const a of attempts) {
    r = await call(apiKey, a.body, a.beta);
    if (r.ok || r.status !== 400) break;
  }
  if (!r.ok) {
    const msg = r.json?.error?.message || `HTTP ${r.status}`;
    if (r.status === 401) throw new Error('API 키가 올바르지 않습니다. 설정에서 확인해 주세요.');
    throw new Error(`추출 실패: ${msg}`);
  }
  if (r.json.stop_reason === 'refusal') throw new Error('Claude가 이 요청을 처리하지 않았습니다. 다른 파일로 다시 시도해 주세요.');
  const text = (r.json.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('추출 결과를 읽지 못했습니다.');
  const parsed = JSON.parse(m[0]);
  if (r.json.stop_reason === 'max_tokens') parsed.truncated = true;
  return parsed;
}
