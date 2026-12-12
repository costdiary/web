/* 운영자(ADMIN_EMAILS)만 보는 화면 — 운영자에게만 전체 메뉴의 '운영자' 묶음으로 보인다.
   권한 자체는 서버(deps.current_admin)가 막으므로, 여긴 화면만 그린다. */
import { h, api, icon, toast, errMsg, segGroup, confirmDialog, openDialog } from './core.js';
import { CATEGORIES } from './feedback.js';
import { emptyBlock } from './ui.js';

const KIND_LABEL = { invoice: '거래명세서', recipe: '요리 사진' };
const STATUS_LABEL = { ok: '성공', demo: '데모(API 키 없음)', error: '실패' };
const STATUS_COLOR = { ok: 'var(--blue)', demo: 'var(--ink-2)', error: 'var(--red)' };

/* 서버는 시각을 UTC(끝에 Z)로 저장한다. 운영 현황의 날짜별 숫자와 클릭 기록이 한국 시간이라,
   여기서도 한국 시간으로 바꿔 보여 준다(안 바꾸면 가입 시각이 9시간 이르게 보여 기록과 안 맞아 보임). */
function fmt(ts) {
  const s = ts || '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/.test(s)) {
    const k = new Date(new Date(s).getTime() + 9 * 3600e3).toISOString();
    return `${k.slice(0, 10)} ${k.slice(11, 16)}`;
  }
  return s.slice(0, 16).replace('T', ' ');
}

function statusBadge(status) {
  return h('span', { style: `color:${STATUS_COLOR[status] || 'inherit'};font-weight:700` }, STATUS_LABEL[status] || status);
}

function filterBar(state, onChange) {
  const kindSel = h('select', { class: 'select' },
    h('option', { value: '' }, '전체 종류'),
    h('option', { value: 'invoice' }, '거래명세서'),
    h('option', { value: 'recipe' }, '요리 사진'));
  kindSel.value = state.kind;
  const statusSel = h('select', { class: 'select' },
    h('option', { value: '' }, '전체 상태'),
    h('option', { value: 'ok' }, '성공'),
    h('option', { value: 'demo' }, '데모(API 키 없음)'),
    h('option', { value: 'error' }, '실패'));
  statusSel.value = state.status;
  kindSel.addEventListener('change', () => { state.kind = kindSel.value; onChange(); });
  statusSel.addEventListener('change', () => { state.status = statusSel.value; onChange(); });
  return h('div', { class: 'two' }, kindSel, statusSel);
}

function row(item) {
  return h('li', null, h('a', { class: 'row', href: `#/admin/ocr/${item.id}` },
    h('div', { class: 'row-main' },
      h('div', { class: 'row-title' }, `${KIND_LABEL[item.kind] || item.kind} · `, statusBadge(item.status)),
      h('div', { class: 'row-sub' }, [item.store_name || item.email, item.summary].filter(Boolean).join(' · ') || '(요약 없음)')),
    h('div', { class: 'row-end xs muted' }, fmt(item.created_at))));
}

export async function renderOcrLogs(box) {
  box.append(adminNav('#/admin/ocr'), h('div', { class: 'page-h' }, h('h1', null, 'OCR 인식 로그')));
  box.append(h('p', { class: 'hint' },
    '사장님이 올린 거래명세서·요리 사진을 Claude가 어떻게 읽었는지(또는 왜 실패했는지) 확인합니다. ',
    h('b', null, '데모'), ' 상태가 계속 보이면 운영 서버에 ANTHROPIC_API_KEY가 빠져 있다는 뜻입니다.'));

  const state = { kind: '', status: '' };
  const listBox = h('div');
  box.append(h('section', { class: 'sheet' }, filterBar(state, load), listBox));

  async function load() {
    listBox.replaceChildren(h('div', { class: 'skel' }));
    const qs = new URLSearchParams();
    if (state.kind) qs.set('kind', state.kind);
    if (state.status) qs.set('status', state.status);
    let res;
    try { res = await api(`/api/admin/ocr-logs?${qs}`); } catch (e) { toast(errMsg(e), 'err'); return; }
    if (!res.items.length) {
      listBox.replaceChildren(emptyBlock({ title: '로그가 없습니다', text: '조건에 맞는 인식 시도가 아직 없습니다.' }));
      return;
    }
    listBox.replaceChildren(h('ul', { class: 'rows' }, res.items.map(row)));
  }
  load();
}

export async function renderOcrLog(box, id) {
  box.append(h('div', { class: 'page-h' },
    h('a', { class: 'btn ghost sm', href: '#/admin/ocr' }, icon('back', 18), '목록'),
    h('h1', null, '인식 로그 상세')));
  const body = h('div');
  box.append(h('section', { class: 'sheet' }, body));

  let log;
  try {
    log = await api(`/api/admin/ocr-logs/${id}`);
  } catch (e) {
    toast(errMsg(e), 'err');
    body.replaceChildren(emptyBlock({ title: '불러오지 못했습니다', text: errMsg(e) }));
    return;
  }

  body.append(
    h('dl', { class: 'ledger' },
      h('div', null, h('dt', null, '사용자'), h('dd', null, log.store_name || log.email || '(알 수 없음)')),
      h('div', null, h('dt', null, '종류'), h('dd', null, KIND_LABEL[log.kind] || log.kind)),
      h('div', null, h('dt', null, '상태'), h('dd', null, statusBadge(log.status))),
      h('div', null, h('dt', null, '시각'), h('dd', null, fmt(log.created_at)))));

  if (log.error_text) body.append(h('p', { class: 'hint' }, `오류: ${log.error_text}`));

  body.append(log.image_data_url
    ? h('img', { src: log.image_data_url, alt: '업로드한 사진', style: 'max-width:100%;border-radius:8px;margin:14px 0;display:block' })
    : h('p', { class: 'muted' }, '이 로그에는 사진이 저장되어 있지 않습니다.'));

  if (log.result) {
    body.append(h('pre', {
      style: 'white-space:pre-wrap;word-break:break-all;background:#f7f8fa;border-radius:8px;padding:12px;font-size:0.8125rem;overflow:auto',
    }, JSON.stringify(log.result, null, 2)));
  }
}

/* ---------------------------------------------------------------- 운영 현황: 가입자·방문자 수(#/admin/stats) */

const METHOD_LABEL = { email: '이메일', kakao: '카카오', naver: '네이버', google: '구글' };
const nf = new Intl.NumberFormat('ko-KR');
const md = (day) => `${Number(day.slice(5, 7))}.${Number(day.slice(8, 10))}`;

