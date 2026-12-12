/* 로그인 전 소개 화면(새로 짠 버전).
   흐름: 히어로(단가가 오르면 원가율이 바뀌는 장면) → 공감 → 기능 4가지를 직접 만져 보는 데모
   → 시작 순서 → 하는 일·안 하는 일 → 가격 → 자주 묻는 질문 → 마지막 권유.
   데모 숫자는 체험용 예시 가게(app/seed.py)와 같은 값이고, 계산식은 app/costing.py·app/labor.py를 줄여 옮긴 것.
   실제 시세나 실제 정산 금액이 아니므로 화면에도 '예시'라고 적는다. 스타일은 static/landing.css(.lp 아래). */
import { h, app, n0, n1, roundUp100, icon, DONATE_ENABLED } from './core.js';
import { openSignup, openLogin } from './auth.js';
import { step as jx, watchSections } from './journey.js';
import { openDataNotice, openTerms } from './legal.js';
import { openCookieSettings } from './analytics.js';
import { feedbackForm } from './feedback.js';

export { openDataNotice, openTerms };

const REDUCED = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const TARGET = 35; // 목표 원가율(%)

/* ─── 예시 가게 데이터(app/seed.py와 같은 값) ─── */
/* 제육볶음 1인분. [재료, 양 표시, kg·L당 단가, 수율%, 1인분 양(kg·L)] */
const JEYUK = [
  ['돼지 앞다리살', '220g', null, 100, 0.22],
  ['양파', '60g', 18500 / 15, 90, 0.06],
  ['대파', '20g', 3900, 85, 0.02],
  ['다진 마늘', '10g', 9200, 100, 0.01],
  ['고춧가루', '8g', 24000, 100, 0.008],
  ['간장', '20ml', 6500 / 1.8, 100, 0.02],
  ['식용유', '10ml', 53500 / 18, 100, 0.01],
  ['쌀', '210g', 56000 / 20, 100, 0.21],
];
const OTHER_COST = 400; // 반찬·소스·포장

function jeyukCost(porkPerKg) {
  const rows = JEYUK.map(([name, amt, perK, yld, q]) => {
    const unit = perK == null ? porkPerKg : perK;
    return { name, amt, cost: (q * unit) / (yld / 100) };
  });
  rows.push({ name: '반찬·소스·포장', amt: '', cost: OTHER_COST });
  return { rows, total: rows.reduce((s, r) => s + r.cost, 0) };
}

/* 배달앱 기본 요율(app/channels.py 기본값). 수수료·배달비는 부가세 별도 안내라 10%를 더해 비용으로 본다.
   after: 사장님 부담 할인을 뺀 금액에 수수료를 매기는지. 배민은 2026.11 발표 기준 true, 쿠팡이츠는 바뀐 기준 확인 전이라 false. */
const APPS = [
  { key: 'store', label: '매장', fee: 0, pay: 0, deliv: 0, after: false },
  { key: 'baemin', label: '배달의민족', fee: 7.8, pay: 3.0, deliv: 3400, after: true },
  { key: 'coupang', label: '쿠팡이츠', fee: 6.8, pay: 3.0, deliv: 2900, after: false },
];

/* 2026년 최저임금과 주휴수당(app/labor.py와 같은 규칙) */
const MIN_WAGE_2026 = 10320;
const WEEKS = 365 / 12 / 7;

/* 데모끼리 나눠 쓰는 값: 메뉴 원가 데모에서 바꾼 값이 배달·손익분기 데모에 그대로 이어진다. */
const state = { pork: 10800, price: 9500, listeners: new Set() };
function setState(patch) { Object.assign(state, patch); state.listeners.forEach((f) => f()); }
function onState(f) { state.listeners.add(f); f(); }

const statusOf = (r) => (r <= TARGET ? 'good' : r <= TARGET + 5 ? 'warn' : 'bad');
const STATUS_LABEL = { good: '양호', warn: '주의', bad: '위험' };
const won = (v) => `${n0(v)}원`;

/* 숫자를 부드럽게 바꾸기. 동작 줄이기 설정이면 바로 바꾼다. */
function tween(el, to, fmt, ms = 650) {
  const from = Number(el.dataset.v ?? to);
  el.dataset.v = String(to);
  if (REDUCED() || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - t0) / ms);
    const e = 1 - Math.pow(1 - t, 3);
    el.textContent = fmt(from + (to - from) * e);
    if (t < 1 && el.dataset.v === String(to)) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function numEl(v, fmt, cls = '') {
  const el = h('span', { class: `lp-num ${cls}`.trim() }, fmt(v));
  el.dataset.v = String(v);
  return el;
}

/* 원가율 막대: 목표선까지는 파랑, 넘는 부분은 상태색 */
function ratioBar() {
  const base = h('i', { class: 'lp-bar-base' });
  const over = h('i', { class: 'lp-bar-over' });
  const el = h('div', { class: 'lp-bar', role: 'img' }, base, over, h('i', { class: 'lp-bar-tick', style: { left: `${TARGET}%` } }));
  el.set = (ratio) => {
    const r = Math.max(0, Math.min(100, ratio));
    base.style.width = `${Math.min(r, TARGET)}%`;
    over.style.left = `${TARGET}%`;
    over.style.width = `${Math.max(0, r - TARGET)}%`;
    el.dataset.s = statusOf(ratio);
    el.setAttribute('aria-label', `원가율 ${n1(ratio)}%, 목표 ${TARGET}%`);
  };
  return el;
}
function badge(ratio) {
  const s = statusOf(ratio);
  return h('span', { class: `lp-stamp is-${s}` }, STATUS_LABEL[s]);
}

/* ─── 실제 앱 화면: 단가를 넣으면 메뉴 원가가 다시 계산되는 과정 ───
   명세서 사진 자동 인식은 서버에서 꺼져 있을 수 있어(ocr_enabled) 사진 올리기 화면은 보여 주지 않는다.
   static/landing/step*.webp 는 실제 앱을 예시 가게 데이터로 돌려 휴대폰 크기(390px)로 찍은 화면이다.
   앱 화면이 바뀌면 다시 찍어야 한다: tools/capture_landing_shots.js */
const TOUR = [
  { img: 'step3-apply', t: '오른 단가 넣기', d: '영수증이나 명세서 단가를 넣으면 오른 만큼 보여 주고, 그 재료가 든 메뉴를 다시 계산해요.' },
  { img: 'step4-menus', t: '메뉴별 원가율 확인', d: '목표를 넘은 메뉴와, 목표에 맞추려면 받아야 할 판매가까지 보여 줘요.' },
];
const TOUR_MS = 4800;

