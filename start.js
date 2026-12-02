// 처음 시작 안내: "확인하고 시작하기" 문구와 시작 체크리스트에 쓰는 내용·판단. DOM을 직접 건드리지 않는다.

// 문구를 고치면 버전을 올린다. 올리면 모든 사용자에게 다시 확인을 받는다.
export const CONSENT_VERSION = 1;

export const CONSENT_POINTS = [
  '이 앱은 의료기기가 아닙니다. 색과 H/L 표시는 이전 수치·참고범위와 비교한 결과일 뿐 의학적 진단이나 조언이 아닙니다. 해석은 의료진과 상담하세요.',
  'AI 자동 추출은 값을 잘못 읽거나 빠뜨릴 수 있습니다. 저장하기 전에 원본 결과지와 대조해 확인하는 것은 사용자 본인의 몫입니다.',
  '모든 데이터는 이 기기 브라우저에만 저장됩니다. 브라우저 데이터를 지우거나 앱을 삭제하면 복구할 수 없습니다. 내보내기 파일이 유일한 백업입니다.'
];

export function consentValid(c) {
  return !!c && c.version === CONSENT_VERSION && typeof c.at === 'string';
}

// 실행 환경: 홈 화면 앱으로 열었는지, 아이폰·아이패드 사파리 탭인지
export function detectEnv(nav, matchMedia) {
  const ua = nav?.userAgent || '';
  const standalone = !!(matchMedia && matchMedia('(display-mode: standalone)').matches) || nav?.standalone === true;
  // iPadOS 사파리는 맥처럼 보이므로 터치 지점 수로 구분한다
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints || 0) > 1);
  const android = /Android/.test(ua);
  return { standalone, ios, android, iosSafariTab: ios && !standalone };
}

// 기기별 홈 화면 추가 방법
export function installSteps(env) {
  if (env.ios) return '사파리 아래쪽의 공유 버튼(네모에 위쪽 화살표)을 누른 뒤 "홈 화면에 추가"를 누르세요. 그다음 홈 화면에 생긴 아이콘으로 앱을 여세요.';
  if (env.android) return '크롬 오른쪽 위 메뉴(점 3개)에서 "홈 화면에 추가" 또는 "앱 설치"를 누르세요.';
  return 'PC 크롬·엣지에서는 주소창 오른쪽의 설치 아이콘을 누르거나, 메뉴에서 "앱 설치"를 누르세요. 브라우저 탭에서 그대로 써도 됩니다.';
}

// 시작 체크리스트 각 단계가 끝났는지
export function checklistState({ env, sex, hasKey, recordCount }) {
  return [
    { id: 'install', title: '홈 화면에 추가', done: env.standalone },
    { id: 'sex', title: '성별 고르기', done: !!sex },
    { id: 'key', title: 'AI 서비스 고르고 키 넣기', done: hasKey, optional: true },
    { id: 'first', title: '첫 결과 넣기', done: recordCount > 0 }
  ];
}

// API 키 지문: 키가 바뀌었는지만 알면 되므로 키 자체는 저장하지 않고 짧은 해시만 둔다(FNV-1a)
export function keyFingerprint(key) {
  let h = 0x811c9dc5;
  for (const ch of String(key || '')) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

// "예시로 둘러보기"에 쓰는 가짜 기록. 실제 사람의 데이터가 아니다. id는 sample-로 시작해 내보내기에서 빠진다.
export const SAMPLE_RECORDS = [
  { id: 'sample-2025', date: '2025-04-10', type: '정기검진', place: '예시 검진센터', note: '예시 데이터', findings: [
      { exam: '복부초음파', text: '경도 지방간', abnormal: true }],
    values: { weight: 74.0, bmi: 24.6, waist: 88, sbp: 128, dbp: 82, fbs: 104, hba1c: 5.8, tc: 214, hdl: 46, ldl: 138, tg: 162, ast: 31, alt: 42, ggt: 58, hb: 14.6, cr: 0.95, egfr: 88, uric: 7.4, u_protein: '음성' } },
  { id: 'sample-2026', date: '2026-04-12', type: '정기검진', place: '예시 검진센터', note: '예시 데이터', findings: [
      { exam: '복부초음파', text: '특이소견 없음', abnormal: false }],
    values: { weight: 71.5, bmi: 23.8, waist: 85, sbp: 121, dbp: 78, fbs: 97, hba1c: 5.6, tc: 196, hdl: 51, ldl: 121, tg: 128, ast: 26, alt: 30, ggt: 41, hb: 14.8, cr: 0.97, egfr: 86, uric: 6.8, u_protein: '음성' } }
];