function tile(label, value, unit, sub) {
  return h('div', { class: 'ad-tile' },
    h('p', { class: 'kpi-label' }, label),
    h('p', { class: 'ad-num' }, nf.format(value), h('span', { class: 'u' }, unit)),
    sub ? h('p', { class: 'ad-sub' }, sub) : null);
}

/* 한 가지 숫자만 보여 주는 날짜별 막대(한 축, 한 색). 막대에 손을 올리면 그날 숫자가 뜬다. */
function dayBars(title, series, key, unit) {
  const max = Math.max(1, ...series.map((d) => d[key]));
  const tip = h('div', { class: 'ad-tip', hidden: true });
  const bars = series.map((d, i) => {
    const pct = (d[key] / max) * 100;
    const label = `${md(d.day)} · ${nf.format(d[key])}${unit}`;
    const col = h('div', { class: 'ad-col', tabindex: '0', 'aria-label': label },
      h('span', { class: 'ad-bar', style: `height:${d[key] ? Math.max(pct, 2) : 0}%` }));
    const show = () => { tip.textContent = label; tip.hidden = false; tip.style.left = `${Math.min(90, Math.max(10, ((i + 0.5) / series.length) * 100))}%`; };
    col.addEventListener('mouseenter', show);
    col.addEventListener('focus', show);
    col.addEventListener('mouseleave', () => { tip.hidden = true; });
    col.addEventListener('blur', () => { tip.hidden = true; });
    return col;
  });
  const total = series.reduce((s, d) => s + d[key], 0);
  return h('section', { class: 'sheet' },
    h('div', { class: 'sheet-h' }, h('h2', null, title), h('span', { class: 'sub' }, `${series.length}일 합계 ${nf.format(total)}${unit} · 가장 많은 날 ${nf.format(max === 1 && !total ? 0 : max)}${unit}`)),
    h('div', { class: 'ad-chart' }, tip, h('div', { class: 'ad-cols' }, bars)),
    h('div', { class: 'ad-axis' }, h('span', null, md(series[0].day)), h('span', null, '오늘')));
}

/* 날짜별 순 방문자 표. 막대는 손을 올려야 숫자가 보이니, 하루하루 숫자를 그대로 읽을 수 있게 표로도 둔다.
   최근 날짜가 위. 세기 시작한 날(tracking_since) 전 날짜는 빈 0이라 뺀다. 처음엔 14일만, 버튼으로 전부. */
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
function dayTable(series, since) {
  const rows = series.filter((d) => !since || d.day >= since).slice().reverse();
  const wrap = h('div', { class: 'ad-tbl-wrap' });
  const SHORT = 14;
  let all = false;
  const more = rows.length > SHORT ? h('button', { class: 'btn sm ghost', type: 'button', style: 'margin-top:10px' }) : null;
  function draw() {
    const shown = all ? rows : rows.slice(0, SHORT);
    wrap.replaceChildren(h('table', { class: 'tbl ad-day-tbl' },
      h('thead', null, h('tr', null,
        h('th', { scope: 'col' }, '날짜'),
        h('th', { scope: 'col', class: 'num' }, '방문자'),
        h('th', { scope: 'col', class: 'num' }, '다시 온'),
        h('th', { scope: 'col', class: 'num' }, '로그인'),
        h('th', { scope: 'col', class: 'num' }, '열림'),
        h('th', { scope: 'col', class: 'num' }, '가입'))),
      h('tbody', null, shown.map((d) => {
        const wd = WEEKDAY[new Date(`${d.day}T12:00:00Z`).getUTCDay()];
        return h('tr', null,
          h('td', null, `${md(d.day)} (${wd})`),
          h('td', { class: 'num' }, h('b', null, nf.format(d.visitors))),
          h('td', { class: 'num' }, d.returning == null ? '–' : nf.format(d.returning)),
          h('td', { class: 'num' }, nf.format(d.member_visitors)),
          h('td', { class: 'num' }, nf.format(d.views)),
          h('td', { class: 'num' }, nf.format(d.signups)));
      }))));
    if (more) more.textContent = all ? '최근 14일만 보기' : `${rows.length}일 전부 보기`;
  }
  if (more) more.addEventListener('click', () => { all = !all; draw(); });
  draw();
  return h('section', { class: 'sheet' },
    h('div', { class: 'sheet-h' }, h('h2', null, '하루하루 순 방문자'), h('span', { class: 'sub' }, '최근 날짜가 위')),
    rows.length ? wrap : h('p', { class: 'muted' }, '아직 기록이 없어요.'),
    rows.length ? more : null,
    h('p', { class: 'hint', style: 'margin-top:10px' },
      '방문자: 그날 한 번이라도 들어온 사람 수(같은 사람이 여러 번 열어도 1명). ',
      '다시 온: 그중 최근 30일 안에 전에도 왔던 사람. 열림: 화면을 연 횟수 전부.'));
}

/* 여러 날에 걸쳐 같은 사람은 한 번만 센 '실제 방문자'. 기록은 31일만 남으니 30일까지만. */
function peopleTile(days, v) {
  const p = days <= 7 ? v.people_7 : v.people_30;
  const label = `최근 ${p ? p.days : Math.min(days, 30)}일 실제 방문자`;
  if (!p || !v.people_since) return tile(label, 0, '명', '이 버전을 올린 날부터 세요');
  const since = v.people_since.replace(/-/g, '.');
  const sub = [
    `이틀 이상 온 사람 ${nf.format(p.returning)}명`,
    `하루씩 더하면 ${nf.format(p.days === 7 ? v.week : v.period30)}명`,
    days > 30 ? '30일까지만 셀 수 있어요' : null,
    `${since}부터`,
  ].filter(Boolean).join(' · ');
  return tile(label, p.people, '명', sub);
}

