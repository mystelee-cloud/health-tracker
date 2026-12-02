// OpenAI 연결부(Responses API). 결과지 파일은 추출하는 순간에만 api.openai.com으로 전송된다.
// 파일은 요청 본문에 data URL로 직접 넣는다(Files API 업로드는 쓰지 않는다).
// 형식 근거: developers.openai.com/api/docs/guides/file-inputs, structured-outputs (2026-12-02 확인)

const API_URL = 'https://api.openai.com/v1/responses';

function toContent(part, i) {
  if (part.kind === 'pdf') return { type: 'input_file', filename: `result-${i + 1}.pdf`, file_data: `data:application/pdf;base64,${part.data}` };
  return { type: 'input_image', image_url: `data:${part.mediaType};base64,${part.data}` };
}

const provider = {
  id: 'openai',
  label: 'OpenAI',
  host: 'api.openai.com',
  keyHint: 'sk-...',
  keyPage: 'https://platform.openai.com/api-keys',
  policyPage: 'https://developers.openai.com/api/docs/guides/your-data',
  notice: 'OpenAI는 API로 보낸 데이터를 기본적으로 모델 학습에 쓰지 않는다고 밝히고 있습니다(남용 감시용 기록은 최대 30일 보관).',
  guide: {
    billing: '사용하려면 결제 등록과 크레딧 충전이 필요할 수 있습니다. 크레딧이 없으면 추출할 때 잔액 부족 오류가 납니다.'
  },
  models: [
    { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra (기본, 정확도 우선)' },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (더 저렴)' }
  ],

  // 시도할 요청 본문 목록. 앞의 것이 400으로 거부되면 다음 것을 보낸다.
  buildAttempts({ model, parts, prompt, schema }) {
    const files = parts.map(toContent);
    const input = text => [{ role: 'user', content: [...files, { type: 'input_text', text }] }];
    const base = { model, max_output_tokens: 32000, store: false };
    const format = { type: 'json_schema', name: 'checkup_extraction', schema, strict: true };
    return [
      { ...base, input: input(prompt), reasoning: { effort: 'medium' }, text: { format } },
      { ...base, input: input(prompt), text: { format } },
      { ...base, input: input(prompt + '\n\n결과는 다음 JSON 스키마에 맞는 JSON 하나만 출력하세요:\n' + JSON.stringify(schema)) }
    ];
  },

  // 응답 → { text, stopReason }
  parseResponse(json) {
    const parts = (json.output || []).filter(o => o.type === 'message').flatMap(o => o.content || []);
    const text = parts.filter(p => p.type === 'output_text').map(p => p.text).join('');
    const refused = parts.some(p => p.type === 'refusal') || json.incomplete_details?.reason === 'content_filter';
    if (refused && !text) return { text: '', stopReason: 'refusal' };
    if (json.status === 'incomplete' && json.incomplete_details?.reason === 'max_output_tokens') return { text, stopReason: 'max_tokens' };
    return { text, stopReason: 'end' };
  },

  async extract({ apiKey, model, parts, prompt, schema }) {
    let res, json;
    for (const body of this.buildAttempts({ model, parts, prompt, schema })) {
      res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body)
      });
      json = await res.json().catch(() => ({}));
      if (res.ok || res.status !== 400 || this.isModelError(res.status, json)) break;
    }
    if (!res.ok) throw new Error(this.explainError(res.status, json, model));
    return this.parseResponse(json);
  },

  async check({ apiKey, model }) {
    const res = await fetch('https://api.openai.com/v1/models/' + encodeURIComponent(model), { headers: { authorization: `Bearer ${apiKey}` } });
    if (!res.ok) throw new Error(this.explainError(res.status, await res.json().catch(() => ({})), model));
  },

  isModelError(status, body) {
    const err = body?.error || {};
    return status === 404 || err.code === 'model_not_found' || /model .*(does not exist|not found)|does not have access to model/i.test(String(err.message || ''));
  },

  explainError(status, body, model) {
    const err = body?.error || {};
    const msg = String(err.message || '');
    const code = String(err.code || '');
    const type = String(err.type || '');
    if (status === 401) return 'API 키가 올바르지 않습니다. 설정에서 확인해 주세요.';
    if (this.isModelError(status, body)) return `모델을 찾을 수 없습니다(${model}). 서비스에서 없어졌거나 이 키로 쓸 수 없는 모델일 수 있으니 설정에서 모델을 바꿔 주세요.`;
    if (/insufficient_quota|credit_balance_exhausted|billing/.test(code + ' ' + type)) return 'API 사용 잔액이 없거나 결제가 등록되지 않았습니다. OpenAI 콘솔의 결제(Billing) 화면을 확인해 주세요.';
    if (status === 403) return 'API 키에 이 요청 권한이 없습니다. OpenAI 콘솔에서 키 권한을 확인해 주세요.';
    if (status === 429) return '사용 한도에 걸렸습니다. 잠시 뒤 다시 시도하거나 콘솔에서 한도를 확인해 주세요.';
    if (status >= 500) return 'OpenAI 서버가 바쁘거나 응답하지 않습니다. 잠시 뒤 다시 시도해 주세요.';
    return `추출 실패: ${msg || `HTTP ${status}`}`;
  }
};

export default provider;
