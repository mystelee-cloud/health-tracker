// Anthropic(Claude) 연결부. 결과지 파일은 추출하는 순간에만 api.anthropic.com으로 전송된다.
// 빌드 도구 없이 쓰는 정적 웹앱이라 SDK 대신 fetch로 Messages API를 직접 부른다.
// 파일은 요청 본문에 base64로 직접 넣는다(파일 업로드 API는 쓰지 않는다).

const API_URL = 'https://api.anthropic.com/v1/messages';

function toBlock(part) {
  if (part.kind === 'pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: part.data } };
  return { type: 'image', source: { type: 'base64', media_type: part.mediaType, data: part.data } };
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

export default {
  id: 'anthropic',
  label: 'Claude (Anthropic)',
  host: 'api.anthropic.com',
  keyHint: 'sk-ant-...',
  keyPage: 'https://console.anthropic.com/settings/keys',
  policyPage: 'https://www.anthropic.com/legal/privacy',
  // 키 발급 안내. 확인한 사실만 쓴다(계획 문서 부록 A).
  guide: {
    billing: '사용하려면 결제 정보나 크레딧 등록이 필요할 수 있습니다. 콘솔의 결제(Billing) 화면을 확인하세요.'
  },
  models: [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (기본, 정확도 우선)' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (더 저렴)' }
  ],

  // 반환: { text, stopReason: 'end' | 'max_tokens' | 'refusal' }
  async extract({ apiKey, model, parts, prompt, schema }) {
    const blocks = parts.map(toBlock);
    const base = {
      model,
      max_tokens: 16000,
      messages: [{ role: 'user', content: [...blocks, { type: 'text', text: prompt }] }]
    };
    // 1순위: 구조화 출력 + 거절 시 서버 측 대체 모델. 거부되면(400) 단계적으로 옵션을 줄여 다시 시도한다.
    const attempts = [
      { body: { ...base, output_config: { effort: 'medium', format: { type: 'json_schema', schema } }, fallbacks: 'default' }, beta: 'server-side-fallback-2026-07-01' },
      { body: { ...base, output_config: { effort: 'medium', format: { type: 'json_schema', schema } } } },
      { body: { ...base, messages: [{ role: 'user', content: [...blocks, { type: 'text', text: prompt + '\n\n결과는 다음 JSON 스키마에 맞는 JSON 하나만 출력하세요:\n' + JSON.stringify(schema) }] }] } }
    ];
    let r;
    for (const a of attempts) {
      r = await call(apiKey, a.body, a.beta);
      if (r.ok || r.status !== 400) break;
    }
    if (!r.ok) throw new Error(this.explainError(r.status, r.json, model));
    const text = (r.json.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    const stop = r.json.stop_reason;
    return { text, stopReason: stop === 'refusal' ? 'refusal' : stop === 'max_tokens' ? 'max_tokens' : 'end' };
  },

  // 연결 확인: 모델 정보만 조회한다(결과지를 보내지 않고 비용도 들지 않는다)
  async check({ apiKey, model }) {
    const res = await fetch('https://api.anthropic.com/v1/models/' + encodeURIComponent(model), {
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
    });
    if (!res.ok) throw new Error(this.explainError(res.status, await res.json().catch(() => ({})), model));
  },

  explainError(status, body, model) {
    const err = body?.error || {};
    const msg = String(err.message || '');
    if (status === 401) return 'API 키가 올바르지 않습니다. 설정에서 확인해 주세요.';
    if (status === 404 || (err.type === 'not_found_error' && /model/i.test(msg))) {
      return `모델을 찾을 수 없습니다(${model}). 서비스에서 없어졌을 수 있으니 설정에서 모델을 바꿔 주세요.`;
    }
    if (/credit balance/i.test(msg)) return 'API 사용 잔액이 부족합니다. Anthropic 콘솔에서 결제 상태를 확인해 주세요.';
    if (status === 403) return 'API 키에 이 요청 권한이 없습니다. Anthropic 콘솔에서 키 권한을 확인해 주세요.';
    if (status === 429) return '사용 한도에 걸렸습니다. 잠시 뒤 다시 시도하거나 콘솔에서 한도를 확인해 주세요.';
    if (status === 529 || status >= 500) return 'Claude 서버가 바쁘거나 응답하지 않습니다. 잠시 뒤 다시 시도해 주세요.';
    return `추출 실패: ${msg || `HTTP ${status}`}`;
  }
};