function productTour() {
  let cur = 0;
  let playing = !REDUCED();
  let hold = false; // 마우스를 올렸거나 포커스가 안에 있을 때 잠시 멈춤
  let t0 = 0; let raf = 0; let started = false;

  const shots = TOUR.map((s, i) => h('img', {
    class: `lp-shot${i === 0 ? ' is-on' : ''}`, src: `/static/landing/${s.img}.webp?v=2`, width: 390, height: 780,
    alt: `원가다이어리 앱 화면 ${i + 1}단계: ${s.t}`, loading: i === 0 ? 'eager' : 'lazy', decoding: 'async', draggable: false,
  }));
  const phone = h('div', { class: 'lp-phone' }, h('div', { class: 'lp-phone-screen' }, shots));
  const bars = [];
  const steps = TOUR.map((s, i) => {
    const bar = h('i'); bars.push(bar);
    const b = h('button', { class: `lp-tour-step${i === 0 ? ' is-on' : ''}`, type: 'button', 'aria-current': i === 0 ? 'step' : null },
      h('span', { class: 'lp-tour-no' }, String(i + 1)),
      h('span', { class: 'lp-tour-txt' }, h('b', null, s.t), h('span', null, s.d)),
      h('span', { class: 'lp-tour-bar', 'aria-hidden': 'true' }, bar));
    b.addEventListener('click', () => { go(i); });
    return b;
  });
  const toggle = h('button', { class: 'lp-tour-play', type: 'button' });
  const paintToggle = () => {
    toggle.replaceChildren(playing ? '❚❚ 멈춤' : '▶ 자동 재생');
    toggle.setAttribute('aria-label', playing ? '자동 넘김 멈추기' : '자동 넘김 시작');
  };
  toggle.addEventListener('click', () => { playing = !playing; paintToggle(); t0 = performance.now() - progress() * TOUR_MS; tick(); });
  paintToggle();

  let saved = 0;
  const progress = () => saved;
  function go(i) {
    const n = (i + TOUR.length) % TOUR.length;
    shots[cur].classList.remove('is-on'); steps[cur].classList.remove('is-on'); steps[cur].removeAttribute('aria-current');
    bars[cur].style.transform = 'scaleX(0)';
    cur = n;
    shots[cur].classList.add('is-on'); steps[cur].classList.add('is-on'); steps[cur].setAttribute('aria-current', 'step');
    saved = 0; t0 = performance.now();
    live.textContent = `${cur + 1}단계: ${TOUR[cur].t}`;
    const list = steps[cur].parentElement;
    if (list && list.scrollWidth > list.clientWidth) list.scrollTo({ left: steps[cur].offsetLeft - 16, behavior: REDUCED() ? 'auto' : 'smooth' });
  }
  function tick() {
    cancelAnimationFrame(raf);
    if (!playing || !started) { bars[cur].style.transform = `scaleX(${saved})`; return; }
    raf = requestAnimationFrame(function step(now) {
      if (!playing) return;
      if (hold) { t0 = now - saved * TOUR_MS; raf = requestAnimationFrame(step); return; }
      saved = Math.min(1, (now - t0) / TOUR_MS);
      bars[cur].style.transform = `scaleX(${saved})`;
      if (saved >= 1) go(cur + 1);
      raf = requestAnimationFrame(step);
    });
  }

  // 휴대폰 화면을 좌우로 밀어서 넘기기
  let sx = null;
  phone.addEventListener('pointerdown', (e) => { sx = e.clientX; });
  phone.addEventListener('pointerup', (e) => {
    if (sx == null) return;
    const dx = e.clientX - sx; sx = null;
    if (Math.abs(dx) > 40) go(cur + (dx < 0 ? 1 : -1));
  });

  const live = h('p', { class: 'sr', 'aria-live': 'polite' });
  const el = h('div', { class: 'lp-tour', id: 'lp-tour', role: 'group', 'aria-label': '단가를 넣으면 메뉴 원가가 다시 계산되는 과정(실제 앱 화면)' },
    h('p', { class: 'lp-tour-kicker' }, h('span', { class: 'lp-live-dot' }), '실제 앱 화면'),
    phone,
    h('div', { class: 'lp-tour-steps' }, steps),
    h('div', { class: 'lp-tour-foot' }, toggle, h('span', null, '예시 가게 데이터로 찍은 화면이에요')),
    live);
  el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hold = true; });
  el.addEventListener('pointerleave', () => { hold = false; });
  el.addEventListener('focusin', () => { hold = true; });
  el.addEventListener('focusout', () => { hold = false; });
  el.start = () => { if (started) return; started = true; t0 = performance.now(); tick(); };
  return el;
}

/* ─── 계산 데모 1: 메뉴 원가 ─── */
function slider({ id, label, min, max, step, value, fmt, onInput: onInput0 }) {
  const onInput = (v) => { jx('demo', label); onInput0(v); };
  const out = h('output', { class: 'lp-num', for: id }, fmt(value));
  const input = h('input', { type: 'range', id, min, max, step, value, class: 'lp-range' });
  const fillTrack = () => input.style.setProperty('--p', `${((input.value - min) / (max - min)) * 100}%`);
  input.addEventListener('input', () => { out.textContent = fmt(Number(input.value)); fillTrack(); onInput(Number(input.value)); });
  fillTrack();
  const el = h('div', { class: 'lp-field' }, h('label', { for: id }, h('span', null, label), out), input);
  el.set = (v) => { input.value = v; out.textContent = fmt(v); fillTrack(); };
  return el;
}

function demoMenu() {
  const costN = numEl(0, won);
  const marginN = numEl(0, won);
  const ratioN = numEl(0, (v) => `${n1(v)}%`);
  const recN = numEl(0, won);
  const bar = ratioBar();
  const stampBox = h('span');
  const stack = h('div', { class: 'lp-stack', role: 'list', 'aria-label': '재료별 원가' });
  const legend = h('ul', { class: 'lp-stack-legend' });

  const pork = slider({ id: 'lp-pork', label: '돼지 앞다리살 1kg', min: 8000, max: 14000, step: 100, value: state.pork, fmt: won, onInput: (v) => setState({ pork: v }) });
  const price = slider({ id: 'lp-price', label: '판매가', min: 8000, max: 13000, step: 500, value: state.price, fmt: won, onInput: (v) => setState({ price: v }) });

  onState(() => {
    pork.set(state.pork); price.set(state.price);
    const c = jeyukCost(state.pork);
    const ratio = (c.total / state.price) * 100;
    tween(costN, c.total, won); tween(marginN, state.price - c.total, won);
    tween(ratioN, ratio, (v) => `${n1(v)}%`); tween(recN, roundUp100(c.total / (TARGET / 100)), won);
    bar.set(ratio); stampBox.replaceChildren(badge(ratio));
    const top = [...c.rows].sort((a, b) => b.cost - a.cost);
    stack.replaceChildren(...c.rows.map((r, i) => h('i', {
      role: 'listitem', title: `${r.name} ${won(r.cost)}`, 'aria-label': `${r.name} ${won(r.cost)}`,
      style: { width: `${(r.cost / c.total) * 100}%`, '--k': i },
    })));
    legend.replaceChildren(...top.slice(0, 4).map((r) => {
      const i = c.rows.indexOf(r);
      return h('li', { style: { '--k': i } }, h('i'), r.name, h('b', { class: 'lp-num' }, won(r.cost)));
    }));
  });

  return h('div', { class: 'lp-demo-grid' },
    h('div', { class: 'lp-demo-copy' },
      h('h3', null, '메뉴마다 남는 돈이 보여요'),
      h('p', null, '재료와 양만 넣으면 원가율과 한 그릇에 남는 돈이 나와요. 목표 원가율에 맞추려면 얼마를 받아야 하는지도 같이 계산해 둬요.'),
      h('ul', { class: 'lp-ticks' },
        h('li', null, '육수·양념장·반죽처럼 미리 만든 재료도 1장·1국자·1g당 원가로'),
        h('li', null, '부가세 포함·별도 기준 중에 고를 수 있어요'),
        h('li', null, '막대를 움직여 보세요. 배달 손익·손익분기 탭에도 이어져요'))),
    h('div', { class: 'lp-panel' },
      h('div', { class: 'lp-menu-h' }, h('div', null, h('b', null, '제육볶음'), h('span', null, '1인분 · 예시 단가')), stampBox),
      pork, price,
      h('dl', { class: 'lp-kv' },
        h('div', { class: 'is-cost' }, h('dt', null, '재료비'), h('dd', null, costN)),
        h('div', { class: 'is-margin' }, h('dt', null, '남는 돈'), h('dd', null, marginN)),
        h('div', { class: 'is-ratio' }, h('dt', null, '원가율'), h('dd', null, ratioN))),
      bar,
      h('p', { class: 'lp-rec' }, `원가율 ${TARGET}%로 맞추려면 `, recN, ' 받으면 돼요'),
      h('div', { class: 'lp-stack-wrap' }, h('span', { class: 'lp-mini' }, '재료비 구성'), stack, legend)));
}

