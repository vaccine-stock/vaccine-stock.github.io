'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let S = null;          // 서버에서 받은 현재 상태
let view = 'dash';
let pollTimer = null;  // 다른 사업장의 변경을 주기적으로 확인
const ui = {
  tables: {},
  stock: { sel: null },
  expiry: { stage: 'soon', site: '' },
  plan: { site: '' },
  tx: { form: { type: 'IN' }, filter: { from: '', to: '', site: '', item: '', type: '' }, rows: [] },
  fc: { site: '', item: '' },
};
const VIEWS = [['dash', '대시보드'], ['stock', '재고 현황'], ['expiry', '유효기간 관리'], ['plan', '적정재고·발주'],
  ['tx', '입출고 이력'], ['fc', '수요 예측'], ['set', '설정']];
const STAGE = { expired: '만료', urgent: '긴급', alert: '경고', warn: '주의', ok: '정상' };
const TYPE = { IN: '입고', USE: '사용', MOVE: '이동', DISCARD: '폐기', ADJUST: '조정' };

// ---------- 공통 ----------
let busy = 0;
async function api(action, body, quiet) {
  if (!quiet) { busy++; $('#busy').hidden = false; }
  let d;
  try {
    // text/plain 으로 보내야 구글 Apps Script 가 다른 사이트에서 온 요청을 받는다.
    const r = await fetch(CONFIG.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...body, action, token: localStorage.getItem('vtoken') || '' }) });
    d = await r.json();
  } catch {
    throw new Error('서버에 연결하지 못했습니다. 인터넷 연결과 config.js 의 주소를 확인하세요.');
  } finally {
    if (!quiet && --busy <= 0) { busy = 0; $('#busy').hidden = true; }
  }
  if (d.error) {
    if (d.status === 401 && action !== 'login') showLogin();
    throw new Error(d.error);
  }
  return d;
}

let toastTimer;
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 3000);
}
const fail = e => toast(e.message, true);

const siteName = id => (S.sites.find(s => s.id === id) || {}).name || '?';
const itemName = id => (S.items.find(i => i.id === id) || {}).name || '?';
const aSites = () => S.sites.filter(s => s.active);
const aItems = () => S.items.filter(i => i.active);
const canWrite = siteId => S.me.role === 'admin' || S.me.site_id === siteId;
const ddayText = d => d < 0 ? `만료 ${-d}일 경과` : `D-${d}`;
const stageBadge = l => `<span class="badge b-${l.stage}">${STAGE[l.stage]} · ${ddayText(l.days)}</span>`;
const options = (list, sel, first) => (first != null ? `<option value="">${esc(first)}</option>` : '') +
  list.map(o => `<option value="${o.id}" ${String(o.id) === String(sel) ? 'selected' : ''}>${esc(o.name)}</option>`).join('');
const mlabel = i => `${String(Math.floor(i / 12) % 100).padStart(2, '0')}.${String(i % 12 + 1).padStart(2, '0')}`;
const curMonth = () => Number(S.today.slice(0, 4)) * 12 + Number(S.today.slice(5, 7)) - 1;

function sugText(l) {
  if (l.days < 0) return '폐기 등록 필요';
  const s = S.suggestions.find(x => x.lot_id === l.id);
  if (s && s.to_site_id) return `${siteName(s.to_site_id)}(으)로 ${s.qty}개 이동 권장 (${s.why})`;
  if (s) return `기한 내 ${s.risk}개 소진 어려움 · 우선 사용`;
  return l.stage === 'ok' ? '' : '기한 내 소진 예상 · 우선 사용';
}

function cmp(a, b) {
  if (a == null || a === '') return (b == null || b === '') ? 0 : 1;
  if (b == null || b === '') return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'ko', { numeric: true });
}

// 정렬·검색이 되는 표. cols: {label, get(row), html?(row), num?, cls?}
function mountTable(el, id, cols, rows, opts = {}) {
  const st = ui.tables[id] || (ui.tables[id] = { q: '', sort: null, dir: 1 });
  el.innerHTML = `<div class="table-tools"><input type="search" placeholder="표 안에서 검색" aria-label="표 안에서 검색" value="${esc(st.q)}">
    <span class="muted small-text cnt"></span></div>
    <div class="table-wrap"><table><thead><tr>${cols.map((c, i) =>
    `<th class="sortable ${c.num ? 'num' : ''}" data-i="${i}" tabindex="0" title="눌러서 정렬">${esc(c.label)}<span class="arrow"></span></th>`).join('')}</tr></thead><tbody></tbody></table></div>`;
  const draw = () => {
    const q = st.q.trim().toLowerCase();
    let r = q ? rows.filter(row => cols.some(c => String(c.get(row) ?? '').toLowerCase().includes(q))) : rows;
    if (st.sort != null && cols[st.sort]) r = [...r].sort((a, b) => cmp(cols[st.sort].get(a), cols[st.sort].get(b)) * st.dir);
    $('tbody', el).innerHTML = r.length ? r.map(row => `<tr class="${opts.rowClass ? opts.rowClass(row) : ''}">${cols.map(c =>
      `<td class="${c.num ? 'num' : ''} ${c.cls || ''}">${c.html ? c.html(row) : esc(c.get(row))}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${cols.length}" class="empty">${esc(opts.empty || '해당하는 내용이 없습니다.')}</td></tr>`;
    $('.cnt', el).textContent = `${r.length}건`;
    el.querySelectorAll('th').forEach((th, i) => {
      const on = st.sort === i;
      $('.arrow', th).textContent = on ? (st.dir > 0 ? ' ▲' : ' ▼') : '';
      th.setAttribute('aria-sort', on ? (st.dir > 0 ? 'ascending' : 'descending') : 'none');
    });
  };
  $('input', el).addEventListener('input', e => { st.q = e.target.value; draw(); });
  const sortBy = th => { const i = Number(th.dataset.i); st.dir = st.sort === i ? -st.dir : 1; st.sort = i; draw(); };
  el.querySelectorAll('th').forEach(th => {
    th.addEventListener('click', () => sortBy(th));
    th.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sortBy(th); } });
  });
  draw();
}