export async function renderStats(box) {
  box.append(adminNav('#/admin/stats'), h('div', { class: 'page-h' }, h('h1', null, '운영 현황')));
  let period = 30;
  const body = h('div', { class: 'stack' });
  const seg = segGroup('기간', [[7, '7일'], [30, '30일'], [90, '90일']], period, (d) => { period = d; load(); });
  box.append(h('div', { class: 'sheet-tools', style: 'margin:0 0 14px' }, seg), body);

  async function load() {
    body.replaceChildren(h('div', { class: 'skel' }));
    let s;
    try { s = await api(`/api/admin/stats?days=${period}`); } catch (e) {
      body.replaceChildren(emptyBlock({ title: '불러오지 못했습니다', text: errMsg(e) }));
      return;
    }
    const { signups: sg, visits: v } = s;
    const methods = Object.entries(sg.by_method).sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${METHOD_LABEL[k] || k} ${n}`).join(' · ');
    body.replaceChildren(...[
      s.feedback_new ? h('a', { class: 'sheet ad-fb-alert', href: '#/admin/feedback' },
        icon('chat', 20), h('span', null, h('b', null, `새 개선사항 요청 ${nf.format(s.feedback_new)}건`), '이 들어와 있어요.'), icon('chevron', 18)) : null,
      h('section', { class: 'sheet' },
        h('div', { class: 'ad-tiles' },
          tile('전체 가입자', sg.total, '명', `오늘 +${sg.today} · 7일 +${sg.week}${sg.internal ? ` · 운영자·시험 계정 ${sg.internal}개 뺌` : ''}`),
          tile(`최근 ${s.days}일 가입`, sg.period, '명', methods || '아직 없음'),
          tile('오늘 순 방문자', v.today, '명', `화면 열림 ${nf.format(v.today_views)}회`),
          peopleTile(s.days, v),
          s.mail ? tile('최근 24시간 보낸 메일', s.mail.day, '통', `한도 ${nf.format(s.mail.day_limit)}통 · 가입 인증은 ${nf.format(s.mail.signup_cap)}통까지`) : null),
        h('p', { class: 'hint', style: 'margin-top:12px' },
          v.tracking_since
            ? `방문자는 ${v.tracking_since.replace(/-/g, '.')}부터 세고 있어요. 그 전 날짜는 0으로 보입니다. `
            : '방문자 세기는 이 버전을 올린 뒤부터 시작돼요. 아직 기록이 없습니다. ',
          '같은 날 같은 사람은 한 명으로 세고, 검색엔진·AI 로봇은 빼요. ',
          '여러 날에 걸친 같은 사람은 IP와 브라우저 정보를 되돌릴 수 없게 섞은 값으로 알아보고, 그 값은 31일 뒤 지워요(IP 원문은 남기지 않음). ',
          '같은 휴대폰도 와이파이↔LTE처럼 IP가 바뀌면 다른 사람으로 잡혀서 대략적인 숫자예요. 쿠키나 외부 분석 도구는 쓰지 않아요.')),
      funnelBlock(s),
      dayBars('날짜별 순 방문자', s.series, 'visitors', '명'),
      dayTable(s.series, v.tracking_since),
      dayBars('날짜별 가입', s.series, 'signups', '명'),
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '어디서 와서 가입했나요'), h('span', { class: 'sub' }, `최근 ${s.days}일 가입 기준`)),
        (s.signup_sources || []).length
          ? h('ul', { class: 'rows' }, s.signup_sources.map((r) => h('li', null, h('div', { class: 'row' },
            h('div', { class: 'row-main' }, h('span', { class: 'row-title' }, r.label),
              h('div', { class: 'row-sub' }, `그중 식자재까지 넣은 사람 ${nf.format(r.used)}명`)),
            h('div', { class: 'row-end' }, `${nf.format(r.signups)}명`)))))
          : h('p', { class: 'muted' }, '아직 이 기간에 가입한 사람이 없어요.'),
        h('p', { class: 'hint', style: 'margin-top:10px' },
          '처음 들어온 곳을 30일 동안 기억했다가 가입할 때 함께 저장해요. 다른 날 다시 와서 가입해도 처음 경로로 잡혀요. ',
          '"기록 전 가입"은 이 기능을 올리기 전에 가입한 계정이에요. 카카오톡 같은 앱 안에서 누른 링크는 경로가 안 넘어와 직접 입력으로 잡힐 수 있으니, 링크 끝에 ?utm_source=threads 처럼 붙여 주세요.')),
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '어디서 왔나요'), h('span', { class: 'sub' }, `최근 ${s.days}일 방문자 기준`)),
        s.sources.length
          ? h('ul', { class: 'rows' }, s.sources.map((r) => h('li', null, h('div', { class: 'row' },
            h('div', { class: 'row-main' }, h('span', { class: 'row-title' }, r.source || '직접 방문(주소 입력·즐겨찾기·앱)')),
            h('div', { class: 'row-end' }, `${nf.format(r.visitors)}명`)))))
          : h('p', { class: 'muted' }, '아직 기록이 없어요.'),
        h('p', { class: 'hint', style: 'margin-top:10px' }, '홍보 글에 링크를 걸 때 주소 끝에 ?utm_source=instagram 처럼 붙이면 여기서 따로 셀 수 있어요.')),

    ].filter(Boolean));
  }
  load();
}


/* 운영자 화면 위쪽의 묶음 이동 */
const ADMIN_TABS = [['#/admin/stats', '운영 현황'], ['#/admin/journey', '가입 전 이탈'], ['#/admin/activity', '로그인 후 클릭'], ['#/admin/feedback', '개선 요청'], ['#/admin/users', '사장님 계정'], ['#/admin/db', 'DB 보기'], ['#/admin/ocr', 'OCR 로그'], ['#/admin/coupang', '쿠팡 링크']];
function adminNav(cur) {
  return h('nav', { class: 'seg ad-nav', 'aria-label': '운영자 화면' }, ADMIN_TABS.map(([href, label]) =>
    h('a', { class: `btn sm${href === cur ? '' : ' ghost'}`, href, 'aria-current': href === cur ? 'page' : null }, label)));
}

/* 가입 → 실제 사용 퍼널(실제 계정 기준). 막대 길이는 가입자 대비, 오른쪽 %는 바로 위 단계 대비.
   방문자는 가입자보다 수십 배 많아 같은 막대에 두면 아래 단계가 안 보이므로 위에 한 줄로만 적는다. */
function funnelBlock(s) {
  const all = s.funnel || [];
  const visitors = all.find((x) => x.key === 'visitors')?.count || 0;
  const steps = all.filter((x) => x.key !== 'visitors');
  const top = Math.max(1, steps[0]?.count || 0);
  return h('section', { class: 'sheet' },
    h('div', { class: 'sheet-h' }, h('h2', null, '가입 후 실제로 쓰는지'), h('span', { class: 'sub' }, `최근 ${s.days}일 가입한 계정 기준`)),
    h('p', { class: 'ad-sub', style: 'margin-bottom:10px' }, visitors
      ? `방문자 ${nf.format(visitors)}명 중 ${nf.format(steps[0]?.count || 0)}명 가입 (${((steps[0]?.count || 0) / visitors * 100).toFixed(1)}%)`
      : '방문자 기록이 쌓이면 가입률도 여기 보여요.'),
    h('ol', { class: 'ad-funnel' }, steps.map((st, i) => {
      const prev = i ? steps[i - 1].count : null;
      const rate = prev ? `${Math.round((st.count / prev) * 100)}%` : '';
      return h('li', null,
        h('div', { class: 'ad-f-top' }, h('span', null, st.label), h('b', null, `${nf.format(st.count)}명`), h('span', { class: 'ad-f-rate' }, rate)),
        h('div', { class: 'ad-f-track' }, h('span', { class: 'ad-f-bar', style: `width:${st.count ? Math.max((st.count / top) * 100, 1.5) : 0}%` })));
    })),
    h('p', { class: 'hint', style: 'margin-top:10px' }, '오른쪽 %는 바로 윗단계에서 몇 %가 넘어왔는지예요. 예시 데이터로 시작한 계정도 식자재·메뉴가 있는 것으로 잡혀요. 가입하기 전에 어디서 나갔는지는 ', h('a', { href: '#/admin/journey' }, '가입 전 이탈'), '에서 봐요.'));
}

/* ---------------------------------------------------------------- 개선사항 요청(#/admin/feedback) */

const FB_CAT = Object.fromEntries(CATEGORIES);
const FB_CAT_SHORT = { idea: '기능 제안', inconvenience: '불편한 점', bug: '오류', other: '기타' };
const FB_STATUS = { new: '새 요청', seen: '확인함', done: '반영함' };

function fbCard(item, onChanged) {
  const pill = h('span', { class: `ad-pill is-${item.status}` }, FB_STATUS[item.status]);
  const note = h('textarea', { class: 'textarea', rows: 2, maxLength: 1000, placeholder: '운영자 메모(나만 봐요). 예: 12월 업데이트에 넣기',
    'aria-label': '운영자 메모' });
  note.value = item.admin_note || '';
  async function save(fields, okMsg) {
    try {
      const r = await api(`/api/admin/feedback/${item.id}`, { method: 'PATCH', body: fields });
      Object.assign(item, r);
      if (okMsg) toast(okMsg);
      if (fields.status) onChanged(); // 메모만 바꿨으면 목록을 다시 그리지 않는다
    } catch (e) { toast(errMsg(e), 'err'); }
  }
  note.addEventListener('change', () => save({ admin_note: note.value }, '메모를 저장했어요.'));
  const who = item.user_id
    ? h('a', { href: `#/admin/users/${item.user_id}` }, item.store_name || item.email || `계정 ${item.user_id}`)
    : h('span', null, item.email ? `${item.email}(탈퇴)` : '로그인 안 한 방문자');
  const btn = (status, label) => (item.status === status ? null
    : h('button', { class: 'btn ghost sm', type: 'button', onclick: () => save({ status }, `${FB_STATUS[status]}(으)로 옮겼어요.`) }, label));
  return h('li', { class: 'ad-fb' },
    h('div', { class: 'ad-fb-top' },
      h('b', null, FB_CAT_SHORT[item.category] || item.category), pill,
      h('span', { class: 'xs muted', style: 'margin-left:auto' }, fmt(item.created_at))),
    h('p', { class: 'ad-fb-msg', title: FB_CAT[item.category] || '' }, item.message),
    h('p', { class: 'row-sub' }, who,
      item.contact ? ` · 연락처 ${item.contact}` : (item.user_id && item.email ? ` · ${item.email}` : ''),
      item.page ? ` · ${item.page === 'landing' ? '첫 화면에서' : '앱에서'} 보냄` : ''),
    note,
    h('div', { class: 'btn-row' }, btn('seen', '확인함'), btn('done', '반영함'), btn('new', '새 요청으로 되돌리기')));
}

export async function renderFeedback(box) {
  box.append(adminNav('#/admin/feedback'), h('div', { class: 'page-h' }, h('h1', null, '개선사항 요청')));
  box.append(h('p', { class: 'hint' }, '첫 화면과 앱의 "개선사항 요청"으로 들어온 내용이에요. 읽었으면 확인함, 업데이트에 넣었으면 반영함으로 옮겨 두세요.'));
  let status = 'new';
  const seg = segGroup('상태', [['new', '새 요청'], ['seen', '확인함'], ['done', '반영함'], ['', '전체']], status, (v) => { status = v; offset = 0; load(true); });
  const info = h('p', { class: 'hint' });
  const list = h('ul', { class: 'rows ad-fb-list' });
  const more = h('button', { class: 'btn ghost sm', type: 'button', hidden: true }, '더 보기');
  const legacy = h('p', { class: 'hint', hidden: true });
  box.append(h('div', { class: 'sheet-tools', style: 'margin:0 0 14px' }, seg), h('section', { class: 'sheet' }, info, list, more), legacy);
  let offset = 0;
  async function load(reset) {
    if (reset) list.replaceChildren(h('li', null, h('div', { class: 'skel' })));
    let r;
    try { r = await api(`/api/admin/feedback?${new URLSearchParams({ status, offset, limit: 50 })}`); } catch (e) {
      list.replaceChildren(h('li', null, emptyBlock({ title: '불러오지 못했습니다', text: errMsg(e) }))); return;
    }
    if (reset) list.replaceChildren();
    const c = r.counts;
    info.textContent = `새 요청 ${c.new}건 · 확인함 ${c.seen}건 · 반영함 ${c.done}건`;
    if (!r.total) {
      list.replaceChildren(h('li', null, emptyBlock({ title: status === 'new' ? '새 요청이 없어요' : '아직 없어요',
        text: status === 'new' ? '들어온 요청을 모두 확인했어요.' : '이 상태의 요청이 없어요.' })));
    } else {
      // 상태를 바꾸면 지금 보고 있는 목록(예: 새 요청)에서 빠져야 하므로 처음부터 다시 불러온다
      list.append(...r.items.map((it) => fbCard(it, () => load(true))));
    }
    offset = (reset ? 0 : offset) + r.items.length;
    more.hidden = offset >= r.total;
    legacy.hidden = !r.legacy_leads;
    legacy.replaceChildren('예전 도입 문의 ', h('b', null, `${r.legacy_leads}건`), '은 ', h('a', { href: '#/admin/db/leads' }, 'DB 보기의 leads 표'), '에 그대로 있어요.');
  }
  more.addEventListener('click', () => load(false));
  load(true);
}

/* ---------------------------------------------------------------- 사장님 계정 */

const PROVIDER = { kakao: '카카오', naver: '네이버', google: '구글' };

export async function renderUsers(box) {
  box.append(adminNav('#/admin/users'), h('div', { class: 'page-h' }, h('h1', null, '사장님 계정')));
  const q = h('input', { class: 'input', type: 'search', placeholder: '이메일이나 가게 이름으로 찾기', 'aria-label': '계정 찾기' });
  const info = h('p', { class: 'hint' });
  const list = h('div');
  const more = h('button', { class: 'btn ghost sm', type: 'button', hidden: true }, '더 보기');
  box.append(h('section', { class: 'sheet' }, q, info, list, more));
  let offset = 0;
  let timer;
  async function load(reset) {
    if (reset) { offset = 0; list.replaceChildren(h('div', { class: 'skel' })); }
    let res;
    try { res = await api(`/api/admin/users?${new URLSearchParams({ q: q.value, offset, limit: 50 })}`); } catch (e) { toast(errMsg(e), 'err'); return; }
    if (reset) list.replaceChildren();
    info.textContent = `${nf.format(res.total)}명`;
    if (!res.total) { list.replaceChildren(emptyBlock({ title: '찾는 계정이 없어요', text: '이메일이나 가게 이름의 일부만 넣어도 찾아요.' })); more.hidden = true; return; }
    list.append(h('ul', { class: 'rows' }, res.items.map((u) => h('li', null, h('a', { class: 'row', href: `#/admin/users/${u.id}` },
      h('div', { class: 'row-main' },
        h('div', { class: 'row-title' }, u.store_name || '(가게 이름 없음)', h('span', { class: 'xs muted' }, ` · ${u.email}`)),
        h('div', { class: 'row-sub' }, [u.internal ? '운영자·시험 계정(숫자에서 뺌)' : null, `가입 ${fmt(u.created_at).slice(0, 10)}`, PROVIDER[u.provider] || '이메일', `식자재 ${u.ingredients}`, `메뉴 ${u.menus}`, `명세서 ${u.invoices}`,
          u.last_login ? `최근 로그인 ${fmt(u.last_login).slice(0, 10)}` : null,
          u.last_active ? `최근 활동 ${fmt(u.last_active).slice(0, 10)}` : null].filter(Boolean).join(' · '))),
      h('div', { class: 'row-end' }, icon('chevron', 18)))))));
    offset += res.items.length;
    more.hidden = offset >= res.total;
  }
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load(true), 250); });
  more.addEventListener('click', () => load(false));
  load(true);
}