/* 배달 한 그릇 계산(계산 데모 2와 첫 화면 예시가 같이 쓴다) */
function deliveryParts({ ch, sale, deliv, coupon, pork }) {
  const cost = jeyukCost(pork).total;
  const vat = ch.key === 'store' ? 1 : 1.1;
  const cp = ch.key === 'store' ? 0 : coupon;
  const after = ch.after && cp > 0;
  const base = after ? Math.max(0, sale - cp) : sale; // 수수료를 매기는 금액
  const fee = (base * ch.fee) / 100 * vat;
  const pay = (base * ch.pay) / 100 * vat;
  const dv = ch.key === 'store' ? 0 : deliv * vat;
  return { cost, vat, cp, after, base, fee, pay, dv, net: sale - cp - fee - pay - dv - cost };
}

/* ─── 계산 데모 2: 배달 한 건 손익 ─── */
function demoDelivery() {
  let ch = APPS[1];
  let deliv = ch.deliv;
  let coupon = 0;
  const rows = h('ol', { class: 'lp-fall' });
  const netN = numEl(0, won);
  const recLine = h('p', { class: 'lp-rec' });
  const verdict = h('p', { class: 'lp-verdict' });

  const priceS = slider({ id: 'lp-dprice', label: '판매가', min: 8000, max: 13000, step: 500, value: state.price, fmt: won, onInput: (v) => setState({ price: v }) });
  const delivS = slider({ id: 'lp-deliv', label: '사장님 부담 배달비', min: 0, max: 4500, step: 100, value: deliv, fmt: won, onInput: (v) => { deliv = v; paint(); } });
  const couponS = slider({ id: 'lp-coupon', label: '사장님 부담 쿠폰', min: 0, max: 5000, step: 500, value: coupon, fmt: won, onInput: (v) => { coupon = v; paint(); } });
  const seg = h('div', { class: 'lp-seg', role: 'radiogroup', 'aria-label': '판매 채널' },
    APPS.map((a) => {
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(a === ch) }, a.label);
      b.addEventListener('click', () => {
        ch = a; deliv = a.deliv; delivS.set(deliv);
        seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        delivS.hidden = a.key === 'store';
        couponS.hidden = a.key === 'store';
        paint();
      });
      return b;
    }));

  function paint() {
    priceS.set(state.price);
    const sale = state.price;
    const { cost, vat, cp, after, base, fee, pay, dv, net } = deliveryParts({ ch, sale, deliv, coupon, pork: state.pork });
    const feeNote = (pct) => (cp ? `${n0(base)}원 × ${pct}% + 부가세` : `${pct}% + 부가세`);
    const max = sale;
    const line = (label, v, cls, note) => h('li', { class: cls },
      h('span', { class: 'lp-fall-l' }, label, note ? h('small', null, note) : null),
      h('span', { class: 'lp-fall-bar' }, h('i', { style: { width: `${Math.min(100, (Math.abs(v) / max) * 100)}%` } })),
      h('b', { class: 'lp-num' }, `${v < 0 ? '−' : ''}${won(Math.abs(v))}`));
    // replaceChildren는 null을 글자 'null'로 넣으므로 빈 줄은 걸러 낸다
    rows.replaceChildren(...[
      line('판매가', sale, 'is-sale'),
      cp ? line('쿠폰 할인', -cp, 'is-minus', '사장님 부담') : null,
      ch.fee ? line('중개 수수료', -fee, 'is-minus', feeNote(ch.fee)) : null,
      ch.pay ? line('결제 수수료', -pay, 'is-minus', feeNote(ch.pay)) : null,
      dv ? line('배달비', -dv, 'is-minus', '부가세 포함') : null,
      line('재료비', -cost, 'is-cost')].filter(Boolean));
    tween(netN, net, (v) => `${v < 0 ? '−' : ''}${won(Math.abs(v))}`);
    netN.closest('.lp-net')?.setAttribute('data-neg', String(net < 0));
    const rate = (net / sale) * 100;
    verdict.textContent = ch.key === 'store'
      ? `매장에서 팔면 판매가의 ${n1(rate)}%가 남아요.`
      : cp && net < 0
        ? `${n0(cp)}원 쿠폰을 걸면 팔 때마다 ${won(Math.abs(net))} 손해예요.`
        : `${ch.label}로 한 그릇 팔면 판매가의 ${n1(rate)}%만 남아요.`;
    if (ch.key === 'store') { recLine.hidden = true; return; }
    const a = ((ch.fee + ch.pay) / 100) * vat;
    const rec = roundUp100((cost / (TARGET / 100) + dv + cp - (after ? a * cp : 0)) / (1 - a));
    recLine.hidden = false;
    recLine.replaceChildren(`원가율 ${TARGET}%를 지키려면 이 앱에서는 `, h('b', { class: 'lp-num' }, won(rec)), ' 받아야 해요');
  }
  onState(paint);

  return h('div', { class: 'lp-demo-grid' },
    h('div', { class: 'lp-demo-copy' },
      h('h3', null, '배달 한 건에 실제로 남는 돈'),
      h('p', null, '배달의민족, 쿠팡이츠 수수료와 배달비, 사장님이 내는 쿠폰, 부가세까지 빼고 나면 한 그릇에 얼마가 남는지 보여 줘요. 앱별 권장 판매가도 따로 계산해요.'),
      h('ul', { class: 'lp-ticks' },
        h('li', null, '공개된 요율을 기본값으로 넣어 두었어요'),
        h('li', null, '정산서와 다르면 구간, 요율을 직접 고쳐 쓰면 돼요'),
        h('li', null, '쿠폰을 걸면 수수료가 할인 전 금액에 붙는지, 뺀 금액에 붙는지도 앱마다 달라요'),
        h('li', null, '앱과 자동 연동하지는 않아요'))),
    h('div', { class: 'lp-panel' },
      seg, priceS, delivS, couponS, rows,
      h('div', { class: 'lp-net' }, h('span', null, '한 그릇 남는 돈'), netN),
      verdict, recLine,
      h('p', { class: 'lp-fine' }, '제육볶음 예시, 공개 요율 기준(부가세 포함 매출), 포장비 제외. 쿠폰 수수료 기준은 배민 2026년 11월 발표(할인 뺀 금액), 쿠팡이츠 기존 약관(할인 전 금액)을 따른 예시예요')));
}

