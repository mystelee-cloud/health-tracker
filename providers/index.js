// AI 서비스 연결부 목록. 새 서비스는 같은 모양(id, label, host, keyHint, keyPage, models, extract, explainError)의 파일을 만들고 여기에 넣는다.
// 브라우저에서 직접 호출할 수 있는 서비스만 넣는다(중계 서버는 쓰지 않는다).
import anthropic from './anthropic.js';
import openai from './openai.js';
import gemini from './gemini.js';

export const PROVIDERS = [anthropic, openai, gemini];
export const DEFAULT_PROVIDER = 'anthropic';

export function getProvider(id) {
  return PROVIDERS.find(p => p.id === id) || PROVIDERS.find(p => p.id === DEFAULT_PROVIDER);
}