const COUNT_LABEL = { ingredients: '식자재', menus: '메뉴', invoices: '명세서', preps: '미리 만든 재료', daily_sales: '매출 입력일', staff: '직원', ocr_logs: '사진 인식', donations: '후원' };

export async function renderUser(box, id) {
  box.append(adminNav('#/admin/users'), h('div', { class: 'page-h' },
    h('a', { class: 'btn ghost sm', href: '#/admin/users' }, icon('back', 18), '목록'), h('h1', null, '계정 상세')));
  const body = h('div', { class: 'stack' });
  box.append(body);
  let u;
  try { u = await api(`/api/admin/users/${id}`); } catch (e) { body.replaceChildren(emptyBlock({ title: '불러오지 못했습니다', text: errMsg(e) })); return; }

  async function tempPw() {
    if (!await confirmDialog({ title: '임시 비밀번호 발급', message: `${u.email} 계정의 비밀번호를 임시 비밀번호로 바꾸고, 모든 기기에서 로그아웃시킵니다. 본인 확인을 한 뒤에만 하세요.`, confirmText: '발급', danger: true })) return;
    try {
      const r = await api(`/api/admin/users/${id}/temp-password`, { method: 'POST' });
      openDialog({ title: '임시 비밀번호', content: h('div', { class: 'stack' },
        h('p', null, `${r.email}`), h('p', { class: 'ad-num', style: 'user-select:all;font-size:1.5rem' }, r.temp_password),
        h('p', { class: 'hint' }, '사장님께 전달하고, 로그인한 뒤 설정에서 바꾸도록 안내해 주세요. 이 창을 닫으면 다시 볼 수 없어요.')) });
    } catch (e) { toast(errMsg(e), 'err'); }
  }
  async function logoutAll() {
    if (!await confirmDialog({ title: '모든 기기에서 로그아웃', message: '이 계정의 로그인을 모두 끊습니다. 계정을 도난당한 것 같을 때 씁니다.', confirmText: '로그아웃시키기' })) return;
    try { const r = await api(`/api/admin/users/${id}/logout-all`, { method: 'POST' }); toast(`로그인 ${r.ended}개를 끊었어요.`); } catch (e) { toast(errMsg(e), 'err'); }
  }

  body.append(
    h('section', { class: 'sheet' },
      h('div', { class: 'sheet-h' }, h('h2', null, u.store_name || '(가게 이름 없음)'), h('span', { class: 'sub' }, u.email)),
      h('dl', { class: 'ledger' },
        h('div', null, h('dt', null, '가입'), h('dd', null, fmt(u.created_at))),
        h('div', null, h('dt', null, '가입 방법'), h('dd', null, u.providers.map((p) => PROVIDER[p] || p).join(', ') || '이메일')),
        h('div', null, h('dt', null, '마지막 로그인'), h('dd', null, fmt(u.last_login) || '로그아웃 상태')),
        h('div', null, h('dt', null, '마지막 활동'), h('dd', null, fmt(u.last_active) || '기록 없음'))),
      h('p', { class: 'hint', style: 'margin-top:8px' }, '시각은 모두 한국 시간이에요. 마지막 로그인은 로그인한 때라, 로그인해 둔 채 며칠 쓰면 마지막 활동이 더 늦을 수 있어요.'),
      h('p', { class: 'hint', style: 'margin-top:12px' }, u.identity_verified_at ? `본인인증 ${fmt(u.identity_verified_at)}` : '본인인증 안 함',
        ` · 지금 로그인된 기기 ${u.active_sessions}개`)),
    h('section', { class: 'sheet' },
      h('div', { class: 'sheet-h' }, h('h2', null, '쓴 만큼')),
      h('div', { class: 'ad-tiles ad-tiles-sm' }, Object.entries(u.counts).map(([k, n]) => tile(COUNT_LABEL[k] || k, n, '')))),
    h('section', { class: 'sheet' },
      h('div', { class: 'sheet-h' }, h('h2', null, '관리')),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn ghost', type: 'button', onclick: tempPw }, '임시 비밀번호 발급'),
        h('button', { class: 'btn ghost', type: 'button', onclick: logoutAll }, '모든 기기에서 로그아웃')),
      h('p', { class: 'hint', style: 'margin-top:10px' }, '계정 삭제는 사장님이 설정 화면에서 직접 하도록 두었어요(되돌릴 수 없어서).')),
    u.recent_events.length ? h('section', { class: 'sheet' },
      h('div', { class: 'sheet-h' }, h('h2', null, '최근 보안 기록')),
      h('ul', { class: 'rows' }, u.recent_events.map((e) => h('li', null, h('div', { class: 'row' },
        h('div', { class: 'row-main' }, h('span', { class: 'row-title' }, e.event), h('div', { class: 'row-sub' }, e.detail || '')),
        h('div', { class: 'row-end xs muted' }, fmt(e.at))))))) : '',
    await userActivitySection(id));
}