/* ─── 계산 데모 3: 손익분기 ─── */
function demoBreakeven() {
  let rent = 2500000;
  let hours = 20;
  let days = 26;
  const out = h('div', { class: 'lp-be' });
  const bowlsN = numEl(0, (v) => n0(v));
  const salesN = numEl(0, won);
  const fixedN = numEl(0, won);
  const laborLine = h('p', { class: 'lp-fine' });

  const rentS = slider({ id: 'lp-rent', label: '월세·관리비·공과금', min: 500000, max: 6000000, step: 100000, value: rent, fmt: won, onInput: (v) => { rent = v; paint(); } });
  const hoursS = slider({ id: 'lp-hours', label: '아르바이트 주 근무시간', min: 0, max: 40, step: 1, value: hours, fmt: (v) => `${v}시간`, onInput: (v) => { hours = v; paint(); } });
  const daysS = slider({ id: 'lp-days', label: '한 달 영업일', min: 20, max: 31, step: 1, value: days, fmt: (v) => `${v}일`, onInput: (v) => { days = v; paint(); } });

  function paint() {
    const base = MIN_WAGE_2026 * hours * WEEKS;
    const holiday = hours >= 15 ? (Math.min(hours, 40) / 40) * 8 * MIN_WAGE_2026 * WEEKS : 0;
    const labor = base + holiday;
    const fixed = rent + labor;
    const cost = jeyukCost(state.pork).total;
    const cm = (state.price - cost) / state.price;
    const sales = cm > 0 ? fixed / cm : Infinity;
    const bowls = Number.isFinite(sales) ? Math.ceil(sales / state.price / days) : 0;
    tween(fixedN, fixed, won); tween(salesN, sales, won); tween(bowlsN, bowls, (v) => n0(v));
    laborLine.textContent = hours
      ? `인건비 ${won(labor)} = 2026년 최저임금 ${n0(MIN_WAGE_2026)}원 × 주 ${hours}시간${holiday ? ` + 주휴수당 ${won(holiday)}` : ' (주 15시간 미만은 주휴수당 없음)'}`
      : '아르바이트 없이 혼자 운영하는 경우';
    const filled = Math.min(40, bowls);
    out.replaceChildren(...Array.from({ length: 40 }, (_, i) => h('i', { class: i < filled ? 'on' : '', style: { '--i': i } })));
  }
  onState(paint);

  return h('div', { class: 'lp-demo-grid' },
    h('div', { class: 'lp-demo-copy' },
      h('h3', null, '하루 몇 그릇 팔아야 본전인지'),
      h('p', null, '월세 같은 고정비와 직원 급여를 넣으면 한 달에 얼마를 팔아야 남는지 계산해요. 직원 급여에는 주휴수당까지 들어가요.'),
      h('ul', { class: 'lp-ticks' },
        h('li', null, '배달 비중을 넣으면 배달 수수료까지 반영'),
        h('li', null, '내 매출을 올리면 목표와 나란히 비교'),
        h('li', null, '법률 상담이 아닌 참고용 계산이에요'))),
    h('div', { class: 'lp-panel' },
      rentS, hoursS, daysS,
      h('div', { class: 'lp-be-res' },
        h('p', { class: 'lp-be-line' }, '하루에 ', h('b', null, '제육볶음 ', bowlsN, '그릇'), '을 팔아야 본전이에요'),
        out),
      h('dl', { class: 'lp-kv is-2' },
        h('div', null, h('dt', null, '한 달 고정비'), h('dd', null, fixedN)),
        h('div', null, h('dt', null, '손익분기 매출'), h('dd', null, salesN))),
      laborLine,
      h('p', { class: 'lp-fine' }, '위 메뉴 원가 데모의 판매가·재료비로 계산 · 카드 수수료·세금 제외')));
}

/* ─── 기능 쇼케이스(탭) ─── */
function showcase() {
  const tabs = [
    { id: 'deliv', ic: 'trend', label: '배달 손익', make: demoDelivery },
    { id: 'menu', ic: 'list', label: '메뉴 원가', make: demoMenu },
    { id: 'be', ic: 'home', label: '손익분기', make: demoBreakeven },
  ];
  let active = 0;
  const panels = tabs.map((t, i) => h('div', { class: 'lp-tabpanel', role: 'tabpanel', id: `lp-p-${t.id}`, 'aria-labelledby': `lp-t-${t.id}`, hidden: i !== 0, tabindex: '0' }, t.make()));
  const btns = tabs.map((t, i) => h('button', {
    class: 'lp-tab', role: 'tab', id: `lp-t-${t.id}`, type: 'button', 'aria-controls': `lp-p-${t.id}`,
    'aria-selected': String(i === 0), tabindex: i === 0 ? '0' : '-1',
  }, h('span', { class: 'lp-tab-no' }, String(i + 1)), icon(t.ic, 18), h('span', null, t.label)));
  const ink = h('span', { class: 'lp-tab-ink', 'aria-hidden': 'true' });
  const list = h('div', { class: 'lp-tabs', role: 'tablist', 'aria-label': '기능 둘러보기' }, btns, ink);
  const moveInk = () => {
    const b = btns[active];
    ink.style.width = `${b.offsetWidth}px`;
    ink.style.transform = `translateX(${b.offsetLeft}px)`;
  };
  const go = (i, focus) => {
    if (i === active) return;
    jx('demo', `탭 ${tabs[i].label}`);
    btns[active].setAttribute('aria-selected', 'false'); btns[active].tabIndex = -1; panels[active].hidden = true;
    active = i;
    btns[active].setAttribute('aria-selected', 'true'); btns[active].tabIndex = 0; panels[active].hidden = false;
    panels[active].classList.remove('is-enter'); void panels[active].offsetWidth; panels[active].classList.add('is-enter');
    if (focus) btns[active].focus();
    moveInk();
    if (list.scrollWidth > list.clientWidth) btns[active].scrollIntoView({ block: 'nearest', inline: 'center', behavior: REDUCED() ? 'auto' : 'smooth' });
  };
  btns.forEach((b, i) => {
    b.addEventListener('click', () => go(i));
    b.addEventListener('keydown', (e) => {
      const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (k) { e.preventDefault(); go((active + k + tabs.length) % tabs.length, true); }
      if (e.key === 'Home') { e.preventDefault(); go(0, true); }
      if (e.key === 'End') { e.preventDefault(); go(tabs.length - 1, true); }
    });
  });
  const el = h('div', { class: 'lp-show' }, list, h('div', { class: 'lp-tabpanels' }, panels));
  el.moveInk = moveInk;
  return el;
}

/* ─── 시작 순서 ─── */
function startSteps() {
  const ways = {
    receipt: [
      ['영수증·명세서 등록', '장 본 영수증이나 납품받은 거래명세서의 품목·규격·단가를 넣어요.'],
      ['식자재 한 번 연결', '명세서마다 이름이 달라도 한 번 연결하면 다음부터 알아봐요.'],
      ['메뉴에 재료 담기', '재료와 양을 담으면 원가율이 계산되고, 단가가 바뀔 때마다 다시 계산돼요.'],
    ],
    excel: [
      ['엑셀·CSV 올리기', '쓰던 파일을 그대로 올리면 제목 줄을 읽어 칸을 맞춰요.'],
      ['미리 보고 저장', '칸이 틀리면 직접 고르고, 확인하기 전에는 아무것도 저장되지 않아요.'],
      ['바로 원가 계산', '가져온 식자재로 메뉴 원가를 바로 계산해요.'],
    ],
  };
  let way = 'receipt';
  const ol = h('ol', { class: 'lp-steps' });
  const paint = () => ol.replaceChildren(...ways[way].map(([t, d], i) => h('li', { style: { '--i': i } },
    h('span', { class: 'lp-step-no' }, String(i + 1)), h('h3', null, t), h('p', null, d))));
  const seg = h('div', { class: 'lp-seg is-center', role: 'radiogroup', 'aria-label': '시작 방법' },
    [['receipt', '영수증·명세서로'], ['excel', '쓰던 엑셀로']].map(([k, label]) => {
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(k === way) }, label);
      b.addEventListener('click', () => { jx('steps_tab', k); way = k; seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b))); paint(); });
      return b;
    }));
  paint();
  return h('div', null, seg, ol);
}