// 입력 대화상자. fields: {name,label,type,value,options,required,text}
function openForm(title, fields, okLabel = '저장') {
  return new Promise(resolve => {
    const dlg = $('#dlg'), form = $('#dlgForm');
    form.innerHTML = `<h2>${esc(title)}</h2>` + fields.map(f => {
      if (f.type === 'note') return `<p class="muted small-text">${esc(f.text)}</p>`;
      if (f.type === 'checkbox') return `<label class="check"><input type="checkbox" name="${f.name}" ${f.value ? 'checked' : ''}>${esc(f.label)}</label>`;
      if (f.type === 'select') return `<label>${esc(f.label)}<select name="${f.name}">${options(f.options, f.value)}</select></label>`;
      return `<label>${esc(f.label)}<input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.required ? 'required' : ''}
        ${f.type === 'number' ? 'min="0" step="1"' : ''} ${f.type === 'password' ? 'autocomplete="new-password" minlength="6"' : ''}></label>`;
    }).join('') + `<div class="row" style="justify-content:flex-end"><button type="button" class="btn" id="dlgCancel">취소</button>
      <button class="btn primary" value="ok">${esc(okLabel)}</button></div>`;
    dlg.returnValue = '';
    $('#dlgCancel').onclick = () => dlg.close('cancel');
    dlg.onclose = () => {
      if (dlg.returnValue !== 'ok') return resolve(null);
      const out = {};
      fields.forEach(f => { if (f.name) out[f.name] = f.type === 'checkbox' ? form.elements[f.name].checked : form.elements[f.name].value; });
      resolve(out);
    };
    dlg.showModal();
  });
}

// ---------- 로그인 / 갱신 ----------
function showLogin() {
  clearInterval(pollTimer); pollTimer = null;
  localStorage.removeItem('vtoken');
  S = null;
  $('#app').hidden = true; $('#login').hidden = false;
  $('#loginForm').elements.password.value = '';
}

function apply(state) {
  S = state;
  $('#fresh').hidden = true;
  $('#login').hidden = true; $('#app').hidden = false;
  render();
}

async function refresh() {
  apply(await api('state'));
  if (!pollTimer) pollTimer = setInterval(poll, 45000);
}

// 45초마다 바뀐 내용이 있는지 확인한다. 입력 중이면 화면을 바꾸지 않고 알림만 띄운다.
let pending = null;
async function poll() {
  if (!S || document.hidden || busy) return;
  let r;
  try { r = await api('state', { ver: S.ver, day: S.today }, true); } catch { return; }
  if (r.unchanged || !S) return;
  const a = document.activeElement;
  const editing = $('#dlg').open || (a && a.closest('#main') && a.matches('input:not([type=search]), select'));
  if (editing) { pending = r; $('#fresh').hidden = false; } else apply(r);
}

function render() {
  const urgent = S.lots.filter(l => l.stage === 'urgent' || l.stage === 'expired').length;
  const short = S.plan.filter(p => p.order > 0).length;
  const counts = { expiry: urgent, plan: short };
  $('#who').textContent = `${S.me.name} (${S.me.role === 'admin' ? '관리자 · 전체 사업장' : siteName(S.me.site_id) + ' · 타 사업장은 조회만'})`;
  $('#nav').innerHTML = VIEWS.map(([k, label]) => `<button type="button" data-view="${k}" ${k === view ? 'aria-current="page"' : ''}>${label}${
    counts[k] ? `<span class="count" title="확인 필요">${counts[k]}</span>` : ''}</button>`).join('');
  ({ dash: viewDash, stock: viewStock, expiry: viewExpiry, plan: viewPlan, tx: viewTx, fc: viewForecast, set: viewSettings })[view]();
}

// ---------- 1. 대시보드 ----------
function viewDash() {
  const total = S.lots.reduce((a, l) => a + l.qty, 0);
  const soon = S.lots.filter(l => l.stage !== 'ok');
  const urgent = soon.filter(l => l.stage === 'urgent' || l.stage === 'expired');
  const short = S.plan.filter(p => p.order > 0);
  const disc = Object.values(S.discard30).reduce((a, b) => a + b, 0);
  $('#main').innerHTML = `
    ${S.settings.demo ? `<div class="note warnbox">지금 보이는 숫자는 <b>예시 데이터</b>입니다. 실제 사용을 시작할 때 관리자 계정으로 [설정]에서 예시 데이터를 삭제하세요.</div>` : ''}
    <div class="kpis">
      <div class="kpi"><div class="label">전체 재고</div><div class="value">${total.toLocaleString()}</div><div class="sub">로트 ${S.lots.length}개 · ${aSites().length}개 사업장</div></div>
      <div class="kpi ${urgent.length ? 'danger' : ''}"><div class="label">유효기간 임박 로트</div><div class="value">${soon.length}</div><div class="sub">긴급·만료 ${urgent.length}건 (${S.settings.urgent_days}일 이내)</div></div>
      <div class="kpi ${short.length ? 'danger' : ''}"><div class="label">발주 필요 품목</div><div class="value">${short.length}</div><div class="sub">필요량 합계 ${short.reduce((a, p) => a + p.order, 0)}개</div></div>
      <div class="kpi"><div class="label">최근 30일 폐기</div><div class="value">${disc}</div><div class="sub">수량 합계</div></div>
    </div>
    <section class="card"><h2>사업장별 요약</h2><div id="siteSum"></div></section>`;
  const rows = aSites().map(s => {
    const ls = S.lots.filter(l => l.site_id === s.id), ps = S.plan.filter(p => p.site_id === s.id);
    return { name: s.name, stock: ls.reduce((a, l) => a + l.qty, 0), urgent: ls.filter(l => l.stage === 'urgent' || l.stage === 'expired').length,
      soon: ls.filter(l => l.stage === 'alert' || l.stage === 'warn').length, short: ps.filter(p => p.order > 0).length,
      over: ps.filter(p => p.status === '과잉').length, disc: S.discard30[s.id] || 0 };
  });
  mountTable($('#siteSum'), 'siteSum', [
    { label: '사업장', get: r => r.name }, { label: '재고', get: r => r.stock, num: true },
    { label: '긴급·만료', get: r => r.urgent, num: true, html: r => r.urgent ? `<span class="red">${r.urgent}</span>` : '0' },
    { label: '경고·주의', get: r => r.soon, num: true },
    { label: '과잉', get: r => r.over, num: true }, { label: '30일 폐기', get: r => r.disc, num: true },
  ], rows);
}