/* ---------------------------------------------------------------- DB 보기(읽기 전용) */

export async function renderTables(box) {
  box.append(adminNav('#/admin/db'), h('div', { class: 'page-h' }, h('h1', null, 'DB 보기')));
  box.append(h('p', { class: 'hint' }, '서버 데이터베이스의 표를 그대로 봅니다. 읽기만 돼요. 비밀번호·토큰 같은 칸은 가려서 보여 줘요.'));
  const list = h('div', null, h('div', { class: 'skel' }));
  box.append(h('section', { class: 'sheet' }, list));
  let res;
  try { res = await api('/api/admin/tables'); } catch (e) { list.replaceChildren(emptyBlock({ title: '불러오지 못했습니다', text: errMsg(e) })); return; }
  list.replaceChildren(h('ul', { class: 'rows' }, res.items.map((t) => h('li', null, h('a', { class: 'row', href: `#/admin/db/${encodeURIComponent(t.name)}` },
    h('div', { class: 'row-main' }, h('span', { class: 'row-title' }, t.name)),
    h('div', { class: 'row-end' }, `${nf.format(t.rows)}줄`, icon('chevron', 18)))))));
}

export async function renderTable(box, name) {
  box.append(adminNav('#/admin/db'), h('div', { class: 'page-h' },
    h('a', { class: 'btn ghost sm', href: '#/admin/db' }, icon('back', 18), '표 목록'), h('h1', null, name)));
  const q = h('input', { class: 'input', type: 'search', placeholder: '이 표에서 찾기', 'aria-label': '찾기' });
  const info = h('p', { class: 'hint' });
  const wrap = h('div', { class: 'ad-tbl-wrap' });
  const prev = h('button', { class: 'btn ghost sm', type: 'button' }, '이전');
  const next = h('button', { class: 'btn ghost sm', type: 'button' }, '다음');
  box.append(h('section', { class: 'sheet' }, q, info, wrap, h('div', { class: 'btn-row', style: 'margin-top:10px' }, prev, next)));
  const LIMIT = 50;
  let offset = 0;
  let timer;
  async function load() {
    let r;
    try { r = await api(`/api/admin/tables/${encodeURIComponent(name)}?${new URLSearchParams({ q: q.value, offset, limit: LIMIT })}`); } catch (e) {
      wrap.replaceChildren(emptyBlock({ title: '불러오지 못했습니다', text: errMsg(e) })); return;
    }
    info.textContent = r.total ? `${nf.format(r.total)}줄 중 ${nf.format(offset + 1)}–${nf.format(offset + r.rows.length)} (최근 것부터)` : '없음';
    wrap.replaceChildren(h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, r.columns.map((c) => h('th', null, c)))),
      h('tbody', null, r.rows.map((row) => h('tr', null, row.map((v) => h('td', { title: v == null ? '' : String(v) }, v == null ? h('span', { class: 'muted' }, '—') : String(v))))))));
    prev.disabled = offset === 0;
    next.disabled = offset + r.rows.length >= r.total;
  }
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { offset = 0; load(); }, 250); });
  prev.addEventListener('click', () => { offset = Math.max(0, offset - LIMIT); load(); });
  next.addEventListener('click', () => { offset += LIMIT; load(); });
  load();
}