/* ─── 자주 묻는 질문 ─── */
const FAQ = [
  ['정말 무료인가요?', '네. 식자재 단가 관리, 메뉴 원가 계산, 배달 손익, 손익분기, 엑셀 가져오기·내려받기 등 지금 있는 기능은 개수 제한 없이 모두 무료예요.'],
  ['가입 안 하고 써 볼 수 있나요?', '네. 이 화면의 계산기는 가입 없이 판매가와 배달비를 바꿔 보면 배달 한 그릇에 남는 돈이 바로 나와요. 내 가게 식자재와 메뉴를 저장하려면 이메일로 가입해야 하고, 가입하면 예시 가게 데이터로 먼저 둘러볼 수 있어요.'],
  ['쓰던 앱이나 엑셀 자료를 옮길 수 있나요?', '엑셀(.xlsx)과 CSV 파일을 올리면 제목 줄을 읽어 칸을 자동으로 맞추고, 저장하기 전에 미리 보여 드려요. 칸이 틀리면 직접 고를 수 있어요. 가격이 없는 식자재도 \'단가 없음\'으로 옮겨 두었다가 명세서로 채울 수 있어요.'],
  ['메뉴별 재료 양(g)을 몰라도 쓸 수 있나요?', '어림잡아 넣어 두고 단가만 먼저 넣어도 돼요. 나중에 실제로 계량한 값으로 고치면 원가율이 자동으로 다시 계산돼요.'],
  ['배달의민족·쿠팡이츠 수수료도 반영되나요?', '쓰는 앱을 켜고 구간·요율을 맞추면 메뉴마다 배달 한 건에 남는 돈과 배달용 권장 판매가를 계산해요. 앱과 연동하는 것이 아니라 공개된 안내를 바탕으로 한 기본값이라, 정산서와 다르면 직접 고쳐 쓰세요.'],
  ['명세서마다 식자재 이름이 달라요.', '비슷한 이름은 자동으로 연결하고, 못 찾은 이름은 한 번만 골라 주시면 다음부터 기억해요.'],
  ['수율은 어떻게 계산하나요?', '식자재마다 수율(다듬고 남는 비율)을 넣으면 실제로 쓰는 양 기준으로 계산해요. 수율이 90%이면 단가를 0.9로 나눈 값을 원가에 써요.'],
  ['그만 쓰고 싶어요.', '설정에서 계정을 삭제하면 입력한 식자재·메뉴·가격 이력이 모두 지워져요. 그 전에 엑셀(CSV)로 내려받아 둘 수 있어요.'],
];

function faqList() {
  const items = FAQ.map(([q, a], i) => h('details', { class: 'lp-faq-item', hidden: i >= 5 },
    h('summary', null, h('span', null, q), h('span', { class: 'lp-faq-ic', 'aria-hidden': 'true' })),
    h('p', null, a)));
  items.forEach((d, i) => d.addEventListener('toggle', () => { if (d.open) jx('faq', FAQ[i][0].slice(0, 40)); }));
  const more = h('button', { class: 'lp-link is-more', type: 'button' }, `질문 ${FAQ.length - 5}개 더 보기`);
  more.addEventListener('click', () => { items.forEach((d) => { d.hidden = false; }); more.remove(); items[5].querySelector('summary').focus(); });
  return h('div', { class: 'lp-faq' }, items, more);
}

/* ─── AI 비서 사용 예시 ───
   두 가지 모양: 'shots'(실제 앱 화면 스샷 3장)와 'info'(인포그래픽). 기본은 shots, 주소에 ?ex=b 를 붙이면 info.
   화면과 숫자는 예시 가게('맛있는 한식당')에 아래 말 그대로 넣어 본 결과(식자재 17개, 기본 레시피로 채운 메뉴 3개).
   스샷 다시 찍기: 빈 데이터로 서버를 띄우고 #/import 글로 붙여넣기에 같은 양식을 넣어 찍는다(static/landing/ai*.webp). */
const AI_SAY = '원가다이어리에 내 식자재랑 메뉴 넣어줘. 방법은 mycostdiary.com/ai 에 있어. 앞다리살 2kg 2만 원, 양파 15kg 18,000원에 샀고, 제육볶음 9,500원, 김치찌개 9,000원, 된장찌개 8,000원에 팔아.';
const AI_MENUS = [['김치찌개', 35.8, 3226], ['제육볶음', 30.5, 2896], ['된장찌개', 27.0, 2160]];
const AI_SHOTS = [
  ['ai1-paste', 'AI 비서가 가져오기 화면에 붙여넣어요', '산 식자재와 파는 메뉴를 양식대로 한 번에 붙여넣고 읽어요.'],
  ['ai2-preview', '레시피를 몰라도 1인분이 채워져요', '재료를 안 적은 메뉴는 기본 레시피로 채우고, 저장 전에 미리 보여 줘요.'],
  ['ai3-menus', '바로 메뉴별 원가율이 나와요', '양은 나중에 가게에 맞게 고치면 원가율이 다시 계산돼요.'],
];

function aiBubble() {
  return h('div', { class: 'lp-ai-say rv' },
    h('span', { class: 'lp-ai-who' }, icon('chat', 16), '사장님이 AI 비서에게'),
    h('p', { class: 'lp-ai-bubble' }, AI_SAY));
}

function aiExampleShots() {
  return h('div', { class: 'lp-ai is-shots' },
    aiBubble(),
    h('ol', { class: 'lp-ai-shots', tabindex: '0', 'aria-label': '실제 화면 3장, 옆으로 넘겨 보기' },
      AI_SHOTS.map(([img, t, d], i) => h('li', { class: 'rv', style: { '--d': `${i * 90}ms` } },
        h('div', { class: 'lp-ai-phone' },
          h('img', { src: `/static/landing/${img}.webp?v=1`, alt: t, width: 390, height: 780, loading: 'lazy', decoding: 'async' })),
        h('div', { class: 'lp-ai-cap' },
          h('span', { class: 'lp-ai-no' }, String(i + 1)),
          h('div', null, h('h3', null, t), h('p', null, d)))))),
    aiFoot());
}

function aiFoot() {
  return h('p', { class: 'lp-ai-foot rv' },
    h('span', null, '예시 가게에 위 말 그대로 넣어 본 화면이에요. 저장하기 전에는 아무것도 바뀌지 않아요.'),
    h('a', { class: 'lp-link', href: '/ai', onclick: () => jx('ai_guide') }, 'AI 비서용 안내 보기', icon('chevron', 14)));
}

function aiExampleInfo() {
  const flow = [
    ['chat', '사장님', '한마디 보내기'],
    ['copy', 'AI 비서', '양식대로 붙여넣기'],
    ['check', '원가다이어리', '미리 보고 저장'],
    ['trend', '결과', '메뉴별 원가율'],
  ];
  const stat = (v, unit, k) => h('div', { class: 'lp-aig-stat' }, h('b', { class: 'lp-num' }, v, h('small', null, unit)), h('span', null, k));
  return h('div', { class: 'lp-ai is-info' },
    h('div', { class: 'lp-aig' },
      /* 1. 대화 */
      h('article', { class: 'lp-aig-card is-chat rv' },
        h('span', { class: 'lp-aig-tag' }, '1. 사장님이 하는 일'),
        h('div', { class: 'lp-aig-msgs' },
          h('p', { class: 'lp-aig-msg is-me' }, AI_SAY),
          h('p', { class: 'lp-aig-msg is-ai' }, '넣었어요. 식자재 17개, 메뉴 3개예요. 메뉴 레시피는 기본 1인분으로 채웠으니 양만 확인해 주세요.')),
        h('p', { class: 'lp-aig-note' }, '피클, 메타 뮤즈, ChatGPT처럼 화면을 다루는 AI 비서면 돼요.')),
      /* 2. 흐름 */
      h('article', { class: 'lp-aig-card is-flow rv', style: { '--d': '80ms' } },
        h('span', { class: 'lp-aig-tag' }, '2. 그다음은 알아서'),
        h('ol', { class: 'lp-aig-flow' },
          flow.map(([ic, who, what], i) => h('li', { style: { '--i': i } },
            h('span', { class: 'lp-aig-dot' }, icon(ic, 20)),
            h('span', { class: 'lp-aig-who' }, who),
            h('b', null, what))))),
      /* 3. 숫자 */
      h('article', { class: 'lp-aig-card is-stats rv', style: { '--d': '120ms' } },
        h('span', { class: 'lp-aig-tag' }, '3. 한 번에 들어간 것'),
        h('div', { class: 'lp-aig-stats' },
          stat('17', '개', '식자재와 단가'),
          stat('3', '개', '메뉴와 판매가'),
          stat('29', '줄', '기본 레시피로 채운 재료'),
          stat('1', '번', '사장님이 보낸 말'))),
      /* 4. 원가율 */
      h('article', { class: 'lp-aig-card is-bars rv', style: { '--d': '160ms' } },
        h('span', { class: 'lp-aig-tag' }, '4. 바로 나온 원가율'),
        h('ul', { class: 'lp-aig-bars', style: { '--target': `${TARGET / 50 * 100}%` } },
          AI_MENUS.map(([name, r, cost]) => {
            const st = statusOf(r);
            return h('li', { class: `is-${st}` },
              h('span', { class: 'lp-aig-bn' }, name),
              h('span', { class: 'lp-aig-track' }, h('i', { style: { '--w': `${Math.min(100, r / 50 * 100)}%` } })),
              h('b', { class: 'lp-num' }, `${n1(r)}%`),
              h('span', { class: 'lp-aig-bc' }, `재료비 ${won(cost)} · ${STATUS_LABEL[st]}`));
          })),
        h('p', { class: 'lp-aig-note' }, `세로선은 목표 원가율 ${TARGET}%예요. 넘는 메뉴는 맞는 판매가도 같이 보여 드려요.`))),
    aiFoot());
}