// ---------- 2. 재고 현황 (사업장 공유) ----------
const LEGEND = `<div class="legend"><span class="badge b-urgent">긴급 · 만료</span><span class="badge b-alert">경고</span><span class="badge b-warn">주의</span><span class="badge b-ok">정상</span></div>`;

function viewStock() {
  const sites = aSites(), items = aItems(), sel = ui.stock.sel;
  const cell = (s, it) => {
    const ls = S.lots.filter(l => l.site_id === s.id && l.item_id === it.id);
    const q = ls.reduce((a, l) => a + l.qty, 0), first = ls[0];
    const on = sel && sel.site === s.id && sel.item === it.id;
    return `<td class="cell ${first && first.stage !== 'ok' ? 'st-' + first.stage : ''} ${on ? 'sel' : ''}" tabindex="0" role="button" data-act="cell" data-site="${s.id}" data-item="${it.id}"
      aria-label="${esc(s.name)} ${esc(it.name)} ${q}개, 로트 보기"><span class="qty">${q}</span>${first && first.stage !== 'ok' ? `<br>${stageBadge(first)}` : ''}</td>`;
  };
  const colSum = s => S.lots.filter(l => l.site_id === s.id).reduce((a, l) => a + l.qty, 0);
  $('#main').innerHTML = `
    <section class="card"><div class="row between" style="margin-bottom:12px"><h2>품목별 현재고 · 사업장 공유 현황 <span class="muted small-text">(${S.today} 기준)</span></h2>${LEGEND}</div>
      <div class="table-wrap"><table><thead><tr><th>품목</th>${sites.map(s => `<th class="num">${esc(s.name)}</th>`).join('')}<th class="num">합계</th></tr></thead><tbody>
      ${items.map(it => `<tr><td><b>${esc(it.name)}</b></td>${sites.map(s => cell(s, it)).join('')}<td class="num"><b>${
        S.lots.filter(l => l.item_id === it.id).reduce((a, l) => a + l.qty, 0)}</b></td></tr>`).join('')}
      <tr class="total"><td>합계</td>${sites.map(s => `<td class="num">${colSum(s)}</td>`).join('')}<td class="num">${S.lots.reduce((a, l) => a + l.qty, 0)}</td></tr>
      </tbody></table></div>
      <p class="muted small-text">칸의 색과 표시는 그 사업장·품목에서 유효기한이 가장 빠른 로트 기준입니다. 칸을 누르면 아래에 로트가 나옵니다.</p></section>
    <section class="card"><div class="row between" style="margin-bottom:12px"><h2>로트별 유효기한 · ${sel ? `${esc(siteName(sel.site))} ${esc(itemName(sel.item))}` : '전체'}</h2>
      ${sel ? '<button type="button" class="btn small" data-act="clearsel">전체 보기</button>' : ''}</div><div id="lotTable"></div></section>`;
  const rows = S.lots.filter(l => !sel || (l.site_id === sel.site && l.item_id === sel.item));
  mountTable($('#lotTable'), 'lots', lotCols(false), rows, { rowClass: l => 'r-' + l.stage, empty: '재고가 없습니다.' });
}

function lotCols(withAction) {
  const cols = [
    { label: '사업장', get: l => siteName(l.site_id) }, { label: '품목', get: l => itemName(l.item_id) },
    { label: '로트', get: l => l.lot_no }, { label: '유효기한', get: l => l.expiry },
    { label: '남은 일수', get: l => l.days, num: true, html: l => l.stage === 'urgent' || l.stage === 'expired' ? `<span class="red">${l.days}</span>` : l.days },
    { label: '단계', get: l => STAGE[l.stage], html: stageBadge }, { label: '수량', get: l => l.qty, num: true },
  ];
  if (withAction) {
    cols.push({ label: '권장 조치', get: sugText, cls: 'wrap' });
    cols.push({ label: '', get: () => '', html: l => {
      if (!canWrite(l.site_id)) return '<span class="muted small-text">조회 전용</span>';
      const s = S.suggestions.find(x => x.lot_id === l.id);
      if (l.days < 0) return `<button type="button" class="btn small danger" data-act="gotx" data-type="DISCARD" data-lot="${l.id}">폐기 등록</button>`;
      if (s && s.to_site_id) return `<button type="button" class="btn small" data-act="gotx" data-type="MOVE" data-lot="${l.id}" data-to="${s.to_site_id}" data-qty="${s.qty}">이동 등록</button>`;
      return `<button type="button" class="btn small" data-act="gotx" data-type="USE" data-lot="${l.id}">사용 등록</button>`;
    } });
  } else {
    cols.push({ label: '', get: () => '', html: l => canWrite(l.site_id)
      ? `<button type="button" class="btn small" data-act="adjust" data-lot="${l.id}">수량 수정</button>` : '<span class="muted small-text">조회 전용</span>' });
  }
  return cols;
}