/* ---------------------------------------------------------------- 쿠팡 파트너스 링크(#/admin/coupang)
   품목 이름 하나에 쿠팡 파트너스에서 만든 링크 하나. 사장님 식자재 이름에 품목 이름이 들어 있고 단가가 올랐을 때만
   식자재 화면에 "쿠팡에서 가격 보기"가 뜬다. 여기 아무것도 없으면 사장님 화면에도 아무것도 안 보인다. */

function cpRow(item, reload) {
  const kw = h('input', { class: 'input', maxLength: 40, value: item.keyword, 'aria-label': '품목 이름' });
  const url = h('input', { class: 'input', maxLength: 500, value: item.url, 'aria-label': '쿠팡 파트너스 링크', inputmode: 'url' });
  async function save() {
    try {
      await api(`/api/admin/coupang-links/${item.id}`, { method: 'PUT', body: { keyword: kw.value, url: url.value } });
      toast('저장했어요.');
      reload();
    } catch (e) { toast(errMsg(e), 'err'); }
  }
  async function del() {
    try { await api(`/api/admin/coupang-links/${item.id}`, { method: 'DELETE' }); toast('지웠어요.'); reload(); } catch (e) { toast(errMsg(e), 'err'); }
  }
  return h('li', { class: 'ad-cp' },
    h('div', { class: 'ad-cp-in' }, kw, url),
    h('div', { class: 'btn-row' },
      h('span', { class: 'small' }, '누른 횟수 ', h('b', null, nf.format(item.clicks))),
      h('button', { class: 'btn ghost sm', type: 'button', onclick: save }, '저장'),
      h('button', { class: 'btn ghost sm', type: 'button', onclick: del }, '삭제')));
}

export async function renderCoupang(box) {
  box.append(adminNav('#/admin/coupang'), h('div', { class: 'page-h' }, h('h1', null, '쿠팡 링크')));
  box.append(h('p', { class: 'hint' },
    '쿠팡 파트너스에서 품목 검색 결과(예: "양파 10kg")로 링크를 만들어 여기에 품목 이름과 함께 넣어 주세요. ',
    '사장님 식자재 이름에 품목 이름이 들어 있고 그 식자재 단가가 올랐을 때만 식자재 화면에 "쿠팡에서 가격 보기"와 고지 문구가 떠요. ',
    '여기에 하나도 없으면 사장님 화면에는 아무것도 안 보여요.'));
  const kw = h('input', { class: 'input', maxLength: 40, placeholder: '품목 이름 (예: 양파)', 'aria-label': '새 품목 이름' });
  const url = h('input', { class: 'input', maxLength: 500, placeholder: 'https://link.coupang.com/a/…', 'aria-label': '새 쿠팡 파트너스 링크', inputmode: 'url' });
  const list = h('ul', { class: 'rows' });
  async function load() {
    let r;
    try { r = await api('/api/admin/coupang-links'); } catch (e) {
      list.replaceChildren(h('li', null, emptyBlock({ title: '불러오지 못했습니다', text: errMsg(e) }))); return;
    }
    list.replaceChildren(...(r.items.length ? r.items.map((it) => cpRow(it, load))
      : [h('li', null, emptyBlock({ title: '아직 넣은 링크가 없어요', text: '지금은 사장님 화면에 쿠팡 링크가 하나도 보이지 않아요.' }))]));
  }
  async function add() {
    try {
      await api('/api/admin/coupang-links', { method: 'POST', body: { keyword: kw.value, url: url.value } });
      kw.value = ''; url.value = '';
      toast('넣었어요.');
      load();
    } catch (e) { toast(errMsg(e), 'err'); }
  }
  box.append(
    h('section', { class: 'sheet' },
      h('div', { class: 'sheet-h' }, h('h2', null, '새 링크')),
      h('div', { class: 'ad-cp-in', style: 'margin-bottom:10px' }, kw, url),
      h('button', { class: 'btn sm', type: 'button', onclick: add }, '넣기')),
    h('section', { class: 'sheet' }, h('div', { class: 'sheet-h' }, h('h2', null, '넣어 둔 링크')), list));
  load();
}