/* AI 비서에게 보낼 첫마디. 누르면 복사된다. 가져오기 화면(import.js AI_SAY)과 /ai 페이지의 첫 줄과 같은 말. */
const AI_COPY = '원가다이어리(mycostdiary.com)에 내 식자재랑 메뉴 넣어줘. 방법은 https://mycostdiary.com/ai 에 있어. 그대로 따라 해.';

function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  // http나 옛 브라우저: 화면 밖 글 칸을 골라 복사
  return new Promise((ok, no) => {
    const t = h('textarea', { readonly: true, style: { position: 'fixed', top: '-1000px', opacity: '0' } });
    t.value = text; document.body.append(t); t.select();
    let done = false;
    try { done = document.execCommand('copy'); } catch { done = false; }
    t.remove();
    if (done) ok(); else no();
  });
}

function aiCopyBox() {
  const say = h('p', { class: 'lp-aic-say', id: 'lp-aic-say' }, AI_COPY);
  const label = h('span', null, '이 말 복사하기');
  const stat = h('span', { class: 'sr', role: 'status' });
  let ic = icon('copy', 20);
  const btn = h('button', { class: 'lp-btn is-primary is-lg lp-aic-btn', type: 'button', 'aria-describedby': 'lp-aic-say' }, ic, label);
  const setIcon = (name) => { const n = icon(name, 20); ic.replaceWith(n); ic = n; };
  let timer = 0;
  btn.addEventListener('click', () => {
    jx('ai_copy');
    copyText(AI_COPY).then(() => {
      setIcon('check'); label.textContent = '복사했어요'; stat.textContent = '복사했어요. AI 비서 대화창에 붙여넣으세요.';
      clearTimeout(timer);
      timer = setTimeout(() => { setIcon('copy'); label.textContent = '이 말 복사하기'; stat.textContent = ''; }, 2500);
    }, () => {
      // 복사가 막힌 브라우저: 글을 골라 두어 길게 눌러 복사할 수 있게
      const r = document.createRange(); r.selectNodeContents(say);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      stat.textContent = '복사하지 못했어요. 골라 둔 글을 길게 눌러 복사해 주세요.';
    });
  });
  return h('div', { class: 'lp-aic rv' },
    h('div', { class: 'lp-aic-h' },
      h('h3', null, 'AI 비서 쓰는 사장님은 이 말을 복사해서 보내세요'),
      h('p', null, '설명을 외울 필요 없어요. 보낸 다음 산 식자재와 가격, 파는 메뉴와 판매가를 이어서 말하면 돼요.')),
    say,
    h('div', { class: 'lp-aic-row' }, btn,
      h('a', { class: 'lp-link', href: '/ai', onclick: () => jx('ai_guide') }, 'AI 비서용 안내 보기', icon('chevron', 14))),
    stat);
}

/* 두 모양을 한 구역에 두고 버튼으로 바꿔 본다. 기본은 실제 화면, 주소에 ?ex=b 면 그림 먼저. */
function aiExample() {
  const views = [['shots', '실제 화면으로 보기', aiExampleShots()], ['info', '한눈에 보기', aiExampleInfo()]];
  let cur = new URLSearchParams(location.search).get('ex') === 'b' ? 'info' : 'shots';
  const panels = views.map(([k, , el]) => h('div', { class: 'lp-ai-view', 'data-v': k, hidden: k !== cur }, el));
  const seg = h('div', { class: 'lp-seg is-center', role: 'radiogroup', 'aria-label': '사용 예시 보기 방법' },
    views.map(([k, label]) => {
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(k === cur) }, label);
      b.addEventListener('click', () => {
        if (k === cur) return;
        jx('ai_view', k); cur = k;
        seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        panels.forEach((pn) => {
          pn.hidden = pn.dataset.v !== k;
          if (!pn.hidden) pn.querySelectorAll('.rv').forEach((e) => e.classList.add('is-in'));
        });
      });
      return b;
    }));
  return h('div', { class: 'lp-ai-wrap' }, aiCopyBox(), seg, panels);
}

/* 로고: 밝은 화면용(짙은 갈색 글씨)과 어두운 화면용(크림색 글씨)을 함께 두고 CSS로 하나만 보인다 */
function logo() {
  return [
    h('img', { class: 'lp-logo is-light', src: '/static/brand/logo.png', alt: '원가다이어리', width: 521, height: 120 }),
    h('img', { class: 'lp-logo is-dark', src: '/static/brand/logo-dark.png', alt: '원가다이어리', width: 521, height: 120 }),
  ];
}

/* 가입 문구: 키가 설정된 소셜 로그인만 이름을 적는다(app.pub.oauth_providers) */
function socialLine(pub) {
  const names = { kakao: '카카오', naver: '네이버', google: '구글' };
  const on = Object.entries(pub.oauth_providers || {}).filter(([, v]) => v).map(([k]) => names[k]).filter(Boolean);
  return on.length ? `이메일이나 ${on.join('·')} 계정으로 바로 가입할 수 있어요.` : '이메일만 있으면 바로 가입하고 써 볼 수 있어요.';
}

/* 첫 화면에서 바로 보이는 답: 기본값(배민, 제육볶음)으로 계산한 한 그릇 남는 돈. 누르면 계산기로 내려간다. */
function heroAnswer(jump) {
  const ch = APPS[1];
  const { net } = deliveryParts({ ch, sale: state.price, deliv: ch.deliv, coupon: 0, pork: state.pork });
  return h('a', { class: 'lp-answer rv', href: '#lp-features', onclick: jump('lp-features') },
    h('span', { class: 'lp-answer-k' }, `예시: ${ch.label}에서 제육볶음 ${won(state.price)}에 팔면`),
    h('span', { class: 'lp-answer-v' }, '한 그릇 남는 돈 ', h('b', { class: 'lp-num' }, won(Math.round(net)))),
    h('span', { class: 'lp-answer-go' }, '내 가격으로 바꿔 보기', icon('chevron', 16)));
}