// ---------- 3. 유효기간 관리 ----------
function viewExpiry() {
  const e = ui.expiry, st = S.settings;
  const tabs = [['soon', '임박 전체'], ['expired', '만료'], ['urgent', `긴급 (${st.urgent_days}일 이내)`], ['alert', `경고 (${st.alert_days}일 이내)`], ['warn', `주의 (${st.warn_days}일 이내)`], ['all', '정상 포함 전체']];
  const n = k => S.lots.filter(l => (!e.site || l.site_id === Number(e.site)) && (k === 'all' || (k === 'soon' ? l.stage !== 'ok' : l.stage === k))).length;
  $('#main').innerHTML = `
    <section class="card"><h2>유효기간 임박 알림</h2>
      <div class="row" style="margin-bottom:12px"><div class="seg">${tabs.map(([k, label]) =>
        `<button type="button" class="btn small ${e.stage === k ? 'on' : ''}" data-act="stage" data-stage="${k}">${label} ${n(k)}</button>`).join('')}</div>
        <label>사업장<select data-set="expiry.site">${options(aSites(), e.site, '전체')}</select></label></div>
      <div class="note" style="margin-bottom:12px">선만료 선출: 같은 품목은 <b>유효기한이 가장 빠른 로트부터</b> 사용하세요. 사용 등록 화면에서 가장 빠른 로트가 자동으로 선택됩니다.
        평소 사용량으로 기한 안에 다 쓰기 어려운 수량은 재고가 부족하거나 사용량이 많은 사업장으로 이동을 권장합니다.</div>
      <div id="expTable"></div></section>`;
  const rows = S.lots.filter(l => (!e.site || l.site_id === Number(e.site)) && (e.stage === 'all' || (e.stage === 'soon' ? l.stage !== 'ok' : l.stage === e.stage)));
  mountTable($('#expTable'), 'exp', lotCols(true), rows, { rowClass: l => 'r-' + l.stage, empty: '해당 단계의 로트가 없습니다.' });
}

// ---------- 4. 적정재고·발주 ----------
function viewPlan() {
  const st = S.settings, f = ui.plan;
  $('#main').innerHTML = `
    <section class="card"><h2>적정 재고량 · 발주 필요량</h2>
      <div class="note" style="margin-bottom:12px">
        <b>적정 재고량</b> = 월평균 사용량(최근 ${st.usage_window_months}개월) × (발주 소요기간 ${st.lead_days}일 + 안전재고 ${st.safety_days}일) ÷ 30<br>
        <b>발주 필요량</b> = 적정 재고량 − 가용 재고(만료분 제외), 0 미만이면 0 · 가용 재고가 적정의 ${st.overstock_percent}%를 넘으면 <b>과잉</b><br>
        사용 이력이 ${st.min_history_months}개월 미만이면 수동 입력값을 씁니다. 기준값은 [설정]에서 관리자가 바꿀 수 있습니다.</div>
      <div class="row" style="margin-bottom:12px"><label>사업장<select data-set="plan.site">${options(aSites(), f.site, '전체')}</select></label></div>
      <div id="planTable"></div></section>`;
  const badge = { 부족: 'b-short', 과잉: 'b-over', 적정: 'b-ok', 기준없음: 'b-none' };
  const rows = S.plan.filter(p => !f.site || p.site_id === Number(f.site));
  mountTable($('#planTable'), 'plan', [
    { label: '사업장', get: p => siteName(p.site_id) }, { label: '품목', get: p => itemName(p.item_id) },
    { label: '월평균 사용량', get: p => p.avg, num: true },
    { label: '적정 재고량', get: p => p.optimal, num: true, html: p => p.optimal == null ? '<span class="muted">미설정</span>' : `${p.optimal} <span class="badge b-type">${p.basis === 'manual' ? '수동' : '자동'}</span>` },
    { label: '가용 재고', get: p => p.usable, num: true, html: p => p.usable + (p.expired_qty ? ` <span class="red small-text">(만료 ${p.expired_qty} 별도)</span>` : '') },
    { label: '발주 필요량', get: p => p.order, num: true, html: p => p.order ? `<span class="red">${p.order}</span>` : '0' },
    { label: '상태', get: p => p.status, html: p => `<span class="badge ${badge[p.status]}">${p.status === '기준없음' ? '기준 없음' : p.status}</span>` },
    { label: '타 사업장 여유 재고', get: p => p.sources.map(x => `${siteName(x.site_id)} ${x.surplus}`).join(', '), cls: 'wrap',
      html: p => p.order ? (p.sources.length ? '발주 전 이동 검토: ' + esc(p.sources.map(x => `${siteName(x.site_id)} ${x.surplus}개`).join(', ')) : '<span class="muted">여유 사업장 없음 · 발주</span>') : '' },
    { label: '', get: () => '', html: p => canWrite(p.site_id) ? `<button type="button" class="btn small" data-act="manual" data-site="${p.site_id}" data-item="${p.item_id}">수동 설정</button>` : '' },
  ], rows);
}

// ---------- 5. 입출고 이력 ----------
function viewTx() {
  $('#main').innerHTML = `<section class="card"><h2>입고 · 사용 · 이동 · 폐기 등록</h2><form id="txForm"></form></section>
    <section class="card"><h2>이력 조회</h2><form id="txFilter" class="row" style="margin-bottom:12px"></form><div id="txTable"></div></section>`;
  drawTxForm(); drawTxFilter(); loadTx();
}

