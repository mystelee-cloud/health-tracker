// Google Gemini 연결부(generateContent). 결과지 파일은 추출하는 순간에만 generativelanguage.googleapis.com으로 전송된다.
// 파일은 요청 본문에 inlineData로 직접 넣는다(Files API 업로드는 파일을 48시간 보관하므로 쓰지 않는다).
// 형식 근거: ai.google.dev(→ aistudio.google.com/docs) document-processing, structured-output, api-reference (2026-12-02 확인)

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const REFUSAL_REASONS = ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY', 'LANGUAGE', 'OTHER'];

const provider = {
  id: 'gemini',
  label: 'Google Gemini',
  host: 'generativelanguage.googleapis.com',
  keyHint: 'AIza...',
  keyPage: 'https://aistudio.google.com/apikey',
  policyPage: 'https://ai.google.dev/gemini-api/terms',
  notice: '주의: 결제를 등록하지 않은 무료 등급에서는 보낸 결과지가 Google 제품 개선에 쓰이고 사람이 검토할 수 있습니다. 결제를 등록한 유료 등급에서는 개선에 쓰지 않는다고 밝히고 있습니다.',
  // 무료 등급에서는 보낸 내용이 제품 개선에 쓰일 수 있다 → 처음 추출할 때 경고 창을 띄운다
  trainingRisk: '결제를 등록하지 않은 무료 등급 키라면, 보내는 결과지가 Google 제품 개선에 쓰이고 사람이 직접 볼 수 있습니다. 건강검진 결과는 민감한 정보입니다. 결제를 등록한 유료 등급 키를 쓰거나 다른 AI 서비스를 고르는 것을 권합니다.',
  guide: {
    billing: '결제 없이 무료 등급으로 쓸 수 있지만, 무료 등급은 보낸 결과지가 Google 제품 개선에 쓰입니다. Gemini 4 Carbon은 무료 등급이 없어 결제 등록이 필요합니다.'
  },
  models: [
    { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (기본, 정확도 우선, 유료 등급만)' },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (더 저렴, 무료 등급 가능)' }
  ],

  url(model) { return API_BASE + encodeURIComponent(model) + ':generateContent'; },

  // 시도할 요청 본문 목록. 앞의 것이 400으로 거부되면 다음 것을 보낸다.
  buildAttempts({ parts, prompt, schema }) {
    const files = parts.map(p => ({ inlineData: { mimeType: p.mediaType, data: p.data } }));
    const contents = text => [{ role: 'user', parts: [...files, { text }] }];
    const gen = { maxOutputTokens: 32000 };
    return [
      { contents: contents(prompt), generationConfig: { ...gen, responseMimeType: 'application/json', responseJsonSchema: schema } },
      { contents: contents(prompt), generationConfig: { ...gen, responseMimeType: 'application/json' } },
      { contents: contents(prompt + '\n\n결과는 다음 JSON 스키마에 맞는 JSON 하나만 출력하세요:\n' + JSON.stringify(schema)), generationConfig: gen }
    ];
  },

  // 응답 → { text, stopReason }
  parseResponse(json) {
    if (json.promptFeedback?.blockReason) return { text: '', stopReason: 'refusal' };
    const cand = (json.candidates || [])[0];
    if (!cand) return { text: '', stopReason: 'refusal' };
    const text = (cand.content?.parts || []).filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('');
    if (cand.finishReason === 'MAX_TOKENS') return { text, stopReason: 'max_tokens' };
    if (REFUSAL_REASONS.includes(cand.finishReason) && !text) return { text: '', stopReason: 'refusal' };
    return { text, stopReason: 'end' };
  },

  async extract({ apiKey, model, parts, prompt, schema }) {
    let res, json;
    for (const body of this.buildAttempts({ parts, prompt, schema })) {
      res = await fetch(this.url(model), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body)
      });
      json = await res.json().catch(() => ({}));
      // 키 오류도 400으로 올 수 있으므로 그때는 다시 시도하지 않는다
      if (res.ok || res.status !== 400 || this.isKeyError(res.status, json)) break;
    }
    if (!res.ok) throw new Error(this.explainError(res.status, json, model));
    return this.parseResponse(json);
  },

  async check({ apiKey, model }) {
    const res = await fetch(API_BASE + encodeURIComponent(model), { headers: { 'x-goog-api-key': apiKey } });
    if (!res.ok) throw new Error(this.explainError(res.status, await res.json().catch(() => ({})), model));
  },

  isKeyError(status, body) {
    const err = body?.error || {};
    const reasons = (err.details || []).map(d => d.reason).filter(Boolean).join(' ');
    return status === 401 || /API_KEY_INVALID|API_KEY/.test(reasons) || /api key/i.test(String(err.message || ''));
  },

  explainError(status, body, model) {
    const err = body?.error || {};
    const msg = String(err.message || '');
    const st = String(err.status || '');
    if (this.isKeyError(status, body)) return 'API 키가 올바르지 않습니다. 설정에서 확인해 주세요.';
    if (status === 404 || st === 'NOT_FOUND') return `모델을 찾을 수 없습니다(${model}). 서비스에서 없어졌을 수 있으니 설정에서 모델을 바꿔 주세요.`;
    if (status === 403 || st === 'PERMISSION_DENIED') return 'API 키에 이 요청 권한이 없습니다. Google AI Studio에서 키와 프로젝트 설정을 확인해 주세요.';
    if (status === 429 || st === 'RESOURCE_EXHAUSTED') return '사용 한도에 걸렸습니다. 무료 등급이면 한도가 작습니다. 잠시 뒤 다시 시도하거나 AI Studio에서 한도·결제를 확인해 주세요.';
    if (status >= 500) return 'Gemini 서버가 바쁘거나 응답하지 않습니다. 잠시 뒤 다시 시도해 주세요.';
    return `추출 실패: ${msg || `HTTP ${status}`}`;
  }
};

export default provider;