/* ─── 페이지 ─── */
export function renderLanding(root, onAuth) {
  const pub = app.pub || {};
  const start = (where) => () => {
    jx('signup_open', where, { once: false });
    openSignup({ onDone: () => { launchConfetti(); onAuth(); } });
  };
  const login = () => { jx('login_open', '', { once: false }); openLogin({ onDone: onAuth }); };
  const jump = (id) => (e) => {
    e.preventDefault();
    jx('nav', id.replace('lp-', ''));
    document.getElementById(id)?.scrollIntoView({ behavior: REDUCED() ? 'auto' : 'smooth', block: 'start' });
  };
  const cta = (label, cls = 'is-primary is-lg', where = '') => h('button', { class: `lp-btn ${cls}`, type: 'button', onclick: start(where) }, label);

  const tour = productTour();
  const show = showcase();

  const top = h('header', { class: 'lp-top' },
    h('div', { class: 'lp-wrap lp-top-in' },
      h('a', { class: 'lp-brand', href: '#/', 'aria-label': '원가다이어리 홈' }, logo()),
      h('nav', { class: 'lp-nav', 'aria-label': '소개 페이지' },
        h('a', { href: '#lp-tour', onclick: jump('lp-tour') }, '실제 화면'),
        h('a', { href: '#lp-features', onclick: jump('lp-features') }, '계산해 보기'),
        h('a', { href: '#lp-ai', onclick: jump('lp-ai') }, 'AI로 넣기'),
        h('a', { href: '#lp-start', onclick: jump('lp-start') }, '시작 방법'),
        h('a', { href: '#lp-price', onclick: jump('lp-price') }, '가격'),
        h('a', { href: '#lp-faq', onclick: jump('lp-faq') }, '자주 묻는 질문'),
        h('a', { href: '/guide' }, '안내 글')),
      h('div', { class: 'lp-top-act' },
        h('a', { class: 'lp-top-guide', href: '/guide' }, '안내 글'),
        h('button', { class: 'lp-btn is-ghost is-sm', type: 'button', onclick: login }, '로그인'),
        h('button', { class: 'lp-btn is-primary is-sm', type: 'button', onclick: start('위쪽 회원가입') }, '회원가입'))));

  const page = h('div', { class: 'lp' },
    top,
    h('main', { id: 'main' },
      /* 히어로 */
      h('section', { class: 'lp-hero', 'aria-labelledby': 'lp-hero-t', 'data-jx': 'hero' },
        h('div', { class: 'lp-wrap lp-hero-in' },
          h('div', { class: 'lp-hero-copy' },
            h('p', { class: 'lp-eyebrow rv' }, '배달하는 식당 사장님을 위한 원가 계산기'),
            h('h1', { id: 'lp-hero-t', class: 'rv' }, '배달 한 그릇,', h('br'), h('span', { class: 'lp-hl' }, '수수료 떼면'), h('br'), '얼마 남나요?'),
            h('p', { class: 'lp-lead rv' }, '배달앱 수수료, 배달비, 재료비까지 빼면 한 그릇에 실제로 얼마 남는지 보여 드려요.'),
            heroAnswer(jump),
            h('div', { class: 'lp-cta-row rv' },
              h('a', { class: 'lp-btn is-primary is-lg', href: '#lp-features', onclick: jump('lp-features') }, '가입 없이 계산해 보기'),
              cta('시작하기', 'is-ghost is-lg', '맨 위 시작하기')),
            h('ul', { class: 'lp-proof rv' },
              h('li', null, icon('check', 16), '모든 기능 무료'),
              h('li', null, icon('check', 16), '개수 제한 없음'),
              h('li', null, icon('check', 16), '가입하면 예시 가게로 둘러보기'))),
          h('div', { class: 'lp-hero-art rv' }, tour))),

      /* 기능 쇼케이스 */
      h('section', { class: 'lp-sec is-tint', id: 'lp-features', 'aria-labelledby': 'lp-feat-t', 'data-jx': 'features' },
        h('div', { class: 'lp-wrap' },
          h('div', { class: 'lp-sec-h rv' },
            h('h2', { id: 'lp-feat-t' }, '가입 없이 바로 계산해 보세요'),
            h('p', null, '판매가, 배달비, 쿠폰을 바꾸면 한 그릇에 남는 돈이 바로 바뀌어요. 앱과 같은 계산식이에요.')),
          h('div', { class: 'rv' }, show))),

      /* AI 비서 사용 예시 */
      h('section', { class: 'lp-sec', id: 'lp-ai', 'aria-labelledby': 'lp-ai-t', 'data-jx': 'ai' },
        h('div', { class: 'lp-wrap' },
          h('div', { class: 'lp-sec-h rv' },
            h('p', { class: 'lp-eyebrow' }, '사용 예시'),
            h('h2', { id: 'lp-ai-t' }, 'AI 비서에게 한마디면', h('br'), '식자재와 메뉴가 들어가요'),
            h('p', null, '하나하나 입력할 시간이 없으면 쓰던 AI 비서에게 맡기세요. 실제 화면으로 보거나, 한눈에 정리한 그림으로 보세요.')),
          aiExample())),

      /* 공감 */
      h('section', { class: 'lp-sec', 'aria-labelledby': 'lp-pain-t', 'data-jx': 'pain' },
        h('div', { class: 'lp-wrap' },
          h('div', { class: 'lp-sec-h rv' },
            h('h2', { id: 'lp-pain-t' }, '이런 고민, 해보신 적 있으신가요?')),
          h('div', { class: 'lp-pains' },
            [
              ['trend', '“삼겹살 가격이 올랐는데, 메뉴 가격은 그대로?”', '원가 변동을 바로 파악하고, 판매가를 조정할 시점을 놓치지 마세요.'],
              ['receipt', '“영수증이 여기저기 흩어져서 원가 계산을 못 하고 있어요”', '영수증·거래명세서를 한곳에 모아 메뉴별 원가를 자동으로 계산해 드려요.'],
              ['list', '“마진이 얼마인지 감으로만 알고 있어요”', '숫자로 정확한 마진율을 확인하고, 자신 있게 가격을 정하세요.'],
            ].map(([ic, q, c], i) => h('article', { class: 'lp-pain rv', style: { '--d': `${i * 80}ms` } },
              h('span', { class: 'lp-pain-ic' }, icon(ic, 22)),
              h('h3', null, q),
              h('p', null, c)))))),

      /* 시작 방법 */
      h('section', { class: 'lp-sec', id: 'lp-start', 'aria-labelledby': 'lp-start-t', 'data-jx': 'start' },
        h('div', { class: 'lp-wrap' },
          h('div', { class: 'lp-sec-h rv' },
            h('h2', { id: 'lp-start-t' }, '이렇게 시작해요'),
            h('p', null, '가입하면 예시 가게 데이터로 먼저 둘러볼 수 있어요. 내 가게 숫자는 편한 방법으로 넣으면 돼요.')),
          h('div', { class: 'rv' }, startSteps()))),

      /* 하는 일·안 하는 일 */
      h('section', { class: 'lp-sec is-tint', 'aria-labelledby': 'lp-scope-t', 'data-jx': 'scope' },
        h('div', { class: 'lp-wrap' },
          h('div', { class: 'lp-sec-h rv' },
            h('h2', { id: 'lp-scope-t' }, '단가와 원가율, 이것만 제대로'),
            h('p', null, '재고·발주까지 다 하려다 숫자가 틀리는 것보다, 원가 하나를 정확하게 보는 데 집중했어요.')),
          h('div', { class: 'lp-scope' },
            h('div', { class: 'lp-scope-yes rv' }, h('h3', null, '이런 건 잘해요'), h('ul', null,
              ['식자재 단가와 가격 변동 이력', '수율을 반영한 실제 사용 단가', '메뉴별 원가율·남는 돈·권장 판매가', '육수·양념장·반죽 같은 미리 만든 재료 원가', '배달앱 수수료를 뺀 배달 손익', '고정비·직원 급여로 손익분기 매출', '엑셀·CSV 가져오기와 내려받기'].map((t) => h('li', null, icon('check', 16), t)))),
            h('div', { class: 'lp-scope-no rv' }, h('h3', null, '이건 안 해요'), h('ul', null,
              ['재고 수량 관리', '발주·주문', 'POS·배달앱 자동 연동', '세금계산서 발행'].map((t) => h('li', null, icon('x', 16), t))))))),

      /* 가격 */
      h('section', { class: 'lp-sec', id: 'lp-price', 'aria-labelledby': 'lp-price-t', 'data-jx': 'price' },
        h('div', { class: 'lp-wrap' },
          h('div', { class: 'lp-price rv' },
            h('div', { class: 'lp-price-l' },
              h('h2', { id: 'lp-price-t' }, '가격'),
              h('p', { class: 'lp-price-big' }, h('span', null, '0'), '원'),
              h('p', { class: 'lp-price-head' }, '체험판도, 개수 제한도, 기간도 없습니다'),
              h('p', null, DONATE_ENABLED
                ? '원가다이어리의 모든 기능은 무료입니다. 광고와 후원으로만 운영되기 때문에 사장님은 아무 비용 없이 사용하실 수 있습니다.'
                : '원가다이어리의 모든 기능은 무료입니다. 운영비는 사장님 화면을 가리지 않는 광고, 제휴로 마련하고, 가게 데이터는 팔지 않습니다.'),
              cta('시작하기', 'is-accent is-lg', '가격 시작하기')),
            h('ul', { class: 'lp-price-r' },
              h('li', null, icon('check', 18), '식자재·메뉴 등록 개수 제한 없음'),
              h('li', null, icon('check', 18), '가격 이력과 원가 알림'),
              h('li', null, icon('check', 18), '배달 손익·손익분기·직원 급여 계산'),
              h('li', null, icon('check', 18), '언제든 엑셀(CSV)로 내려받기'))))),

      /* 자주 묻는 질문 */
      h('section', { class: 'lp-sec is-tint', id: 'lp-faq', 'aria-labelledby': 'lp-faq-t', 'data-jx': 'faq' },
        h('div', { class: 'lp-wrap lp-faq-wrap' },
          h('div', { class: 'lp-sec-h is-left rv' },
            h('h2', { id: 'lp-faq-t' }, '자주 묻는 질문'),
            h('p', null, '바라는 점이나 불편한 점은 맨 아래 개선사항 요청으로 남겨 주세요.')),
          h('div', { class: 'rv' }, faqList()))),

      /* 마지막 권유 + 개선사항 요청 */
      h('section', { class: 'lp-sec lp-final', 'aria-labelledby': 'lp-final-t', 'data-jx': 'final' },
        h('div', { class: 'lp-wrap' },
          h('div', { class: 'lp-final-in rv' },
            h('h2', { id: 'lp-final-t' }, '메뉴 하나로', h('br'), '시작해 보세요'),
            h('p', null, socialLine(pub)),
            h('div', { class: 'lp-cta-row is-center' }, cta('시작하기', 'is-accent is-lg', '맨 아래 시작하기'))),
          h('details', { class: 'lp-lead-box rv', ontoggle: (e) => { if (e.currentTarget.open) jx('feedback_open'); } },
            h('summary', null, h('span', null, h('b', null, '개선사항 요청'), ' 있었으면 하는 기능, 불편한 점을 알려 주세요'), h('span', { class: 'lp-faq-ic', 'aria-hidden': 'true' })),
            feedbackForm({ btnClass: 'lp-btn is-primary', formClass: 'lp-form', page: 'landing' }))))),

    h('footer', { class: 'lp-foot', 'data-jx': 'foot' },
      h('div', { class: 'lp-wrap lp-foot-in' },
        h('span', { class: 'lp-brand is-sm' }, logo(), pub.business_name && pub.business_name !== '원가다이어리' ? h('span', null, pub.business_name) : null),
        pub.contact_email ? h('a', { href: `mailto:${pub.contact_email}` }, pub.contact_email) : null,
        h('a', { class: 'lp-link', href: '/guide/no-profit' }, '남는 게 없을 때'),
        h('a', { class: 'lp-link', href: '/guide/delivery-profit' }, '배달 손익 계산'),
        h('a', { class: 'lp-link', href: '/guide/cost-calculation' }, '원가계산 방법'),
        h('a', { class: 'lp-link', href: '/guide/cost-calculator' }, '원가계산기'),
        h('a', { class: 'lp-link', href: '/guide/restaurant-cost' }, '음식점 원가 계산법'),
        h('a', { class: 'lp-link', href: '/guide/menu-cost-rate' }, '메뉴 원가율 계산법'),
        h('a', { class: 'lp-link', href: '/guide/receipt-management' }, '영수증 관리법'),
        h('a', { class: 'lp-link', href: '/about' }, '서비스 소개'),
        h('button', { class: 'lp-link', type: 'button', onclick: openTerms }, '이용약관'),
        h('button', { class: 'lp-link', type: 'button', onclick: openDataNotice }, h('b', null, '개인정보처리방침')),
        h('button', { class: 'lp-link', type: 'button', onclick: openCookieSettings }, '쿠키 설정'))),

    /* 모바일: 스크롤하면 아래에 붙는 가입 버튼 */
    h('div', { class: 'lp-dock', 'aria-hidden': 'true' },
      h('button', { class: 'lp-btn is-primary is-lg', type: 'button', tabindex: '-1', onclick: start('휴대폰 아래 고정 버튼') }, '시작하기')));

  root.replaceChildren(page);

  requestAnimationFrame(() => {
    show.moveInk();
    window.addEventListener('resize', show.moveInk, { passive: true });
    reveal(page);
    // 실제 화면 둘러보기는 화면에 보일 때부터 자동으로 넘긴다
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { io.disconnect(); tour.start(); }
    }, { threshold: 0.3 });
    io.observe(tour);
    // 헤더 그림자, 모바일 하단 가입 버튼
    const hero = page.querySelector('.lp-hero');
    const final = page.querySelector('.lp-final');
    const dock = page.querySelector('.lp-dock');
    let heroOut = false; let finalIn = false;
    const sync = () => dock.classList.toggle('is-on', heroOut && !finalIn);
    new IntersectionObserver(([e]) => { top.classList.toggle('is-stuck', !e.isIntersecting); }, { rootMargin: '-1px 0px 0px 0px', threshold: 0 })
      .observe(page.querySelector('.lp-hero-copy'));
    new IntersectionObserver(([e]) => { heroOut = !e.isIntersecting; sync(); }).observe(hero.querySelector('.lp-cta-row'));
    new IntersectionObserver(([e]) => { finalIn = e.isIntersecting; sync(); }).observe(final);
    spotlight(page);
    watchSections(page);
  });
}