function drawTxForm() {
  const f = ui.tx.form, sites = aSites().filter(s => canWrite(s.id));
  if (!sites.length) { $('#txForm').innerHTML = '<p class="empty">등록할 수 있는 사업장이 없습니다.</p>'; return; }
  if (!sites.some(s => s.id === Number(f.site_id))) f.site_id = sites[0].id;
  if (!aItems().some(i => i.id === Number(f.item_id))) f.item_id = (aItems()[0] || {}).id;
  if (!f.date) f.date = S.today;
  let lotHtml = '';
  if (f.type === 'IN') {
    lotHtml = `<label>로트(제조번호)<input name="lot_no" value="${esc(f.lot_no || '')}" required maxlength="40"></label>
      <label>유효기한<input name="expiry" type="date" value="${esc(f.expiry || '')}" required></label>`;
  } else {
    const lots = S.lots.filter(l => l.site_id === Number(f.site_id) && l.item_id === Number(f.item_id) && (f.type === 'DISCARD' || l.days >= 0));
    if (!lots.some(l => l.id === Number(f.lot_id))) f.lot_id = lots[0] ? lots[0].id : '';
    const late = lots.length && f.type !== 'DISCARD' && Number(f.lot_id) !== lots[0].id;
    lotHtml = `<label>로트 (유효기한 빠른 순)<select name="lot_id" required>${lots.length ? lots.map((l, i) =>
      `<option value="${l.id}" ${l.id === Number(f.lot_id) ? 'selected' : ''}>${i === 0 && f.type !== 'DISCARD' ? '★ 우선 사용 · ' : ''}${esc(l.lot_no)} · ${l.expiry} (${ddayText(l.days)}) · 재고 ${l.qty}</option>`).join('')
      : '<option value="">사용할 수 있는 재고 없음</option>'}</select></label>
      ${f.type === 'MOVE' ? `<label>받는 사업장<select name="to_site_id" required>${options(aSites().filter(s => s.id !== Number(f.site_id)), f.to_site_id)}</select></label>` : ''}
      ${f.type === 'DISCARD' ? `<label>폐기 사유<select name="reason" required>${S.discard_reasons.map(r => `<option ${r === f.reason ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></label>` : ''}
      ${late ? `<p class="err" style="flex-basis:100%">유효기한이 더 빠른 로트(${esc(lots[0].lot_no)}, ${lots[0].expiry})가 있습니다. 선만료 선출 원칙에 따라 그 로트를 먼저 사용하세요.</p>` : ''}`;
  }
  $('#txForm').innerHTML = `
    <div class="seg" style="margin-bottom:12px" role="group" aria-label="유형">${Object.entries(TYPE).filter(([k]) => k !== 'ADJUST').map(([k, v]) =>
      `<button type="button" class="btn ${f.type === k ? 'on' : ''}" data-act="txtype" data-type="${k}" aria-pressed="${f.type === k}">${v}</button>`).join('')}</div>
    <div class="row form-grid">
      <label>일자<input name="date" type="date" value="${esc(f.date)}" max="${S.today}" required></label>
      <label>${f.type === 'MOVE' ? '보내는 사업장' : '사업장'}<select name="site_id" data-redraw>${options(sites, f.site_id)}</select></label>
      <label>품목<select name="item_id" data-redraw>${options(aItems(), f.item_id)}</select></label>
      ${lotHtml}
      <label>수량<input name="qty" type="number" min="1" step="1" value="${esc(f.qty || '')}" required style="width:100px"></label>
      <label>담당자<input name="staff" value="${esc(f.staff || '')}" maxlength="40" style="width:120px"></label>
      <label>비고<input name="note" value="${esc(f.note || '')}" maxlength="200"></label>
      <button class="btn primary" type="submit">${TYPE[f.type]} 등록</button>
    </div>`;
}

function drawTxFilter() {
  const f = ui.tx.filter;
  if (!f.from) { const d = new Date(S.today); d.setDate(d.getDate() - 90); f.from = d.toISOString().slice(0, 10); }
  if (!f.to || f.to < S.today) f.to = S.today;
  $('#txFilter').innerHTML = `
    <label>시작일<input name="from" type="date" value="${f.from}"></label><label>종료일<input name="to" type="date" value="${f.to}"></label>
    <label>사업장<select name="site">${options(S.sites, f.site, '전체')}</select></label>
    <label>품목<select name="item">${options(S.items, f.item, '전체')}</select></label>
    <label>유형<select name="type">${options(Object.entries(TYPE).map(([id, name]) => ({ id, name })), f.type, '전체')}</select></label>
    <button class="btn" type="submit">조회</button>`;
}

async function loadTx() {
  try {
    ui.tx.rows = (await api('tx_list', { filter: ui.tx.filter })).rows;
  } catch (e) { return fail(e); }
  if (view !== 'tx' || !$('#txTable')) return;
  mountTable($('#txTable'), 'tx', [
    { label: '일자', get: r => r.date },
    { label: '유형', get: r => TYPE[r.type], html: r => `<span class="badge ${r.type === 'DISCARD' ? 'b-urgent' : 'b-type'}">${TYPE[r.type]}</span>` },
    { label: '사업장', get: r => r.type === 'MOVE' ? `${siteName(r.site_id)} → ${siteName(r.to_site_id)}` : siteName(r.site_id) },
    { label: '품목', get: r => itemName(r.item_id) }, { label: '로트', get: r => r.lot_no }, { label: '유효기한', get: r => r.expiry },
    { label: '수량', get: r => r.qty, num: true },
    { label: '사유 · 비고', get: r => [r.reason, r.note].filter(Boolean).join(' · '), cls: 'wrap' },
    { label: '담당자', get: r => r.staff || '' },
  ], ui.tx.rows, { empty: '조건에 맞는 이력이 없습니다.' });
  if (ui.tx.rows.length >= 2000) toast('2,000건까지만 표시됩니다. 기간을 좁혀 조회하세요.');
}

// ---------- 6. 수요 예측 ----------
function viewForecast() {
  const f = ui.fc, cur = curMonth();
  if (!aItems().some(i => i.id === Number(f.item))) f.item = (aItems()[0] || {}).id;
  const pick = itemId => {
    const list = S.forecast.filter(x => x.item_id === itemId && (!f.site || x.site_id === Number(f.site)));
    const known = list.filter(x => x.fc[0] != null);
    return {
      hist: Array.from({ length: 12 }, (_, i) => list.reduce((a, x) => a + x.hist[i], 0)),
      fc: Array.from({ length: 4 }, (_, i) => known.length ? known.reduce((a, x) => a + x.fc[i], 0) : null),
      mtd: list.reduce((a, x) => a + x.mtd, 0), seasonal: known.length > 0 && known.every(x => x.seasonal),
    };
  };
  const d = pick(Number(f.item));
  $('#main').innerHTML = `
    <section class="card"><h2>백신 수요 예측</h2>
      <div class="row" style="margin-bottom:12px"><label>사업장<select data-set="fc.site">${options(aSites(), f.site, '전체 사업장')}</select></label>
        <label>품목<select data-set="fc.item">${options(aItems(), f.item)}</select></label>
        <div class="legend"><span style="color:var(--brand)">━ 실제 사용량</span><span style="color:#b85c00">┅ 예상 사용량</span></div></div>
      ${d.fc[0] == null ? '<p class="empty">사용 이력이 한 달 이상 쌓이면 예측이 표시됩니다.</p>' : chart(d, cur)}
      <p class="muted small-text">예측 방법: 최근 3개월 사용량을 기준으로, 이력이 12개월 이상이면 작년 같은 달의 계절지수(해당 월 ÷ 연평균)를 곱합니다.
        이력이 12개월 미만이면 최근 평균만 사용합니다. 참고용 추정치이며 접종 캠페인 등 계획된 변동은 반영되지 않습니다.</p></section>
    <section class="card"><h2>품목별 예상 사용량 · ${f.site ? esc(siteName(Number(f.site))) : '전체 사업장'}</h2><div id="fcTable"></div></section>`;
  const rows = aItems().map(it => ({ name: it.name, ...pick(it.id) }));
  const fcCol = i => ({ label: `${mlabel(cur + i)} 예상`, get: r => r.fc[i], num: true, html: r => r.fc[i] == null ? '<span class="muted">-</span>' : r.fc[i] });
  mountTable($('#fcTable'), 'fc', [
    { label: '품목', get: r => r.name },
    { label: '최근 3개월 평균', get: r => Math.round((r.hist[9] + r.hist[10] + r.hist[11]) / 3 * 10) / 10, num: true },
    { label: `이번 달 실적(${S.today.slice(8)}일까지)`, get: r => r.mtd, num: true },
    { ...fcCol(0), label: '이번 달 예상' }, fcCol(1), fcCol(2), fcCol(3),
    { label: '계절성', get: r => r.fc[0] == null ? '이력 없음' : r.seasonal ? '반영' : '미반영(이력 부족)' },
  ], rows);
}

function chart(d, cur) {
  const W = 760, H = 280, L = 40, R = 18, T = 22, B = 32, n = 16;
  const all = [...d.hist, ...d.fc], max = Math.max(4, ...all) * 1.18;
  const x = i => L + i * (W - L - R) / (n - 1), y = v => T + (H - T - B) * (1 - v / max);
  const step = Math.max(1, Math.ceil(max / 4)), grid = [];
  for (let v = 0; v <= max; v += step) grid.push(v);
  const pts = (arr, off) => arr.map((v, i) => `${x(i + off).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="최근 12개월 실제 사용량과 이번 달부터 4개월 예상 사용량: ${d.fc.join(', ')}">
    <rect class="band" x="${x(11.5)}" y="${T}" width="${x(15) - x(11.5) + R}" height="${H - T - B}"/>
    ${grid.map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
    ${Array.from({ length: n }, (_, i) => `<text class="axis" x="${x(i)}" y="${H - 10}" text-anchor="middle">${mlabel(cur - 12 + i)}</text>`).join('')}
    <text class="axis" x="${x(13.5)}" y="${T - 7}" text-anchor="middle">예상</text>
    <polyline class="hist" points="${pts(d.hist, 0)}"/>
    <polyline class="fc" points="${pts([d.hist[11], ...d.fc], 11)}"/>
    ${d.hist.map((v, i) => `<circle class="dot-h" cx="${x(i)}" cy="${y(v)}" r="3.5"><title>${mlabel(cur - 12 + i)} 실제 ${v}</title></circle>`).join('')}
    ${d.fc.map((v, i) => `<circle class="dot-f" cx="${x(12 + i)}" cy="${y(v)}" r="4"><title>${mlabel(cur + i)} 예상 ${v}</title></circle>
      <text class="val" x="${x(12 + i)}" y="${y(v) - 9}" text-anchor="middle">${v}</text>`).join('')}
  </svg>`;
}

// ---------- 7. 설정 ----------
function viewSettings() {
  const st = S.settings, admin = S.me.role === 'admin';
  const num = (k, label) => `<label>${label}<input type="number" name="${k}" value="${st[k]}" min="0" style="width:120px"></label>`;
  const list = (kind, arr) => `<div class="table-wrap"><table><tbody>${arr.map(o => `<tr><td>${esc(o.name)} ${o.active ? '' : '<span class="badge b-none">사용 중지</span>'}</td>
    <td class="num"><button type="button" class="btn small" data-act="rename" data-kind="${kind}" data-id="${o.id}">이름 변경</button>
    <button type="button" class="btn small" data-act="toggle" data-kind="${kind}" data-id="${o.id}">${o.active ? '사용 중지' : '다시 사용'}</button></td></tr>`).join('')}</tbody></table></div>
    <p><button type="button" class="btn" data-act="add" data-kind="${kind}">${kind === 'items' ? '품목' : '사업장'} 추가</button></p>`;
  $('#main').innerHTML = `
    <div class="grid2">
      <section class="card"><h2>내 비밀번호 변경</h2><form id="pwForm" class="row">
        <label>현재 비밀번호<input name="current" type="password" autocomplete="current-password" required></label>
        <label>새 비밀번호 (6자 이상)<input name="new" type="password" autocomplete="new-password" minlength="6" required></label>
        <button class="btn primary">변경</button></form></section>
      <section class="card"><h2>엑셀로 재고 가져오기</h2>
        <p class="small-text muted">기존 재고 엑셀을 양식(사업장 · 품목 · 로트 · 유효기한 · 수량)에 맞춰 올리면 입고로 등록됩니다.
          ${admin ? '' : '본인 사업장 행만 등록할 수 있습니다.'} 한 행이라도 오류가 있으면 전체가 등록되지 않습니다.</p>
        <form id="importForm" class="row"><button type="button" class="btn" data-act="template">양식 내려받기</button>
          <input type="file" name="file" accept=".xlsx" required aria-label="엑셀 파일 선택"><button class="btn primary">가져오기</button></form></section>
    </div>
    ${admin ? `
    <section class="card"><h2>알림 · 적정 재고 기준값</h2><form id="setForm">
      <h3>유효기간 알림 단계 (만료까지 남은 일수)</h3>
      <div class="row" style="margin:8px 0 16px">${num('warn_days', '주의 · 노랑')}${num('alert_days', '경고 · 주황')}${num('urgent_days', '긴급 · 빨강')}</div>
      <h3>적정 재고량 계산</h3>
      <p class="small-text muted">적정 재고량 = 월평균 사용량 × (발주 소요기간 + 안전재고 기간) ÷ 30일</p>
      <div class="row" style="margin:8px 0 16px">${num('lead_days', '발주 소요기간(일)')}${num('safety_days', '안전재고 기간(일)')}${num('usage_window_months', '월평균 산정 기간(개월)')}
        ${num('min_history_months', '자동 계산 최소 이력(개월)')}${num('overstock_percent', '과잉 판정(적정 대비 %)')}</div>
      <button class="btn primary">기준값 저장</button></form></section>
    <div class="grid2">
      <section class="card"><h2>품목 관리</h2>${list('items', S.items)}</section>
      <section class="card"><h2>사업장 관리</h2>${list('sites', S.sites)}</section>
    </div>
    <section class="card"><h2>계정 관리</h2><div class="table-wrap"><table><thead><tr><th>아이디</th><th>이름</th><th>권한</th><th></th></tr></thead><tbody>
      ${S.users.map(u => `<tr><td>${esc(u.username)} ${u.active ? '' : '<span class="badge b-none">사용 중지</span>'}</td><td>${esc(u.name)}</td>
        <td>${u.role === 'admin' ? '관리자 (전체 등록·설정)' : esc(siteName(u.site_id)) + ' (본인 사업장 등록, 타 사업장 조회)'}</td>
        <td class="num"><button type="button" class="btn small" data-act="resetpw" data-id="${u.id}">비밀번호 재설정</button>
        <button type="button" class="btn small" data-act="toggleuser" data-id="${u.id}">${u.active ? '사용 중지' : '다시 사용'}</button></td></tr>`).join('')}
      </tbody></table></div><p><button type="button" class="btn" data-act="adduser">계정 추가</button></p></section>
    ${st.demo ? `<section class="card"><h2>예시 데이터 삭제</h2><p class="small-text">예시로 들어 있는 재고와 입출고 이력을 모두 지우고 빈 상태로 시작합니다.
      사업장·품목·계정·기준값은 그대로 남습니다. <b>되돌릴 수 없습니다.</b></p><button type="button" class="btn danger" data-act="resetdemo">예시 데이터 삭제</button></section>` : ''}` : ''}`;
}

// ---------- 이벤트 ----------
async function act(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); await refresh(); } catch (e) { fail(e); }
}

$('#nav').addEventListener('click', e => {
  const b = e.target.closest('[data-view]');
  if (b) { view = b.dataset.view; render(); window.scrollTo(0, 0); }
});
$('#fresh').addEventListener('click', () => { if (pending) { apply(pending); pending = null; } else refresh().catch(fail); });
$('#exportBtn').addEventListener('click', () => { if (S) XLSXLITE.download(`vaccine_stock_${S.today.replace(/-/g, '')}.xlsx`, XLSXLITE.exportState(S)); });
$('#logout').addEventListener('click', showLogin);

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target.elements;
  $('#loginErr').textContent = '';
  try {
    const r = await api('login', { password: f.password.value });
    localStorage.setItem('vtoken', r.token);
    view = 'dash';
    await refresh();
  } catch (err) { $('#loginErr').textContent = err.message; }
});

$('#main').addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('td.cell')) { e.preventDefault(); e.target.click(); }
});

$('#main').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.set) { const [a, b] = t.dataset.set.split('.'); ui[a][b] = t.value; render(); return; }
  if (t.form && t.form.id === 'txForm' && t.name) {
    ui.tx.form[t.name] = t.value;
    if ('redraw' in t.dataset || t.name === 'lot_id') drawTxForm();
  }
});
$('#main').addEventListener('input', e => {
  const t = e.target;
  if (t.form && t.form.id === 'txForm' && t.name) ui.tx.form[t.name] = t.value;
});

$('#main').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target, el = form.elements;
  if (form.id === 'txForm') {
    const f = ui.tx.form;
    const body = { type: f.type, site_id: Number(f.site_id), item_id: Number(f.item_id), qty: Number(f.qty), date: f.date, staff: f.staff, note: f.note };
    if (f.type === 'IN') Object.assign(body, { lot_no: f.lot_no, expiry: f.expiry });
    else Object.assign(body, { lot_id: Number(el.lot_id.value) });
    if (f.type === 'MOVE') body.to_site_id = Number(el.to_site_id.value);
    if (f.type === 'DISCARD') body.reason = el.reason.value;
    await act(async () => {
      await api('tx', body);
      Object.assign(f, { qty: '', lot_no: '', expiry: '', note: '', lot_id: '' });
    }, `${TYPE[f.type]} 등록 완료 · 재고에 반영되었습니다.`);
  } else if (form.id === 'txFilter') {
    ['from', 'to', 'site', 'item', 'type'].forEach(k => { ui.tx.filter[k] = el[k].value; });
    loadTx();
  } else if (form.id === 'pwForm') {
    try {
      await api('password', { current: el.current.value, new: el.new.value });
      showLogin(); toast('비밀번호를 바꿨습니다. 새 비밀번호로 다시 로그인하세요.');
    } catch (err) { fail(err); }
  } else if (form.id === 'importForm') {
    const file = el.file.files[0];
    if (!file) return;
    await act(async () => { const r = await api('import', { rows: await XLSXLITE.readImport(await file.arrayBuffer()) }); toast(`${r.count}건을 입고로 등록했습니다.`); });
  } else if (form.id === 'setForm') {
    const body = {};
    form.querySelectorAll('input').forEach(i => { body[i.name] = Number(i.value); });
    await act(() => api('settings', body), '기준값을 저장했습니다.');
  }
});

$('#main').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const d = b.dataset;
  switch (d.act) {
    case 'cell': ui.stock.sel = { site: Number(d.site), item: Number(d.item) }; ui.tables.lots = undefined; render(); break;
    case 'template': XLSXLITE.download('vaccine_import_template.xlsx', XLSXLITE.template()); break;
    case 'clearsel': ui.stock.sel = null; render(); break;
    case 'stage': ui.expiry.stage = d.stage; render(); break;
    case 'txtype': ui.tx.form.type = d.type; drawTxForm(); break;
    case 'gotx': {
      const l = S.lots.find(x => x.id === Number(d.lot));
      if (!l) break;
      ui.tx.form = { ...ui.tx.form, type: d.type, site_id: l.site_id, item_id: l.item_id, lot_id: l.id, to_site_id: d.to || '',
        qty: d.qty || (d.type === 'DISCARD' ? l.qty : ''), reason: d.type === 'DISCARD' ? '유효기간 만료' : '' };
      view = 'tx'; render(); window.scrollTo(0, 0);
      break;
    }
    case 'adjust': {
      const l = S.lots.find(x => x.id === Number(d.lot));
      if (!l) break;
      const v = await openForm(`수량 수정 · ${siteName(l.site_id)} ${itemName(l.item_id)}`, [
        { type: 'note', text: `로트 ${l.lot_no} · 유효기한 ${l.expiry} · 현재 ${l.qty}개. 실제로 세어 본 수량을 넣으세요. 입출고 이력에 '조정'으로 남고, 사용량 통계에는 들어가지 않습니다.` },
        { name: 'new_qty', label: '실제 수량', type: 'number', value: l.qty, required: true },
        { name: 'staff', label: '담당자' }, { name: 'note', label: '사유 · 비고' }]);
      if (v) await act(() => api('tx', { type: 'ADJUST', site_id: l.site_id, lot_id: l.id, new_qty: Number(v.new_qty), staff: v.staff, note: v.note }),
        '수량을 수정했습니다.');
      break;
    }
    case 'manual': {
      const p = S.plan.find(x => x.site_id === Number(d.site) && x.item_id === Number(d.item));
      const v = await openForm(`적정 재고량 수동 설정 · ${siteName(p.site_id)} ${itemName(p.item_id)}`, [
        { type: 'note', text: `자동 계산값: ${p.basis === 'none' && p.manual == null ? '이력 부족으로 없음' : `월평균 ${p.avg} 기준`}. 비워서 저장하면 수동값을 지웁니다.` },
        { name: 'qty', label: '적정 재고량(수동)', type: 'number', value: p.manual ?? '' },
        { name: 'force', label: '사용 이력이 충분해도 항상 이 값 사용', type: 'checkbox', value: p.force },
      ]);
      if (v) await act(() => api('optimal', { site_id: p.site_id, item_id: p.item_id, qty: v.qty === '' ? null : Number(v.qty), force: v.force }), '저장했습니다.');
      break;
    }
    case 'rename': case 'add': {
      const o = d.id ? S[d.kind].find(x => x.id === Number(d.id)) : null;
      const what = d.kind === 'items' ? '품목' : '사업장';
      const v = await openForm(o ? `${what} 이름 변경` : `${what} 추가`, [{ name: 'name', label: '이름', value: o ? o.name : '', required: true },
        ...(!o && d.kind === 'sites' ? [{ type: 'note', text: '추가한 뒤 [계정 추가]로 이 사업장의 로그인 계정을 만드세요.' }] : [])]);
      if (v) await act(() => api(d.kind, { id: o ? o.id : undefined, name: v.name, active: o ? !!o.active : true }), '저장했습니다.');
      break;
    }
    case 'toggle': {
      const o = S[d.kind].find(x => x.id === Number(d.id));
      await act(() => api(d.kind, { id: o.id, name: o.name, active: !o.active }), o.active ? '사용 중지했습니다. 기존 이력은 유지됩니다.' : '다시 사용합니다.');
      break;
    }
    case 'resetpw': {
      const v = await openForm('비밀번호 재설정', [{ name: 'password', label: '새 비밀번호 (6자 이상)', type: 'password', required: true }]);
      if (v) await act(() => api('users_update', { id: Number(d.id), password: v.password }), '비밀번호를 재설정했습니다.');
      break;
    }
    case 'toggleuser': {
      const u = S.users.find(x => x.id === Number(d.id));
      await act(() => api('users_update', { id: u.id, active: !u.active }), '저장했습니다.');
      break;
    }
    case 'adduser': {
      const v = await openForm('계정 추가', [
        { name: 'username', label: '아이디 (영문·숫자)', required: true }, { name: 'name', label: '이름', required: true },
        { name: 'site_id', label: '소속', type: 'select', options: [{ id: 'admin', name: '관리자 (전체)' }, ...S.sites], value: (S.sites[0] || {}).id },
        { name: 'password', label: '비밀번호 (6자 이상)', type: 'password', required: true }]);
      if (v) await act(() => api('users', v.site_id === 'admin' ? { ...v, role: 'admin', site_id: null } : { ...v, role: 'site', site_id: Number(v.site_id) }), '계정을 추가했습니다.');
      break;
    }
    case 'resetdemo': {
      const v = await openForm('예시 데이터 삭제', [{ type: 'note', text: '예시 재고와 입출고 이력을 모두 삭제합니다. 되돌릴 수 없습니다.' }], '삭제');
      if (v) await act(() => api('reset_demo', {}), '예시 데이터를 삭제했습니다.');
      break;
    }
  }
});

// 시작
if (!window.CONFIG || !/^https:\/\/script\.google\.com\//.test(CONFIG.apiUrl || '')) {
  $('#login').hidden = false;
  $('#loginForm').innerHTML = '<h1>설정이 필요합니다</h1><p>config.js 파일의 apiUrl 에 구글 Apps Script 웹 앱 주소(https://script.google.com/macros/s/.../exec)를 넣어 주세요.</p>';
} else if (localStorage.getItem('vtoken')) {
  refresh().catch(() => {});
} else {
  showLogin();
}