/* ---------------------------------------------------------------- 가입 전 이탈(#/admin/journey) */

const DEVICE_LABEL = { mobile: '휴대폰', pc: 'PC', tablet: '태블릿' };
const kst = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fmt(iso);
  const k = new Date(d.getTime() + 9 * 3600e3);
  return `${k.getUTCMonth() + 1}.${k.getUTCDate()} ${String(k.getUTCHours()).padStart(2, '0')}:${String(k.getUTCMinutes()).padStart(2, '0')}`;
};
const dur = (s) => (s < 60 ? `${s}초` : s < 3600 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분`);

/* 막대 목록: [{label, count}] 를 가장 큰 값 기준 막대로 */
function barList(items, unit = '회', total = null) {
  const top = Math.max(1, ...items.map((x) => x.count));
  return h('ol', { class: 'ad-funnel' }, items.map((x) => h('li', null,
    h('div', { class: 'ad-f-top' }, h('span', null, x.label), h('b', null, `${nf.format(x.count)}${unit}`),
      h('span', { class: 'ad-f-rate' }, total ? `${Math.round((x.count / Math.max(1, total)) * 100)}%` : (x.sub || ''))),
    h('div', { class: 'ad-f-track' }, h('span', { class: 'ad-f-bar', style: `width:${x.count ? Math.max((x.count / top) * 100, 1.5) : 0}%` })))));
}

function splitTable(title, rows) {
  if (!rows.length) return null;
  return h('div', { class: 'ad-tbl-wrap' }, h('table', { class: 'tbl ad-day-tbl' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, title), h('th', { scope: 'col', class: 'num' }, '세션'),
      h('th', { scope: 'col', class: 'num' }, '가입 창'), h('th', { scope: 'col', class: 'num' }, '가입'), h('th', { scope: 'col', class: 'num' }, '가입률'))),
    h('tbody', null, rows.map((r) => h('tr', null, h('td', null, DEVICE_LABEL[r.label] || r.label),
      h('td', { class: 'num' }, nf.format(r.sessions)), h('td', { class: 'num' }, nf.format(r.signup_open)),
      h('td', { class: 'num' }, nf.format(r.signups)),
      h('td', { class: 'num' }, `${r.sessions ? ((r.signups / r.sessions) * 100).toFixed(1) : '0.0'}%`))))));
}

function sessionCard(s) {
  const head = h('summary', { class: 'ad-js-h' },
    h('span', { class: 'ad-js-time' }, kst(s.started_at)),
    h('span', { class: `ad-pill${s.signed_up ? ' is-done' : ''}` }, s.signed_up ? '가입' : (s.logged_in ? '기존 사장님' : `${s.stage}단계`)),
    h('span', { class: 'ad-js-exit' }, s.exit),
    h('span', { class: 'xs muted ad-js-meta' }, [DEVICE_LABEL[s.device] || s.device, s.source, s.entry, dur(s.seconds), s.scroll ? `${s.scroll}% 내림` : null].filter(Boolean).join(' · ')));
  return h('li', null, h('details', { class: 'ad-js' }, head,
    h('ol', { class: 'ad-js-steps' }, s.steps.map((st) => h('li', null,
      h('span', { class: 'xs muted ad-js-sec' }, `+${dur(st.sec)}`),
      h('span', null, st.label, st.detail ? h('span', { class: 'muted' }, ` · ${st.detail}`) : null))))));
}

export async function renderJourney(box) {
  box.append(adminNav('#/admin/journey'), h('div', { class: 'page-h' }, h('h1', null, '가입 전 이탈')));
  let period = 7;
  let only = 'dropped';
  const body = h('div', { class: 'stack' });
  const seg = segGroup('기간', [[1, '오늘'], [7, '7일'], [30, '30일'], [90, '90일']], period, (d) => { period = d; load(); });
  box.append(h('div', { class: 'sheet-tools', style: 'margin:0 0 14px' }, seg), body);

  async function load() {
    body.replaceChildren(h('div', { class: 'skel' }));
    let s;
    try { s = await api(`/api/admin/journey?days=${period}&only=${only}`); } catch (e) {
      body.replaceChildren(emptyBlock({ title: '불러오지 못했습니다', text: errMsg(e) }));
      return;
    }
    const top = s.funnel[0]?.count || 0;
    const list = h('ul', { class: 'ad-js-list' }, s.sessions.map(sessionCard));
    const onlySeg = segGroup('세션 고르기', [['dropped', '가입 안 함'], ['signup_open', '가입 창까지 왔다 감'], ['done', '가입함'], ['all', '전부']], only, (v) => { only = v; load(); });
    body.replaceChildren(...[
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '어디까지 갔나요'), h('span', { class: 'sub' }, `${period === 1 ? '오늘' : `최근 ${period}일`} 세션 ${nf.format(top)}개`)),
        top ? h('ol', { class: 'ad-funnel' }, s.funnel.map((st, i) => {
          const prev = i ? s.funnel[i - 1].count : null;
          const lost = prev != null ? prev - st.count : 0;
          return h('li', null,
            h('div', { class: 'ad-f-top' }, h('span', null, `${st.stage}. ${st.label}`), h('b', null, `${nf.format(st.count)}`),
              h('span', { class: 'ad-f-rate' }, prev != null ? `${prev ? Math.round((st.count / prev) * 100) : 0}% 넘어옴 · ${nf.format(lost)} 이탈` : '')),
            h('div', { class: 'ad-f-track' }, h('span', { class: 'ad-f-bar', style: `width:${st.count ? Math.max((st.count / top) * 100, 1.5) : 0}%` })));
        })) : h('p', { class: 'muted' }, s.since ? '이 기간에는 기록이 없어요.' : '이 버전을 올린 뒤부터 쌓여요. 아직 기록이 없어요.'),
        h('p', { class: 'hint', style: 'margin-top:10px' },
          '세션은 브라우저 탭 하나에서 이어진 한 번의 방문이에요(30분 동안 아무것도 안 하면 새 세션). 각 줄은 그 단계까지 간 세션 수이고, 오른쪽은 바로 윗단계에서 넘어온 비율과 거기서 멈춘 수예요. ',
          s.existing ? `로그인한 기존 사장님 ${nf.format(s.existing)}개 세션은 뺐어요. ` : '',
          s.since ? `${s.since.replace(/-/g, '.')}부터 세고 있어서, 그 전에 가입한 사람은 여기 '가입 완료'에 없어요. 운영 현황의 가입 수와 다를 수 있어요. ` : '',
          '이메일, IP, 입력한 값은 남기지 않고 90일 뒤 지워요.')),
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '가입 안 한 사람이 멈춘 곳'), h('span', { class: 'sub' }, '마지막으로 한 일 기준')),
        s.exits.length ? barList(s.exits, '명', s.exits.reduce((a, x) => a + x.count, 0)) : h('p', { class: 'muted' }, '아직 없어요.')),
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '첫 화면 어디까지 봤나요'), h('span', { class: 'sub' }, `첫 화면을 본 세션 ${nf.format(s.landing_sessions)}개 기준`)),
        barList(s.sections, '', s.landing_sessions),
        h('p', { class: 'hint', style: 'margin-top:10px' }, `계산해 보기를 직접 만진 세션 ${nf.format(s.demo)}개 · 안내 글 계산기를 쓴 세션 ${nf.format(s.guide_calc)}개`)),
      s.errors.length ? h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '가입 창에서 본 오류')),
        barList(s.errors, '번')) : null,
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '기기, 들어온 곳별')),
        h('div', { class: 'stack' }, splitTable('기기', s.by_device), splitTable('처음 연 페이지', s.by_entry), splitTable('들어온 경로', s.by_source))),
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '세션 하나씩 보기'), h('span', { class: 'sub' }, `최근 ${nf.format(s.sessions.length)}개`)),
        h('div', { style: 'margin-bottom:10px' }, onlySeg),
        s.sessions.length ? list : h('p', { class: 'muted' }, '조건에 맞는 세션이 없어요.'),
        h('p', { class: 'hint', style: 'margin-top:10px' }, '줄을 누르면 그 세션이 한 일을 시간 순서로 보여 줘요. +시간은 들어온 뒤 지난 시간이에요.')),
    ].filter(Boolean));
  }
  load();
}

/* ---------------------------------------------------------------- 로그인 후 클릭(#/admin/activity) */

function activityRows(items, withUser) {
  return h('ol', { class: 'ad-act' }, items.map((e) => h('li', null,
    h('span', { class: 'xs muted ad-act-t' }, kst(e.at)),
    withUser ? h('a', { class: 'ad-act-u', href: `#/admin/users/${e.user_id}` }, e.store_name || e.email) : null,
    e.kind === 'page'
      ? h('span', null, h('span', { class: 'muted' }, '화면 '), h('b', null, e.screen))
      : h('span', null, h('span', { class: 'muted' }, `${e.screen}에서 `), h('b', null, `‘${e.label}’`), h('span', { class: 'muted' }, ' 누름')))));
}