function reveal(root) {
  const els = root.querySelectorAll('.rv');
  if (REDUCED() || !('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('is-in')); return; }
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  els.forEach((el) => io.observe(el));
}

/* 마우스를 쓰는 기기에서만: 카드 위 커서를 따라오는 은은한 빛 */
function spotlight(root) {
  if (REDUCED() || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  root.addEventListener('pointermove', (e) => {
    const card = e.target.closest?.('.lp-pain, .lp-panel, .lp-price');
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - r.left}px`);
    card.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });
}

/* 가입 직후 축하 효과 */
function launchConfetti() {
  if (REDUCED()) return;
  const colors = ['#D97706', '#B45309', '#92400E', '#F5C060', '#166534'];
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '9999' });
  canvas.width = window.innerWidth; canvas.height = window.innerHeight;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const pieces = Array.from({ length: 110 }, () => ({
    x: Math.random() * canvas.width, y: -20 - Math.random() * 100, w: 8 + Math.random() * 8, h: 4 + Math.random() * 6,
    rot: Math.random() * Math.PI * 2, vx: (Math.random() - 0.5) * 4, vy: 3 + Math.random() * 4, vr: (Math.random() - 0.5) * 0.2,
    color: colors[Math.floor(Math.random() * colors.length)], alpha: 1,
  }));
  let frame = 0;
  (function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let alive = false;
    pieces.forEach((p) => {
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      if (frame > 60) p.alpha -= 0.015;
      if (p.y < canvas.height + 20 && p.alpha > 0) alive = true;
      ctx.save(); ctx.globalAlpha = Math.max(0, p.alpha); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
    });
    frame++;
    if (alive) requestAnimationFrame(draw); else canvas.remove();
  })();
}
