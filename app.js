import { CATEGORIES } from './items.js';
import { buildItems, annotate, sortRecords, searchItems, searchFindings, findingTags, outOfRange, toNumber, parseRef, pickRange, withRef } from './logic.js';
import { store, isSample } from './store.js';
import { extractFromFiles } from './extract.js';
import { PROVIDERS, getProvider } from './providers/index.js';
import { CONSENT_VERSION, CONSENT_POINTS, consentValid, detectEnv, installSteps, checklistState, keyFingerprint, SAMPLE_RECORDS } from './start.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPES = ['정기검진', '중간 혈액검사', '인바디', '기타'];
const TYPE_HINT = { '정기검진': '검진센터의 종합·일반 건강검진', '중간 혈액검사': '병원·의원에서 따로 받은 혈액·소변 검사', '인바디': '체성분 측정 결과', '기타': '그 밖의 검사' };
const QUICK = ['간', '통풍', '콜레스테롤', '당뇨', '신장', '혈압', '비만', '심장', '갑상선', '암'];

const state = { view: 'table', category: '전체', filter: 'all', oorOpen: !window.matchMedia('(max-width: 640px)').matches, query: '', editing: null };

const sex = () => store.profile().sex;
function items() { return buildItems(store.customItems(), store.overrides(), sex()); }
const ann = (list, recs) => annotate(list, recs, { sex: sex() });

function rangeText(it) {
  if (it.needsSex) return '성별을 고르면 판정';
  if (it.refText) return it.refText;
  if (it.better === 'qual') return it.normal ? `정상: ${it.normal}` : '';
  if (it.min !== undefined && it.max !== undefined) return `${it.min}~${it.max}`;
  if (it.max !== undefined) return `${it.max} 이하`;
  if (it.min !== undefined) return `${it.min} 이상`;
  return '';
}
const DIR = { lower: '낮은 쪽이 참고 방향', higher: '높은 쪽이 참고 방향', range: '참고범위 안쪽이 참고 방향', qual: '음성·정상 쪽이 참고 방향', none: '비교 안 함' };
const CHANGE_LABEL = { better: '참고 방향', worse: '반대 방향', same: '변동 작음' };
const PRIVATE_LINE = '상업적인 서비스가 아닌 개인 프로젝트이며, 어떤 데이터도 열람·수집하지 않습니다.';

const FLAG_LABEL = { high: '높음', low: '낮음', abnormal: '이상' };
const flagPill = f => f ? `<span class="fm fm-${f}">${FLAG_LABEL[f] || '이상'}</span>` : '';

function cellHTML(it, cell, recId) {
  const edit = recId ? ` data-edit="${esc(recId)}" data-field="${esc(it.id)}"` : '';
  if (!cell) return `<td class="empty"${edit} title="눌러서 이 기록에 값 넣기">·</td>`;
  const cls = ['v', cell.change || 'first', cell.flag ? 'flag' : ''].join(' ');
  let arrow = '';
  const n = toNumber(cell.value), p = toNumber(cell.prev);
  if (cell.change && cell.change !== 'same' && n !== null && p !== null) arrow = n > p ? '▲' : '▼';
  else if (cell.change && cell.change !== 'same') arrow = cell.change === 'better' ? '↑' : '↓';
  const title = (cell.prev !== null && cell.prev !== undefined ? `직전 ${cell.prev}` : '첫 측정') + (cell.ref ? ` · 결과지 참고치 ${cell.ref}` : '') + (cell.flag ? ` · 참고범위 밖(${FLAG_LABEL[cell.flag] || '이상'})` : '');
  return `<td class="${cls}"${edit} title="${esc(title + ' · 눌러서 고치기')}"><span class="cv"><span class="num">${esc(cell.value)}</span>${arrow ? `<span class="ar">${arrow}</span>` : ''}</span>${cell.flag ? flagPill(cell.flag) : ''}</td>`;
}

function latestOf(cs) {
  for (let i = cs.length - 1; i >= 0; i--) if (cs[i]) return { cell: cs[i], idx: i };
  return null;
}

function passFilter(latest, nofilter) {
  if (nofilter) return true;
  if (state.filter === 'flag') return !!(latest && latest.cell.flag);
  if (state.filter === 'worse') return !!(latest && latest.cell.change === 'worse');
  return true;
}

function tableHTML(list, records, { group = false, nofilter = false } = {}) {
  if (!records.length) return emptyHTML();
  const { sorted, cells } = ann(list, records);
  const years = [];
  sorted.forEach(r => {
    const y = r.date.slice(0, 4);
    const last = years[years.length - 1];
    if (last && last.y === y) last.n++; else years.push({ y, n: 1 });
  });
  const cols = sorted.length;
  let lastCat = null;
  const rows = [];
  for (const it of list) {
    const cs = cells[it.id];
    if (!cs.some(Boolean)) continue;
    const latest = latestOf(cs);
    if (!passFilter(latest, nofilter)) continue;
    if (group && it.category !== lastCat) {
      lastCat = it.category;
      rows.push(`<tr class="cat"><th class="item cat-h" scope="rowgroup">${esc(it.category)}</th><td colspan="${cols}"></td></tr>`);
    }
    const lf = latest && latest.cell.flag;
    const meta = [it.unit, rangeText(it)].filter(Boolean).join(' · ');
    rows.push(`<tr class="${lf ? 'row-flag' : ''}"><th class="item" scope="row" data-item="${esc(it.id)}"><span class="nm">${esc(it.name)}</span>${meta ? `<span class="meta">${esc(meta)}</span>` : ''}</th>${cs.map((c, i) => cellHTML(it, c, sorted[i].id)).join('')}</tr>`);
  }
  if (!rows.length) return '<p class="muted pad">조건에 맞는 항목이 없습니다.</p>';
  return `<div class="tablewrap"><table class="grid">
    <thead>
      <tr><th class="corner" rowspan="2">항목</th>${years.map(y => `<th class="year" colspan="${y.n}">${esc(y.y)}</th>`).join('')}</tr>
      <tr>${sorted.map(r => `<th class="rec" data-rec="${esc(r.id)}" title="눌러서 수정"><span>${esc(r.date.slice(5).replace('-', '.'))}</span><small>${esc(r.type)}</small></th>`).join('')}</tr>
    </thead>
    <tbody>${rows.join('')}</tbody></table></div>`;
}

function emptyHTML() {
  return `<p class="muted pad">아직 저장된 결과가 없습니다.</p>${checklistHTML()}`;
}

// ---------- 처음 시작 ----------
const env = () => detectEnv(navigator, q => window.matchMedia(q));
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });

function consentHTML() {
  return `<section><div class="card consent">
    <h2>시작하기 전에 확인해 주세요</h2>
    <ol>${CONSENT_POINTS.map(t => `<li>${esc(t)}</li>`).join('')}</ol>
    <p class="muted">${esc(PRIVATE_LINE)}</p>
    <div class="actions"><button class="btn primary" id="consentOk">확인하고 시작하기</button> <button class="btn ghost" data-privacy>데이터는 어디로 가나요</button></div>
  </div></section>`;
}

function checklistHTML() {
  const e = env();
  const s = store.settings();
  const p = getProvider(s.provider);
  const steps = checklistState({ env: e, sex: sex(), hasKey: !!s.keys[p.id], recordCount: store.records().filter(r => !isSample(r)).length });
  const body = {
    install: `<p>${esc(installSteps(e))}</p>${installPrompt && !e.standalone ? '<button class="btn small" id="installApp">지금 설치</button>' : ''}
      ${e.ios ? '<p class="muted">아이폰·아이패드는 사파리와 홈 화면 앱이 저장 공간을 따로 씁니다. 홈 화면 앱 안에서 시작해야 데이터가 이어집니다.</p>' : ''}`,
    sex: `<label class="block">성별 <select id="startSex">${[['', '고르지 않음'], ['male', '남성'], ['female', '여성']].map(([v, l]) => `<option value="${v}" ${v === sex() ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <p class="muted">헤모글로빈, 허리둘레처럼 성별마다 기준이 다른 항목을 판정하는 데만 씁니다.</p>`,
    key: `<p>결과지 PDF·사진에서 수치를 자동으로 뽑으려면 AI 서비스 API 키가 필요합니다. 키 없이 직접 입력만으로도 쓸 수 있습니다.</p>
      <div class="actions"><button class="btn small" data-guide="${esc(p.id)}">키 발급 방법</button> <button class="btn small ghost" data-go="settings">설정에서 키 넣기</button></div>`,
    first: `<p>결과지를 올려 자동 추출하거나 직접 입력하세요. 다른 기기에서 내보낸 파일이 있으면 설정 → 가져오기로 넣습니다.</p>
      <div class="actions"><button class="btn small" data-go="input">새 결과 입력</button> ${store.records().some(isSample) ? '' : '<button class="btn small ghost" id="sampleLoad">예시로 둘러보기</button>'}</div>`
  };
  return `<div class="card start"><h3>처음 쓰는 방법</h3><ol class="steps">${steps.map(st => `<li class="${st.done ? 'done' : ''}">
      <div class="st-h"><span class="st-mark">${st.done ? '✓' : ''}</span><b>${esc(st.title)}</b>${st.optional ? ' <span class="muted">(선택)</span>' : ''}</div>
      <div class="st-b">${body[st.id]}</div></li>`).join('')}</ol>
    <div class="actions"><button class="btn small ghost" data-privacy>데이터는 어디로 가나요</button></div>
    <p class="muted">의견은 설정 탭 아래쪽 "의견 보내기"로 보내 주세요.</p></div>`;
}

function viewStart() { return `<section>${checklistHTML()}</section>`; }

// ---------- 의견 보내기·데이터 처리 안내 ----------
const FEEDBACK_EMAIL = 'mystelee@gmail.com';

function feedbackHTML() {
  const subject = `[건강검진 기록 의견] 앱 버전 ${APP_VERSION}`;
  const body = '어느 화면에서:\n무엇을 하다가:\n무엇이 안 됐는지:\n\n(수치나 결과지 사진은 넣지 마세요)';
  const href = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return `<div class="card"><h3>의견 보내기</h3>
    <p>오류나 불편한 점은 메일로 알려 주세요: <a href="${esc(href)}">${esc(FEEDBACK_EMAIL)}</a></p>
    <p class="muted">수치나 결과지 사진은 보내지 마세요. 보내 주신 메일 주소와 내용은 오류 확인과 회신에만 쓰고, 처리가 끝나면 삭제합니다.</p></div>`;
}

function privacyHTML() {
  const link = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>`;
  return `<h2>데이터는 어디로 가나요</h2>
    <ul class="plist">
      <li><b>검진 기록</b>은 이 기기 브라우저에만 저장됩니다. 서버로 보내는 기능이 없고, 만든 사람과 회사는 볼 수 없습니다.</li>
      <li><b>결과지 파일</b>은 "자동 추출"을 누른 그 순간에만, 설정에서 고른 AI 서비스로 사용자 본인의 키를 써서 전송됩니다. 파일을 그 서비스에 따로 올려 두는 방식은 쓰지 않습니다.
        <ul>${PROVIDERS.map(p => `<li>${esc(p.label)} (${esc(p.host)}): ${p.notice ? esc(p.notice) + ' ' : ''}${link(p.policyPage, '데이터 처리 정책')}</li>`).join('')}</ul></li>
      <li>보낸 결과지가 서비스 개선에 쓰일 수 있는 경우(지금은 Gemini 무료 등급)에는 처음 추출할 때 한 번 더 확인을 받습니다.</li>
      <li><b>API 키</b>는 이 기기 브라우저에만 저장되고, 내보내기 파일에는 들어가지 않습니다.</li>
      <li><b>성별 설정</b>은 판정 기준을 고르는 데만 씁니다. 사용자가 직접 내보내기를 할 때만 그 파일에 들어가고, AI 서비스로는 보내지 않습니다.</li>
      <li><b>사용 통계, 분석 도구, 광고 추적</b>이 없습니다.</li>
      <li><b>앱 화면 파일</b>은 GitHub Pages에서 받습니다. GitHub는 보안을 위해 접속 IP를 기록하지만, 만든 사람은 그 기록을 볼 수 없습니다.</li>
      <li><b>백업</b>은 내보내기 파일뿐입니다. 앱을 지우거나 브라우저 데이터를 지우면 기록도 사라집니다.</li>
      <li><b>내보낸 파일</b>은 암호화되지 않은 건강 정보이니 저장할 때 주의하시기 바랍니다.</li>
      <li>색과 H/L 표시는 이전 수치·참고범위와 비교한 결과일 뿐 의학적 판단이 아닙니다.</li>
      <li>${esc(PRIVATE_LINE)}</li>
    </ul>
    <div class="actions"><button class="btn ghost" data-close>닫기</button></div>`;
}

// 가져오기 전에 무엇이 들어오는지 보여 주고 확인을 받는다
function confirmImport(data) {
  const v = store.previewImport(data);
  const sexText = { male: '남성', female: '여성' }[v.sex];
  return new Promise(resolve => {
    modal(`<h2>이 파일을 가져올까요?</h2>
      <ul class="plist">
        <li>기록 <b>${v.count}</b>개${v.count ? ` (${esc(v.from)} ~ ${esc(v.to)})` : ''}</li>
        <li>이 기기에 이미 있어 파일 내용으로 바뀌는 기록 <b>${v.overwrite}</b>개</li>
        ${v.customItems ? `<li>사용자가 추가한 항목 ${v.customItems}개</li>` : ''}
        ${v.invalid ? `<li class="warn">형식이 맞지 않아 빼는 기록 ${v.invalid}개</li>` : ''}
        ${sexText && !sex() ? `<li>성별 기준: ${sexText}(이 기기에 아직 고르지 않아 파일 값을 씁니다)</li>` : ''}
      </ul>
      <p class="muted">다른 사람이 보낸 파일이면 내 기록과 섞입니다. 내 파일이 맞는지 확인해 주세요.</p>
      <div class="actions"><button class="btn primary" data-imp="ok">가져오기</button><button class="btn ghost" data-imp="no">취소</button></div>`, () => resolve(false));
    document.querySelectorAll('[data-imp]').forEach(b => b.onclick = () => { closeModal(true); resolve(b.dataset.imp === 'ok'); });
  });
}

function guideHTML(p) {
  return `<h2>${esc(p.label)} API 키 발급 방법</h2>
    <ol>
      <li>아래 주소를 열고 가입하거나 로그인합니다.<br><a href="${esc(p.keyPage)}" target="_blank" rel="noopener noreferrer">${esc(p.keyPage)}</a></li>
      <li>새 API 키를 만듭니다.</li>
      <li>만들어진 키(<code>${esc(p.keyHint)}</code>)를 바로 복사합니다. 키를 다시 보여 주지 않는 서비스가 많습니다.</li>
      <li>이 앱의 설정 → API 키 칸에 붙여넣고 "연결 확인"을 누른 뒤 저장합니다.</li>
    </ol>
    <h3>결제</h3><p>${esc(p.guide?.billing || '')}</p>
    ${p.trainingRisk ? `<p class="warn">${esc(p.trainingRisk)}</p>` : ''}
    <h3>비용</h3><p>한 번 추출하는 비용은 모델과 결과지 장수에 따라 다릅니다. 서비스 콘솔에서 월 사용 한도를 걸어 두세요.</p>
    <h3>키 보관</h3><ul>
      <li>키는 이 기기 브라우저에만 저장되고 내보내기 파일에는 들어가지 않습니다.</li>
      <li>여러 사람이 함께 쓰는 PC에서는 키를 넣지 마세요.</li>
      <li>다 쓴 키는 설정에서 지우고 저장하면 됩니다.</li>
      <li>키가 새어 나갔다고 생각되면 서비스 콘솔에서 그 키를 없애고 새로 만드세요.</li></ul>
    <p class="muted">서비스 화면의 메뉴 이름은 바뀔 수 있습니다. 이 안내는 2026-12-02에 확인했습니다.</p>
    <div class="actions"><button class="btn ghost" data-close>닫기</button></div>`;
}

// 학습 사용 가능성이 있는 서비스로 처음 추출할 때 경고. 확인하면 그 키의 지문을 저장해 다시 묻지 않는다.
function confirmTrainingRisk(p, key) {
  const fp = keyFingerprint(key);
  if (!p.trainingRisk || store.settings().acks[p.id] === fp) return Promise.resolve(true);
  return new Promise(resolve => {
    modal(`<h2>보내기 전에 확인해 주세요</h2><p class="warn">${esc(p.trainingRisk)}</p>
      <div class="actions"><button class="btn primary" data-ans="paid">유료 등급 키입니다</button>
      <button class="btn" data-ans="accept">알고 계속합니다</button>
      <button class="btn ghost" data-ans="cancel">취소</button></div>`, () => resolve(false));
    document.querySelectorAll('[data-ans]').forEach(b => b.onclick = () => {
      const ok = b.dataset.ans !== 'cancel';
      if (ok) { const cur = store.settings(); store.saveSettings({ ...cur, acks: { ...cur.acks, [p.id]: fp } }); }
      closeModal(true); resolve(ok);
    });
  });
}

const LEGEND = `<div class="legend">
  <span><i class="sw better"></i>참고 방향으로 변동</span><span><i class="sw worse"></i>반대 방향으로 변동</span><span><i class="sw same"></i>변동 2% 미만</span>
  <span><b class="fm fm-high">높음</b> <b class="fm fm-low">낮음</b> 참고범위 밖</span><span class="muted">이전 수치 대비 변동이며 의학적 판단이 아닙니다</span></div>
  <p class="muted hint">값을 고치려면 표의 숫자나 위쪽 날짜를 누르세요.</p>`;

function summaryHTML(all, recs) {
  if (!recs.length) return '';
  const { sorted, cells } = ann(all, recs);
  const flagged = [];
  let worse = 0, better = 0;
  for (const it of all) {
    const l = latestOf(cells[it.id]);
    if (!l) continue;
    if (l.cell.change === 'worse') worse++;
    if (l.cell.change === 'better') better++;
    if (l.cell.flag) flagged.push({ it, cell: l.cell, rec: sorted[l.idx] });
  }
  const last = sorted[sorted.length - 1];
  const list = flagged.map(({ it, cell, rec }) => `<li><button class="oor" data-item="${esc(it.id)}">
      <span class="oor-n">${esc(it.name)}<small>${esc(it.category)}${rec.id !== last.id ? ' · ' + esc(rec.date) : ''}</small></span>
      <span class="oor-v"><b>${esc(cell.value)}</b> <small>${esc(it.unit)}</small></span>
      <span class="oor-r">${esc(cell.ref || rangeText(it))}</span>
      ${flagPill(cell.flag)}</button></li>`).join('');
  const seg = (k, label, n) => `<button class="seg ${state.filter === k ? 'on' : ''}" data-filter="${k}" aria-pressed="${state.filter === k}">${label}${n !== undefined ? ` <b>${n}</b>` : ''}</button>`;
  return `<div class="summary">
    <div class="sum-head">
      <div><div class="eyebrow">최근 검사</div><div class="sum-date">${esc(last.date.replace(/-/g, '.'))} <span class="muted">${esc(last.type)}</span></div></div>
      <div class="segs" role="group" aria-label="표 보기">${seg('all', '전체')}${seg('flag', '범위 밖', flagged.length)}${seg('worse', '반대 방향 변동', worse)}</div>
    </div>
    ${flagged.length ? `<details class="oor-box" ${state.oorOpen ? 'open' : ''}><summary>참고범위를 벗어난 항목 <b>${flagged.length}</b>개 <span class="muted">· 이전 수치 대비 참고 방향 ${better} · 반대 방향 ${worse}</span></summary><ul class="oor-list">${list}</ul></details>` : '<p class="ok">최근 값 중 참고범위를 벗어난 항목이 없습니다.</p>'}
  </div>`;
}

function viewTable() {
  const all = items();
  const recs = store.records();
  const list = state.category === '전체' ? all : all.filter(i => i.category === state.category);
  const cats = ['전체', ...CATEGORIES, ...new Set(all.filter(i => !CATEGORIES.includes(i.category)).map(i => i.category))];
  const sampleBar = recs.some(isSample) ? '<div class="banner">예시 데이터를 보고 있습니다. 실제 사람의 기록이 아닙니다. <button class="btn small" id="sampleClear">예시 지우기</button></div>' : '';
  return `<section>
    ${sampleBar}
    ${summaryHTML(all, recs)}
    <div class="chips scroll">${cats.map(c => `<button class="chip ${c === state.category ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    ${recs.length ? LEGEND : ''}
    ${tableHTML(list, recs, { group: state.category === '전체' })}
  </section>`;
}

function findingsListHTML(pairs) {
  if (!pairs.length) return '';
  return `<ul class="findings">${pairs.map(({ record, finding }) => `
    <li class="${finding.abnormal ? 'abn' : ''}"><div class="fh"><b>${esc(finding.exam)}</b><span class="muted">${esc(record.date)} · ${esc(record.type)}</span></div>
    <div>${esc(finding.text)}</div>
    <div class="tags">${findingTags(finding).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div></li>`).join('')}</ul>`;
}

function viewSearch() {
  const q = state.query;
  let body = '<p class="muted">장기나 질환 이름, 검사 이름으로 찾을 수 있습니다. 여러 단어를 쓰면 모두 해당하는 것만 나옵니다.</p>';
  if (q.trim()) {
    const recs = store.records();
    const its = searchItems(items(), q);
    const fs = searchFindings(recs, q);
    body = `<h3>검사 수치 <span class="count">${its.length}</span></h3>
      ${its.length ? LEGEND + tableHTML(its, recs, { nofilter: true }) : '<p class="muted">맞는 검사 항목이 없습니다.</p>'}
      <h3>소견 <span class="count">${fs.length}</span></h3>
      ${fs.length ? findingsListHTML(fs) : '<p class="muted">맞는 소견이 없습니다.</p>'}`;
  }
  return `<section>
    <div class="searchbar"><input id="q" type="search" placeholder="예: 간, 통풍, 콜레스테롤, GGT" value="${esc(q)}" autocomplete="off"></div>
    <div class="chips">${QUICK.map(w => `<button class="chip ${w === q ? 'on' : ''}" data-q="${esc(w)}">${esc(w)}</button>`).join('')}</div>
    <div id="results">${body}</div>
  </section>`;
}

function viewFindings() {
  const recs = sortRecords(store.records()).reverse();
  if (!recs.length) return emptyHTML();
  return `<section>${recs.map(r => `
    <h3>${esc(r.date)} <span class="muted">${esc(r.type)}${r.place ? ' · ' + esc(r.place) : ''}</span></h3>
    ${r.note ? `<p class="note">${esc(r.note)}</p>` : ''}
    ${(r.findings || []).length ? findingsListHTML(r.findings.map(f => ({ record: r, finding: f }))) : '<p class="muted">소견 없음</p>'}`).join('')}
  </section>`;
}

// ---------- 입력 ----------
function blankRecord() {
  return { id: '', date: new Date().toISOString().slice(0, 10), type: '', place: '', note: '', values: {}, refs: {}, findings: [], extras: [] };
}

function viewInput() {
  const r = state.editing || (state.editing = blankRecord());
  const all = items();
  const filled = new Set(Object.keys(r.values).filter(k => r.values[k] !== ''));
  const groups = [...new Set(all.map(i => i.category))].map(cat => {
    const its = all.filter(i => i.category === cat);
    const n = its.filter(i => filled.has(i.id)).length;
    return `<details ${n || (r.type === '인바디' && cat === '인바디') ? 'open' : ''}><summary>${esc(cat)} <span class="count">${n}/${its.length}</span></summary>
      <div class="fields">${its.map(i => { const ji = withRef(i, r.refs?.[i.id], sex()); return `<label class="field ${outOfRange(ji, r.values[i.id]) ? 'flag' : ''}"><span>${esc(i.name)}<small>${esc(i.unit)} ${esc(ji.fromReport ? '결과지 ' + ji.refText : rangeText(i))}</small></span>
        <input data-val="${esc(i.id)}" value="${esc(r.values[i.id] ?? '')}" ${i.better === 'qual' ? 'placeholder="음성/양성 등"' : 'inputmode="decimal"'}></label>`; }).join('')}</div></details>`;
  }).join('');
  const extras = (r.extras || []).map((x, idx) => `<div class="extra" data-extra="${idx}">
      <b>${esc(x.name)}</b> <span>${esc(x.value)} ${esc(x.unit)}</span> <span class="muted">참고치 ${esc(x.ref || '-')}</span>
      <select data-xdir="${idx}">${Object.entries(DIR).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
      <button class="btn small" data-xadd="${idx}">새 항목으로 추가</button> <button class="btn small ghost" data-xdel="${idx}">버리기</button></div>`).join('');
  return `<section>
    <h2>${r.id ? '결과 수정' : '새 결과 입력'}</h2>
    <div class="card">
      <h3>1. 검사 종류</h3>
      <div class="types">${TYPES.map(t => `<button class="type-btn ${t === r.type ? 'on' : ''}" data-type="${esc(t)}" aria-pressed="${t === r.type}"><b>${esc(t)}</b><small>${esc(TYPE_HINT[t] || '')}</small></button>`).join('')}</div>
      ${r.type ? '' : '<p class="muted">먼저 검사 종류를 골라 주세요. 결과표의 열 이름에 이 종류가 표시됩니다.</p>'}
    </div>
    <div class="card">
      <h3>2. 결과지에서 자동 추출 <span class="muted">(선택)</span></h3>
      <p class="muted">PDF나 사진을 여러 장 고를 수 있습니다. 추출하는 동안에만 파일이 ${esc(getProvider(store.settings().provider).label)} 서버(${esc(getProvider(store.settings().provider).host)})로 전송되고, 저장은 이 기기에만 됩니다.${getProvider(store.settings().provider).trainingRisk ? ' <b>무료 등급 키라면 결과지가 서비스 개선에 쓰일 수 있습니다.</b>' : ''}</p>
      <input type="file" id="files" accept="application/pdf,image/*" multiple>
      <button class="btn" id="extract">자동 추출</button>
      <div id="exstatus" class="muted"></div>
    </div>
    <div class="card">
      <h3>3. 확인하고 고치기</h3>
      <div class="row">
        <label>날짜 <input type="date" id="f-date" value="${esc(r.date)}"></label>
        <label>기관 <input id="f-place" value="${esc(r.place)}"></label>
      </div>
      <label class="block">메모 <input id="f-note" value="${esc(r.note)}"></label>
      ${extras ? `<div class="extras"><h4>목록에 없는 검사</h4>${extras}</div>` : ''}
      ${groups}
      <h4>소견 (영상·내시경·종합 판정 등)</h4>
      <div id="findings-edit">${(r.findings || []).map((f, i) => findingRow(f, i)).join('')}</div>
      <button class="btn small ghost" id="addFinding">소견 추가</button>
    </div>
    <div class="actions">
      <button class="btn primary" id="save">저장</button>
      ${r.id ? '<button class="btn danger" id="delete">이 기록 삭제</button>' : ''}
      <button class="btn ghost" id="cancel">취소</button>
    </div>
  </section>`;
}

function findingRow(f, i) {
  return `<div class="frow" data-f="${i}">
    <input placeholder="검사" data-fe="exam" value="${esc(f.exam)}">
    <input placeholder="소견" data-fe="text" value="${esc(f.text)}" class="grow">
    <label class="abn-l"><input type="checkbox" data-fe="abnormal" ${f.abnormal ? 'checked' : ''}> 이상</label>
    <button class="btn small ghost" data-fdel="${i}">삭제</button></div>`;
}

function collectForm() {
  const r = state.editing;
  r.date = $('#f-date').value;
  r.place = $('#f-place').value.trim(); r.note = $('#f-note').value.trim();
  document.querySelectorAll('[data-val]').forEach(inp => {
    const v = inp.value.trim();
    if (v === '') { delete r.values[inp.dataset.val]; if (r.refs) delete r.refs[inp.dataset.val]; }
    else { const n = toNumber(v); r.values[inp.dataset.val] = n !== null && /^-?[\d.,]+$/.test(v) ? n : v; }
  });
  r.findings = [...document.querySelectorAll('.frow')].map(row => ({
    exam: $('[data-fe=exam]', row).value.trim(), text: $('[data-fe=text]', row).value.trim(), abnormal: $('[data-fe=abnormal]', row).checked
  })).filter(f => f.exam || f.text);
}

async function runExtract() {
  const files = [...$('#files').files];
  const st = $('#exstatus');
  if (!files.length) { st.textContent = '파일을 먼저 골라 주세요.'; return; }
  collectForm();
  const s = store.settings(); const p = getProvider(s.provider);
  if (s.keys[p.id] && !(await confirmTrainingRisk(p, s.keys[p.id]))) { st.textContent = '추출을 취소했습니다.'; return; }
  const btn = $('#extract'); btn.disabled = true;
  try {
    const all = items();
    const res = await extractFromFiles(files, all, store.settings(), msg => { st.textContent = msg; });
    let r = state.editing;
    if (r.id && res.exam_date && res.exam_date !== r.date) {
      const ans = await askDateConflict(res.exam_date, r.date);
      if (ans === 'cancel') { st.textContent = '추출 결과를 넣지 않았습니다. 이 기록은 그대로입니다.'; btn.disabled = false; return; }
      if (ans === 'new') { r = state.editing = { ...blankRecord(), type: r.type }; }
    }
    if (res.exam_date) r.date = res.exam_date;
    if (res.place && !r.place) r.place = res.place;
    const ids = new Set(all.map(i => i.id));
    let matched = 0;
    r.extras = r.extras || [];
    r.refs = r.refs || {};
    for (const v of res.values || []) {
      if (v.item_id && ids.has(v.item_id)) {
        const n = toNumber(v.value);
        r.values[v.item_id] = n !== null && /^-?[\d.,]+$/.test(String(v.value).trim()) ? n : v.value; matched++;
        if (v.ref) r.refs[v.item_id] = v.ref; else delete r.refs[v.item_id];
      } else if (v.name && v.value) r.extras.push(v);
    }
    r.findings = [...(r.findings || []), ...(res.findings || [])];
    render();
    $('#exstatus').textContent = `추출 완료: 항목 ${matched}개, 목록에 없는 검사 ${r.extras.length}개, 소견 ${(res.findings || []).length}개. 값을 확인한 뒤 저장하세요.${res.truncated ? ' (결과가 길어 일부가 잘렸을 수 있습니다)' : ''}`;
  } catch (e) {
    st.textContent = e.message; btn.disabled = false;
  }
}

// 수정 중인 기록과 다른 날짜의 결과지를 추출했을 때: 'new' | 'replace' | 'cancel'
function askDateConflict(found, current) {
  return new Promise(resolve => {
    modal(`<h2>다른 날짜의 결과지입니다</h2>
      <p>결과지 날짜는 <b>${esc(found)}</b>이고, 지금 고치고 있는 기록은 <b>${esc(current)}</b>입니다.</p>
      <p class="muted">이 기록에 넣으면 날짜와 같은 항목의 값이 결과지 내용으로 바뀝니다.</p>
      <div class="actions"><button class="btn primary" data-dc="new">새 기록으로 넣기</button>
      <button class="btn" data-dc="replace">이 기록을 바꾸기</button>
      <button class="btn ghost" data-dc="cancel">취소</button></div>`, () => resolve('cancel'));
    document.querySelectorAll('[data-dc]').forEach(b => b.onclick = () => { closeModal(true); resolve(b.dataset.dc); });
  });
}

function addExtraAsItem(idx) {
  collectForm();
  const r = state.editing; const x = r.extras[idx];
  const dir = document.querySelector(`[data-xdir="${idx}"]`).value;
  const id = 'c_' + x.name.toLowerCase().replace(/[^\w가-힣]+/g, '_').slice(0, 40);
  const cis = store.customItems();
  if (!cis.some(c => c.id === id) && !items().some(i => i.id === id)) {
    cis.push({ id, name: x.name, category: '사용자 추가', unit: x.unit || '', better: dir, ...(pickRange(parseRef(x.ref), sex()) || {}), tags: [] });
    store.saveCustomItems(cis);
  }
  const n = toNumber(x.value);
  r.values[id] = n !== null ? n : x.value;
  if (x.ref) (r.refs = r.refs || {})[id] = x.ref;
  r.extras.splice(idx, 1);
  render();
}

function editRecord(recId, field) {
  const rec = store.records().find(x => x.id === recId);
  if (!rec) return;
  state.editing = structuredClone({ extras: [], refs: {}, ...rec });
  state.view = 'input'; render();
  if (!field) { window.scrollTo(0, 0); return; }
  const inp = document.querySelector(`[data-val="${CSS.escape(field)}"]`);
  if (!inp) return;
  inp.closest('details').open = true;
  const lab = inp.closest('label'); lab.classList.add('focus');
  inp.scrollIntoView({ block: 'center' }); inp.focus(); inp.select?.();
}

function saveRecord() {
  collectForm();
  const r = state.editing;
  if (!r.type) { alert('검사 종류를 골라 주세요.'); window.scrollTo(0, 0); return; }
  if (!r.date) { alert('날짜를 넣어 주세요.'); return; }
  if (!Object.keys(r.values).length && !r.findings.length) { alert('저장할 값이 없습니다.'); return; }
  if (!r.id) {
    const same = store.records().filter(x => x.date === r.date && !isSample(x));
    if (same.length && !confirm(`${r.date}에 이미 기록이 있습니다(${same.map(x => x.type).join(', ')}).\n같은 결과지를 두 번 넣은 것이 아니라면 [확인]을 눌러 따로 저장하세요. 그 기록을 고치려면 [취소]를 누른 뒤 결과표에서 날짜를 눌러 여세요.`)) return;
    r.id = `rec-${r.date}-${Date.now().toString(36)}`;
  }
  const left = r.extras || [];
  if (left.length && !confirm(`목록에 없는 검사 ${left.length}개(${left.slice(0, 3).map(x => x.name).join(', ')}${left.length > 3 ? ' 등' : ''})를 아직 항목으로 추가하지 않았습니다.\n이대로 저장하면 이 값들은 저장되지 않습니다. 저장하려면 [취소]를 누르고 "새 항목으로 추가"를 눌러 주세요.\n그래도 저장할까요?`)) return;
  const { extras, ...rec } = r;
  store.upsertRecord(rec);
  state.editing = null; state.view = 'table'; render();
  toast('저장했습니다.');
}

// ---------- 항목 상세 ----------
function sparkline(it, points) {
  const nums = points.map(p => ({ ...p, n: toNumber(p.value) })).filter(p => p.n !== null);
  if (nums.length < 2) return '';
  const W = 300, H = 90, P = 14;
  const vals = nums.map(p => p.n).concat([it.min, it.max].filter(v => v !== undefined));
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const x = i => P + (i * (W - 2 * P)) / (nums.length - 1);
  const y = v => H - P - ((v - lo) / span) * (H - 2 * P);
  const band = it.min !== undefined && it.max !== undefined ? `<rect x="0" y="${y(it.max)}" width="${W}" height="${Math.max(1, y(it.min) - y(it.max))}" class="band"/>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" class="spark" role="img" aria-label="${esc(it.name)} 추이">${band}
    <polyline points="${nums.map((p, i) => `${x(i)},${y(p.n)}`).join(' ')}" class="line"/>
    ${nums.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.n)}" r="3.5" class="dot ${p.change || ''}"/><text x="${x(i)}" y="${y(p.n) - 7}" text-anchor="middle">${p.n}</text>`).join('')}</svg>`;
}

function openItem(id) {
  const it = items().find(i => i.id === id);
  const { sorted, cells } = ann([it], store.records());
  const pts = sorted.map((r, i) => cells[id][i] && { recId: r.id, date: r.date, type: r.type, ...cells[id][i] }).filter(Boolean);
  modal(`<h2>${esc(it.name)}</h2>
    <p class="muted">${esc(it.category)} · ${esc(it.unit)} · 참고 ${esc(rangeText(it) || '없음')} · ${DIR[it.better]}</p>
    ${sparkline(it, pts)}
    <table class="mini"><tr><th>날짜</th><th>종류</th><th>값</th><th>변화</th><th></th></tr>
    ${pts.reverse().map(p => `<tr><td>${esc(p.date)}</td><td>${esc(p.type)}</td><td class="v ${p.change || ''} ${p.flag ? 'flag' : ''}"><span class="num">${esc(p.value)}</span> ${flagPill(p.flag)}</td><td>${CHANGE_LABEL[p.change] || '첫 측정'}</td><td><button class="btn small ghost" data-medit="${esc(p.recId)}">고치기</button></td></tr>`).join('')}</table>
    <label class="block">검색 태그 (쉼표로 구분) <input id="tagEdit" value="${esc((it.tags || []).join(', '))}"></label>
    <div class="actions"><button class="btn primary" id="saveTags">태그 저장</button><button class="btn ghost" data-close>닫기</button></div>`);
  document.querySelectorAll('[data-medit]').forEach(b => b.onclick = () => { closeModal(); editRecord(b.dataset.medit, id); });
  $('#saveTags').onclick = () => {
    const tags = $('#tagEdit').value.split(',').map(s => s.trim()).filter(Boolean);
    const o = store.overrides(); o[id] = { ...(o[id] || {}), tags }; store.saveOverrides(o);
    closeModal(); toast('태그를 저장했습니다.'); render();
  };
}

// ---------- 설정 ----------
function viewSettings() {
  const s = store.settings();
  const n = store.records().length;
  return `<section>
    <div class="card"><h3>데이터 (이 기기에만 저장됨)</h3>
      <p>저장된 기록 <b>${n}</b>개. 다른 기기로 옮기려면 내보낸 파일을 가져오기 하세요.</p>
      <div class="actions">
        <button class="btn" id="export">내보내기(.json)</button>
        <label class="btn ghost filebtn">가져오기<input type="file" id="import" accept="application/json,.json" hidden></label>
        <button class="btn danger" id="clear">전체 삭제</button>
      </div>
      <p id="persist" class="muted"></p>
    </div>
    <div class="card"><h3>판정 기준</h3>
      <label class="block">성별 <select id="sex">
        ${[['', '고르지 않음'], ['male', '남성'], ['female', '여성']].map(([v, l]) => `<option value="${v}" ${v === sex() ? 'selected' : ''}>${l}</option>`).join('')}
      </select></label>
      <p class="muted">헤모글로빈, 허리둘레처럼 성별마다 기준이 다른 항목을 판정하는 데만 씁니다. 결과지에 참고치가 적혀 있으면 그 참고치가 먼저입니다. 고르지 않으면 이런 항목은 결과지 참고치가 있을 때만 판정합니다. 이 기기에만 저장되고 AI 서비스로 보내지 않습니다.</p>
    </div>
    <div class="card" id="ai-card">${aiSettingsHTML(s, s.provider)}</div>
    ${feedbackHTML()}
    <div class="card"><h3>안내</h3>
      <ul class="muted">${CONSENT_POINTS.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
      <p class="muted">참고범위는 검진 기관마다 다를 수 있습니다. ${esc(PRIVATE_LINE)}</p>
      <div class="actions"><button class="btn small ghost" data-go="start">처음 쓰는 방법</button> <button class="btn small ghost" data-privacy>데이터는 어디로 가나요</button></div>
      <p class="muted">앱 버전 ${APP_VERSION}</p>
    </div>
  </section>`;
}

const CUSTOM_MODEL = '__custom';

// 자동 추출 설정 카드. pid는 화면에서 고른 서비스(저장 전일 수 있음).
function aiSettingsHTML(s, pid) {
  const p = getProvider(pid);
  const model = s.models[p.id] || p.models[0].id;
  const known = p.models.some(m => m.id === model);
  return `<h3>자동 추출 (AI 서비스)</h3>
      <label class="block">AI 서비스 <select id="provider">
        ${PROVIDERS.map(x => `<option value="${esc(x.id)}" ${x.id === p.id ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}
      </select></label>
      <label class="block">API 키 <input type="password" id="apiKey" value="${esc(s.keys[p.id] || '')}" placeholder="${esc(p.keyHint)}" autocomplete="off"></label>
      ${p.notice ? `<p class="muted">${esc(p.notice)}</p>` : ''}
      <div class="actions"><button class="btn small ghost" data-guide="${esc(p.id)}">키 발급 방법</button> <button class="btn small ghost" id="checkKey">연결 확인</button></div>
      <p id="checkStatus" class="muted" aria-live="polite"></p>
      <label class="block">모델 <select id="model">
        ${p.models.map(m => `<option value="${esc(m.id)}" ${m.id === model ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
        <option value="${CUSTOM_MODEL}" ${known ? '' : 'selected'}>직접 입력…</option>
      </select></label>
      <label class="block" id="customModelRow" ${known ? 'hidden' : ''}>모델 이름 <input id="customModel" value="${esc(known ? '' : model)}" placeholder="서비스 문서에 나온 모델 이름" autocomplete="off"></label>
      <button class="btn primary" id="saveSettings">저장</button>
      <p class="muted">API 키는 이 기기 브라우저에만 저장되고 내보내기 파일에는 들어가지 않습니다. 추출할 때만 결과지 파일과 함께 ${esc(p.host)} 주소로 전송됩니다.</p>`;
}

function bindAiSettings() {
  const card = $('#ai-card');
  const pid = () => $('#provider').value;
  $('#provider').onchange = () => { card.innerHTML = aiSettingsHTML(store.settings(), pid()); bindAiSettings(); };
  $('#model').onchange = () => { $('#customModelRow').hidden = $('#model').value !== CUSTOM_MODEL; };
  $('#checkKey').onclick = async () => {
    const p = getProvider(pid());
    const key = $('#apiKey').value.trim();
    const model = $('#model').value === CUSTOM_MODEL ? $('#customModel').value.trim() : $('#model').value;
    const st = $('#checkStatus');
    if (!key) { st.textContent = 'API 키를 먼저 넣어 주세요.'; return; }
    st.textContent = '확인하는 중…';
    try {
      await p.check({ apiKey: key, model });
      st.textContent = `키와 모델(${model})을 확인했습니다. 잔액이나 결제 문제는 실제 추출할 때 알 수 있습니다. 저장을 눌러 주세요.`;
    } catch (e) {
      st.textContent = e instanceof TypeError ? `${p.host}에 연결하지 못했습니다. 인터넷 연결을 확인하거나, 회사망이라면 이 주소가 막혀 있는지 확인해 주세요.` : e.message;
    }
  };
  $('#saveSettings').onclick = () => {
    const s = store.settings();
    const id = pid();
    const model = $('#model').value === CUSTOM_MODEL ? $('#customModel').value.trim() : $('#model').value;
    if (!model) { alert('모델 이름을 넣어 주세요.'); return; }
    store.saveSettings({ ...s, provider: id, keys: { ...s.keys, [id]: $('#apiKey').value.trim() }, models: { ...s.models, [id]: model } });
    toast('설정을 저장했습니다.');
  };
}

async function showPersist() {
  const el = $('#persist'); if (!el || !navigator.storage?.persisted) return;
  const p = await navigator.storage.persisted();
  el.textContent = p ? '브라우저가 이 데이터를 자동으로 지우지 않도록 설정되어 있습니다.' : '브라우저 저장 공간이 부족하면 데이터가 지워질 수 있습니다. 가끔 내보내기로 백업해 두세요.';
}

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- 공통 ----------
let onModalClose = null;
function modal(html, onClose = null) {
  closeModal();
  const m = document.createElement('div');
  m.className = 'modal'; m.innerHTML = `<div class="sheet">${html}</div>`;
  m.addEventListener('click', e => { if (e.target === m || e.target.hasAttribute('data-close')) closeModal(); });
  document.body.appendChild(m);
  onModalClose = onClose;
}
// quiet: 버튼으로 이미 답을 받은 경우 닫힘 콜백을 부르지 않는다
function closeModal(quiet = false) {
  const m = document.querySelector('.modal'); if (!m) return;
  m.remove();
  const cb = onModalClose; onModalClose = null;
  if (cb && !quiet) cb();
}
function toast(t) {
  const el = document.createElement('div'); el.className = 'toast'; el.textContent = t;
  document.body.appendChild(el); setTimeout(() => el.remove(), 2200);
}

const VIEWS = { table: viewTable, search: viewSearch, findings: viewFindings, input: viewInput, settings: viewSettings, start: viewStart };

function render() {
  const ok = consentValid(store.consent());
  document.querySelector('nav').hidden = !ok;
  if (!ok) {
    $('#main').innerHTML = consentHTML();
    $('[data-privacy]').onclick = () => modal(privacyHTML());
    $('#consentOk').onclick = () => {
      store.saveConsent({ version: CONSENT_VERSION, at: new Date().toISOString().slice(0, 10) });
      state.view = store.records().length ? 'table' : 'start'; render(); window.scrollTo(0, 0);
    };
    return;
  }
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.view === state.view));
  const banner = env().iosSafariTab ? '<div class="banner">아이폰·아이패드: 사파리 탭에서 넣은 데이터는 홈 화면 앱에서 보이지 않습니다. 먼저 공유 → "홈 화면에 추가"를 한 뒤 그 앱에서 시작하세요.</div>' : '';
  $('#main').innerHTML = banner + VIEWS[state.view]();
  bind();
}

function renderResultsOnly() {
  const html = viewSearch();
  const tmp = document.createElement('div'); tmp.innerHTML = html;
  $('#results').innerHTML = $('#results', tmp).innerHTML;
  document.querySelectorAll('[data-q]').forEach(b => b.classList.toggle('on', b.dataset.q === state.query));
}

function bind() {
  const main = $('#main');
  main.onclick = e => {
    const t = e.target.closest('[data-cat],[data-filter],[data-item],[data-rec],[data-q],[data-go],[data-fdel],[data-xadd],[data-xdel],[data-guide],[data-privacy],[data-type],[data-edit]');
    if (!t) return;
    if (t.dataset.guide) { modal(guideHTML(getProvider(t.dataset.guide))); return; }
    if (t.hasAttribute('data-privacy')) { modal(privacyHTML()); return; }
    if (t.dataset.type) { collectForm(); state.editing.type = t.dataset.type; render(); return; }
    if (t.dataset.cat) { state.category = t.dataset.cat; render(); }
    else if (t.dataset.filter) { state.filter = t.dataset.filter; render(); }
    else if (t.dataset.item) openItem(t.dataset.item);
    else if (t.dataset.rec) editRecord(t.dataset.rec);
    else if (t.dataset.edit) editRecord(t.dataset.edit, t.dataset.field);
    else if (t.dataset.q) { state.query = t.dataset.q; $('#q').value = state.query; renderResultsOnly(); }
    else if (t.dataset.go) { state.view = t.dataset.go; render(); }
    else if (t.dataset.fdel !== undefined) { collectForm(); state.editing.findings.splice(+t.dataset.fdel, 1); render(); }
    else if (t.dataset.xadd !== undefined) addExtraAsItem(+t.dataset.xadd);
    else if (t.dataset.xdel !== undefined) { collectForm(); state.editing.extras.splice(+t.dataset.xdel, 1); render(); }
  };
  const sl = $('#sampleLoad');
  if (sl) sl.onclick = () => { SAMPLE_RECORDS.forEach(rec => store.upsertRecord(structuredClone(rec))); state.view = 'table'; render(); toast('예시 데이터를 넣었습니다. 결과표 위의 "예시 지우기"로 지울 수 있습니다.'); };
  const sc = $('#sampleClear');
  if (sc) sc.onclick = () => { store.saveRecords(store.records().filter(rec => !isSample(rec))); render(); toast('예시 데이터를 지웠습니다.'); };
  const ss = $('#startSex');
  if (ss) ss.onchange = () => { store.saveProfile({ sex: ss.value }); toast('성별 기준을 저장했습니다.'); render(); };
  const ia = $('#installApp');
  if (ia) ia.onclick = async () => { installPrompt.prompt(); await installPrompt.userChoice.catch(() => {}); installPrompt = null; render(); };
  const box = $('.oor-box');
  if (box) box.ontoggle = () => { state.oorOpen = box.open; };
  // 최신 측정이 오른쪽 끝에 있으므로 좁은 화면에서는 끝으로 스크롤
  document.querySelectorAll('.tablewrap').forEach(w => { w.scrollLeft = w.scrollWidth; });
  if (state.view === 'search') {
    const q = $('#q');
    q.oninput = () => { state.query = q.value; renderResultsOnly(); };
    if (!state.query) q.focus();
  }
  if (state.view === 'input') {
    $('#extract').onclick = runExtract;
    $('#save').onclick = saveRecord;
    $('#cancel').onclick = () => { state.editing = null; state.view = 'table'; render(); };
    $('#addFinding').onclick = () => { collectForm(); state.editing.findings.push({ exam: '', text: '', abnormal: false }); render(); };
    const del = $('#delete');
    if (del) del.onclick = () => {
      if (!confirm(`${state.editing.date} ${state.editing.type} 기록을 삭제할까요? 되돌릴 수 없습니다.`)) return;
      store.deleteRecord(state.editing.id); state.editing = null; state.view = 'table'; render(); toast('삭제했습니다.');
    };
  }
  if (state.view === 'settings') {
    showPersist();
    $('#export').onclick = () => download(`health-records-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(store.exportData(), null, 2));
    $('#import').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      e.target.value = '';
      try {
        let data;
        try { data = JSON.parse(await f.text()); } catch { throw new Error('파일을 읽지 못했습니다. 이 앱에서 내보낸 .json 파일인지 확인해 주세요.'); }
        if (!(await confirmImport(data))) { toast('가져오기를 취소했습니다.'); return; }
        const n = store.importData(data); toast(`기록 ${n}개를 가져왔습니다.`); render();
      } catch (err) { alert(err.message); }
    };
    $('#clear').onclick = () => {
      if (!confirm('이 기기에 저장된 모든 검진 기록을 삭제할까요? 내보내기 파일이 없으면 되돌릴 수 없습니다.')) return;
      store.clearAll(); render(); toast('모두 삭제했습니다.');
    };
    bindAiSettings();
    $('#sex').onchange = () => { store.saveProfile({ sex: $('#sex').value }); toast('성별 기준을 저장했습니다.'); };
  }
}

document.querySelector('nav').onclick = e => {
  const b = e.target.closest('button[data-view]'); if (!b) return;
  if (b.dataset.view === 'input' && state.view !== 'input') state.editing = null;
  state.view = b.dataset.view; render(); window.scrollTo(0, 0);
};
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

const APP_VERSION = 'v8 (2026-12-02)';
// 표를 화면 높이에 맞추려고 상단 머리 높이를 CSS 변수로 넘긴다.
const setHeadH = () => document.documentElement.style.setProperty('--head-h', document.querySelector('header').offsetHeight + 'px');
setHeadH();
window.addEventListener('resize', setHeadH);
if ('serviceWorker' in navigator) {
  // 새 버전이 설치되어 이 화면을 넘겨받으면 한 번 새로고침해서 바로 새 화면을 보여 준다.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true; location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
    reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}
navigator.storage?.persist?.().catch(() => {});

// 개발·점검용
window.HT = { store, render };
render();