export async function renderActivity(box) {
  box.append(adminNav('#/admin/activity'), h('div', { class: 'page-h' }, h('h1', null, '로그인 후 클릭')));
  let period = 7;
  const body = h('div', { class: 'stack' });
  const seg = segGroup('기간', [[1, '오늘'], [7, '7일'], [30, '30일'], [90, '90일']], period, (d) => { period = d; load(); });
  box.append(h('div', { class: 'sheet-tools', style: 'margin:0 0 14px' }, seg), body);
  async function load() {
    body.replaceChildren(h('div', { class: 'skel' }));
    let s;
    try { s = await api(`/api/admin/activity?days=${period}`); } catch (e) {
      body.replaceChildren(emptyBlock({ title: '불러오지 못했습니다', text: errMsg(e) }));
      return;
    }
    const none = h('p', { class: 'muted' }, s.since ? '이 기간에는 기록이 없어요.' : '이 버전을 올린 뒤부터 쌓여요. 아직 기록이 없어요.');
    body.replaceChildren(
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '많이 본 화면'), h('span', { class: 'sub' }, '열린 횟수 · 본 사장님 수')),
        s.screens.length ? barList(s.screens.map((x) => ({ ...x, sub: `${nf.format(x.users)}명` })), '회') : none),
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '많이 누른 버튼')),
        s.clicks.length ? barList(s.clicks.map((x) => ({ label: `${x.screen} · ${x.label}`, count: x.count, sub: `${nf.format(x.users)}명` })), '회') : none.cloneNode(true)),
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '사장님별'), h('span', { class: 'sub' }, '이름을 누르면 그 계정의 기록 전부')),
        s.people.length ? h('ul', { class: 'rows' }, s.people.map((p) => h('li', null, h('a', { class: 'row', href: `#/admin/users/${p.user_id}` },
          h('div', { class: 'row-main' }, h('span', { class: 'row-title' }, p.store_name || p.email), h('div', { class: 'row-sub' }, `마지막 ${kst(p.last_at)}`)),
          h('div', { class: 'row-end' }, `${nf.format(p.events)}건`, icon('chevron', 18)))))) : none.cloneNode(true)),
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '방금 일어난 일'), h('span', { class: 'sub' }, '모든 사장님, 최근 150건')),
        s.recent.length ? activityRows(s.recent, true) : none.cloneNode(true),
        h('p', { class: 'hint', style: 'margin-top:10px' }, '본 화면과 누른 버튼·링크의 글자만 남겨요. 입력칸에 적은 값, 금액, 사진은 남기지 않고 90일 뒤 지워요. 운영자 화면에서 한 일은 남기지 않아요.')));
  }
  load();
}

async function userActivitySection(id) {
  const sec = h('section', { class: 'sheet' }, h('div', { class: 'sheet-h' }, h('h2', null, '화면 이동, 클릭 기록')), h('div', { class: 'skel' }));
  api(`/api/admin/users/${id}/activity?limit=300`).then((a) => {
    sec.replaceChildren(
      h('div', { class: 'sheet-h' }, h('h2', null, '화면 이동, 클릭 기록'), h('span', { class: 'sub' }, `전체 ${nf.format(a.total)}건 중 최근 ${nf.format(a.items.length)}건`)),
      a.items.length ? activityRows(a.items, false) : h('p', { class: 'muted' }, '아직 기록이 없어요.'));
  }).catch((e) => sec.replaceChildren(emptyBlock({ title: '불러오지 못했습니다', text: errMsg(e) })));
  return sec;
}
