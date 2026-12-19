/* 처음 시작: 메뉴 하나 원가 내보기(#/start).
   빈 가게도 한 화면에서 끝나게 한다: 메뉴 이름 찾기 → 필요한 재료와 1인분 양이 채워짐 →
   재료마다 "얼마에 얼마나 샀는지"만 적기 → 판매가 → 한 그릇 재료비와 남는 돈이 바로 보임 → 저장.
   저장은 /api/recipe/confirm 하나로 식자재(첫 가격 포함)와 메뉴를 함께 만든다.
   판매가 아래에서 배달앱을 고르면 수수료와 배달비를 뺀 배달 한 건 남는 돈도 같이 보여 주고,
   저장할 때 그 앱을 켠다(첫 화면에서 배달 계산을 보고 가입한 사장님이 같은 숫자를 바로 다시 보게). */
import { h, api, app, numInput, selectOf, parseNum, n0, nT, nPrice, busy, toast, errMsg, go, fill, UI_UNITS } from './core.js';
import { effUnitCost, offerApps, toEnable, deliveryLine } from './calc.js';
import { localSuggest } from './ui.js';

const BASE = { g: 1, kg: 1000, ml: 1, L: 1000, 개: 1 };
const KIND_OF = { g: 'g', kg: 'g', ml: 'ml', L: 'ml', 개: 'ea' };
const PACK_DEFAULT = { g: [1, 'kg'], ml: [1, 'L'], ea: [1, '개'] };
const QTY_UNIT = { g: 'g', ml: 'ml', ea: '개' };
export const QUICK_MENUS = ['김치찌개', '제육볶음', '된장찌개', '떡볶이', '돈까스', '김밥', '비빔밥', '짜장면'];

const DISP = { g: ['kg', 1000], ml: ['L', 1000], ea: ['개', 1] };

export async function render(box) {
  const canWrite = app.me.plan.writable;
  let tpl = null;
  let lines = [];
  let saveKey = '';
  let saved = false;
  // 이미 넣어 둔 식자재는 그 단가로 바로 계산한다(산 가격을 다시 적지 않게).
  // 배달앱 요율은 못 받아 와도 원가 계산은 그대로 되게 빈 목록으로 둔다.
  const [mine, chanItems] = await Promise.all([
    api('/api/ingredients').then((r) => r.items).catch(() => []),
    api('/api/channels').then((r) => r.items).catch(() => []),
  ]);
  const apps = offerApps(chanItems);
  const pickedApps = new Set(apps.filter((a) => a.on).map((a) => a.key)); // 이미 켜 둔 앱은 늘 계산한다
  const target = app.me.settings.target_cost_ratio;
  const vat = app.me.settings.vat_mode;
  const mineById = new Map(mine.map((i) => [i.id, i]));
  const mineByName = new Map(mine.map((i) => [i.name, i]));

  const findIn = h('input', { class: 'input', type: 'search', maxLength: 60, autocomplete: 'off', placeholder: '예: 김치찌개, 제육볶음, 떡볶이', 'aria-label': '메뉴 이름' });
  const findList = h('div', { class: 'find-list', role: 'list' });
  const step2 = h('div', { hidden: true });
  const blankRow = h('div');
  let seq = 0;
  let timer;

  async function search() {
    const my = ++seq;
    const q = findIn.value.trim();
    if (!q) { fill(findList); fill(blankRow); return; }
    let res;
    try { res = await api(`/api/recipe/search?q=${encodeURIComponent(q)}`); } catch (e) { if (my === seq) fill(findList, h('p', { class: 'small muted' }, errMsg(e))); return; }
    if (my !== seq) return;
    fill(findList, ...(res.items.length
      ? res.items.slice(0, 6).map((it) => h('button', { class: 'find-item', type: 'button', role: 'listitem', disabled: !canWrite, onclick: (ev) => pick(it, ev.currentTarget) },
        h('b', null, it.name), h('span', { class: 'xs muted' }, it.count ? `재료 ${it.count}가지` : it.source)))
      : [h('p', { class: 'small muted' }, '맞는 메뉴를 못 찾았어요. 비슷한 이름으로 찾아보거나, 이 이름으로 빈 메뉴를 만들어 재료를 하나씩 넣어 주세요.')]));
    // 2026-12-15: 음료처럼 기본 레시피에 없는 메뉴는 여기서 막혀 그냥 나갔다. 찾은 게 있어도 내 메뉴가 아닐 수 있으니 늘 둔다.
    fill(blankRow, h('button', { class: 'btn ghost sm qs-blank', type: 'button', disabled: !canWrite, onclick: () => startBlank(q) }, `'${q}' 이름으로 빈 메뉴 만들기`));
  }
  findIn.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 200); });
  // 무엇을 쳐야 할지 몰라 멈추지 않게, 많이 파는 메뉴는 한 번에 눌러 시작한다(홈의 메뉴 버튼과 같은 목록)
  const quick = h('div', { class: 'ob-menus qs-quick', 'aria-label': '많이 파는 메뉴' },
    QUICK_MENUS.map((name) => h('button', { class: 'ob-menu', type: 'button', disabled: !canWrite, onclick: () => quickPick(name) }, name)));
  async function quickPick(name) {
    findIn.value = name;
    await search();
    const exact = [...findList.querySelectorAll('.find-item')].find((b) => b.querySelector('b')?.textContent === name);
    if (exact && !exact.disabled) exact.click();
  }
  findIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); search(); } });

  async function pick(it, btn) {
    let t;
    try { t = await busy(btn, () => api(`/api/recipe/template?id=${encodeURIComponent(it.id)}`)); } catch (e) { toast(errMsg(e), 'err'); return; }
    if (!t || !t.lines.length) { toast('이 메뉴는 재료 정보가 없어요. 다른 메뉴를 골라 주세요.', 'err'); return; }
    tpl = t;
    saveKey = `qs-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    lines = t.lines.map(lineRow);
    fill(findList);
    fill(blankRow);
    quick.hidden = true;
    findIn.value = t.name;
    drawStep2();
    step2.hidden = false;
    step2.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function startBlank(q) {
    tpl = { name: q.slice(0, 60), category: '', lines: [] };
    saveKey = `qs-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    lines = [];
    fill(findList);
    fill(blankRow);
    quick.hidden = true;
    findIn.value = tpl.name;
    drawStep2();
    step2.hidden = false;
    addName.focus();
  }

  /* 재료 한 줄: 1인분 양(고칠 수 있음) + 산 양·단위·가격. 가격을 비우면 원가에서 빠진다.
     이미 단가가 있는 내 식자재면 산 가격 칸 대신 그 단가로 계산한다. */
  function lineRow(l) {
    const kind = l.kind || KIND_OF[l.unit] || 'g';
    const [ps, pu] = PACK_DEFAULT[kind];
    const own = (l.match && mineById.get(l.match.id)) || mineByName.get(l.name) || null;
    const row = { l, kind, on: true, own: own && own.kind === kind && own.unit_price != null ? own : null };
    row.qty = numInput({ value: l.qty != null ? nT(l.qty) : '', placeholder: '양', 'aria-label': `${l.name} 1인분 양` });
    row.packSize = numInput({ value: String(ps), 'aria-label': `${l.name} 산 양` });
    row.packUnit = selectOf(UI_UNITS[kind], pu, { 'aria-label': `${l.name} 산 단위` });
    row.price = numInput({ placeholder: '산 가격', 'aria-label': `${l.name} 산 가격(원)` });
    row.cost = h('span', { class: 'qs-cost num' }, '–');
    const drop = h('button', { class: 'qs-drop', type: 'button', 'aria-label': `${l.name} 빼기`, title: '이 재료 빼기' }, '×');
    row.el = h('li', { class: 'qs-line' },
      h('div', { class: 'qs-line-h' }, h('b', null, l.name), row.cost, drop),
      h('div', { class: 'qs-buy' },
        h('span', { class: 'qs-lab' }, '1인분'), row.qty, h('span', { class: 'qs-u' }, QTY_UNIT[kind])),
      row.own
        ? h('p', { class: 'xs muted qs-own' }, `내 식자재 단가 ${nPrice(row.own.display_price)}원/${row.own.display_unit}로 계산해요.`)
        : h('div', { class: 'qs-buy' },
          h('span', { class: 'qs-lab' }, '산 것'), row.packSize, row.packUnit, h('span', { class: 'qs-u' }, '에'),
          row.price, h('span', { class: 'qs-u' }, '원')));
    drop.addEventListener('click', () => {
      row.on = !row.on;
      row.el.classList.toggle('is-off', !row.on);
      drop.textContent = row.on ? '×' : '다시 넣기';
      drop.setAttribute('aria-label', row.on ? `${l.name} 빼기` : `${l.name} 다시 넣기`);
      recalc();
    });
    for (const el of [row.qty, row.packSize, row.packUnit, row.price]) el.addEventListener('input', recalc);
    row.packUnit.addEventListener('change', recalc);
    return row;
  }

  function lineCost(r) {
    const qty = parseNum(r.qty.value);
    if (r.own) return qty > 0 ? qty * effUnitCost(r.own.unit_price, r.own.yield_pct) : null;
    const size = parseNum(r.packSize.value);
    const price = parseNum(r.price.value);
    if (!(qty > 0 && size > 0 && price > 0)) return null;
    return (qty * BASE[QTY_UNIT[r.kind]]) / (size * BASE[r.packUnit.value]) * price;
  }

  const sale = numInput({ placeholder: '예: 9,000', 'aria-label': '판매가(원)' });
  sale.addEventListener('input', recalc);
  const result = h('div', { class: 'qs-result', role: 'status', 'aria-live': 'polite' });
  const save = h('button', { class: 'btn is-lg', type: 'button', disabled: !canWrite }, '이 메뉴 저장하고 자세히 보기');

  /* 배달앱 고르기: 아직 안 켠 앱만 묻는다. 누르면 그 앱의 지금 요율(안 맞췄으면 기본 요율)로 바로 계산한다. */
  const askApps = apps.filter((a) => !a.on);
  const appsRow = askApps.length
    ? h('div', { class: 'qs-apps', role: 'group', 'aria-label': '배달앱 고르기' },
      h('span', { class: 'qs-apps-q' }, '배달앱에서도 파세요?'),
      askApps.map((a) => {
        const b = h('button', { class: 'chip qs-app', type: 'button', 'aria-pressed': 'false', disabled: !canWrite }, a.short);
        b.addEventListener('click', () => {
          if (pickedApps.has(a.key)) pickedApps.delete(a.key); else pickedApps.add(a.key);
          b.setAttribute('aria-pressed', String(pickedApps.has(a.key)));
          recalc();
        });
        return b;
      }))
    : null;

  /* 재료 더하기: 템플릿에 없는 내 재료(순살, 소스 등)나 빈 메뉴의 재료를 한 줄씩 넣는다. */
  const addName = h('input', { class: 'input', type: 'text', maxLength: 60, autocomplete: 'off', placeholder: '재료 이름 (예: 순살)', 'aria-label': '더할 재료 이름' });
  const addKind = selectOf([['g', '무게(g)'], ['ml', '부피(ml)'], ['ea', '개수(개)']], 'g', { 'aria-label': '재는 방법' });
  // 내 식자재 이름이면 그 재는 방법으로 맞추고, 다른 이름으로 바꾸면 다시 무게로 돌린다.
  let autoKind = false;
  addName.addEventListener('input', () => {
    const o = mineByName.get(addName.value.trim());
    if (o) { addKind.value = o.kind; autoKind = true; } else if (autoKind) { addKind.value = 'g'; autoKind = false; }
  });
  addKind.addEventListener('change', () => { autoKind = false; });
  const addBtn = h('button', { class: 'btn ghost sm', type: 'button', disabled: !canWrite }, '+ 재료 더하기');
  const addBox = h('div', { class: 'qs-add' }, localSuggest(addName, mine.map((i) => i.name)), addKind, addBtn);
  const linesBox = h('ul', { class: 'qs-lines' });
  const countLine = h('span', { class: 'sub' });
  function addLine() {
    const nm = addName.value.trim().slice(0, 60);
    if (!nm) { addName.focus(); return; }
    if (lines.some((r) => r.l.name === nm && r.on)) { toast(`'${nm}'은(는) 이미 들어 있어요.`, 'err'); return; }
    const o = mineByName.get(nm);
    const kind = o ? o.kind : addKind.value;
    const r = lineRow({ name: nm, qty: null, kind, unit: QTY_UNIT[kind], user: true });
    lines.push(r);
    linesBox.append(r.el);
    addName.value = '';
    addKind.value = 'g';
    autoKind = false;
    countLine.textContent = `재료 ${lines.length}가지`;
    recalc();
    r.qty.focus();
  }
  addBtn.addEventListener('click', addLine);
  addName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addLine(); } });
  save.addEventListener('click', () => onSave());

  function recalc() {
    let total = 0;
    let missing = 0;
    for (const r of lines) {
      const c = r.on ? lineCost(r) : null;
      r.cost.textContent = !r.on ? '뺌' : c == null ? '가격 없음' : `1인분 ${n0(c)}원`;
      if (!r.on) continue;
      if (c == null) missing += 1; else total += c;
    }
    const price = parseNum(sale.value);
    const used = lines.filter((r) => r.on).length;
    if (!used) { fill(result, h('p', { class: 'muted' }, '재료를 하나 이상 넣어 주세요.')); return; }
    const kids = [
      h('div', { class: 'qs-big' }, h('span', null, '한 그릇 재료비'), h('b', { class: 'num' }, `${n0(total)}원`)),
    ];
    if (price > 0) {
      const left = price - total;
      kids.push(
        h('div', { class: 'qs-big' }, h('span', null, '재료비 빼고 남는 돈'), h('b', { class: `num${left < 0 ? ' qs-neg' : ''}` }, `${n0(left)}원`)),
        h('div', { class: 'qs-big' }, h('span', null, '원가율'), h('b', { class: 'num' }, `${nT(Math.round((total / price) * 1000) / 10)}%`)));
    } else {
      kids.push(h('p', { class: 'small muted' }, '판매가를 넣으면 남는 돈과 원가율이 나와요.'));
    }
    const chosen = chanItems.filter((c) => pickedApps.has(c.key));
    const dl = chosen.map((c) => [c, deliveryLine(total, price, c, target, vat)]).filter(([, d]) => d);
    for (const [c, d] of dl) {
      const st = c.state;
      kids.push(
        h('div', { class: 'qs-big' }, h('span', null, `${d.short} 배달 한 건에 남는 돈`), h('b', { class: `num${d.profit < 0 ? ' qs-neg' : ''}` }, `${n0(d.profit)}원`)),
        h('p', { class: 'xs muted qs-dl' },
          `중개이용료 ${nT(st.fee_pct)}%, 결제수수료 ${nT(st.pay_pct)}%${st.delivery_fee > 0 ? `, 배달비 ${n0(st.delivery_fee)}원` : ''} 기준으로 ${n0(d.charges)}원을 떼요${st.vat_extra && vat !== 'excl' ? '(부가세 포함)' : ''}.`,
          d.recommended_price > price ? ` 목표 원가율 ${nT(target)}%에 맞추려면 배달 판매가는 ${n0(d.recommended_price)}원이에요.` : ''));
    }
    if (missing) kids.push(h('p', { class: 'small qs-warn' }, `가격을 안 넣은 재료 ${missing}가지는 재료비에서 빠졌어요. 나중에 명세서로 채워도 돼요.`));
    if (dl.length) {
      const basic = dl.some(([c]) => !c.configured);
      const unsure = dl.filter(([c]) => !c.configured && !c.fee_verified).map(([, d]) => d.short);
      kids.push(h('p', { class: 'xs muted' },
        basic ? '배달은 기본 요율로 계산한 값이라 우리 가게와 다를 수 있어요. 저장하면 고른 앱이 켜지고, 요율은 \'배달앱 수수료\'에서 맞출 수 있어요.' : '배달은 배달앱 수수료에 넣어 둔 요율로 계산했어요.',
        unsure.length ? ` ${unsure.join(', ')} 요율은 공식 안내에서 확인하지 못한 값이니 정산내역서와 맞춰 보세요.` : ''));
    } else if (askApps.length && !pickedApps.size) {
      kids.push(h('p', { class: 'xs muted' }, '배달앱을 고르면 수수료와 배달비를 뺀 배달 한 건 남는 돈도 나와요.'));
    }
    kids.push(h('p', { class: 'xs muted' }, '1인분 양은 보통 어림값이에요. 저장한 뒤 메뉴 화면에서 고칠 수 있어요.'));
    fill(result, ...kids);
  }

  async function onSave() {
    const on = lines.filter((r) => r.on);
    if (!on.length) { toast('재료를 하나 이상 넣어 주세요.', 'err'); return; }
    const body = {
      name: (findIn.value.trim() || tpl.name).slice(0, 60),
      price: Math.max(0, parseNum(sale.value) || 0),
      category: tpl.category || '',
      lines: [],
    };
    for (const r of on) {
      const qty = parseNum(r.qty.value);
      if (!(qty > 0)) { toast(`'${r.l.name}' 1인분 양을 확인해 주세요.`, 'err'); r.qty.focus(); return; }
      const ln = { apply: true, name: r.l.name, qty, unit: QTY_UNIT[r.kind], estimated: !r.l.user, qty_low: r.l.qty_low || null, qty_high: r.l.qty_high || null };
      const price = r.own ? 0 : parseNum(r.price.value);
      const size = parseNum(r.packSize.value);
      if (r.own) ln.ingredient_id = r.own.id;
      if (price > 0) {
        if (!(size > 0)) { toast(`'${r.l.name}' 산 양을 확인해 주세요.`, 'err'); r.packSize.focus(); return; }
        Object.assign(ln, { pack_size: size, pack_unit: r.packUnit.value, pack_price: price });
      }
      if (!r.own && r.l.match && r.l.match.id) ln.ingredient_id = r.l.match.id;
      body.lines.push(ln);
    }
    let res;
    let appFail = 0;
    try {
      res = await busy(save, async () => {
        const r = await api('/api/recipe/confirm', { method: 'POST', body, key: saveKey });
        // 고른 배달앱을 켠다. 메뉴는 이미 저장됐으니 여기서 실패해도 메뉴 화면으로 간다.
        for (const t of toEnable(chanItems, [...pickedApps])) {
          try { await api(`/api/channels/${t.key}`, { method: 'PUT', body: t.body }); } catch { appFail += 1; }
        }
        return r;
      });
    } catch (e) { toast(errMsg(e), 'err'); return; }
    saved = true;
    if (appFail) toast(`'${res.item.name}' 메뉴는 저장했어요. 배달앱은 켜지 못했으니 메뉴 화면의 수수료 설정에서 켜 주세요.`, 'err');
    else toast(`'${res.item.name}' 메뉴를 저장했어요.`);
    go(`#/menus/${res.item.id}`);
  }

  function drawStep2() {
    linesBox.replaceChildren(...lines.map((r) => r.el));
    countLine.textContent = lines.length ? `재료 ${lines.length}가지` : '재료를 더해 주세요';
    fill(step2,
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '2. 재료는 얼마에 샀나요?'), countLine),
        h('p', { class: 'small muted' }, '최근에 산 묶음 그대로 적으면 돼요. 예: 양파 15kg에 18,000원. 모르는 건 비워 두세요. 빠진 재료는 아래에서 더하고, 안 쓰는 재료는 ×로 빼세요.'),
        linesBox,
        addBox),
      h('section', { class: 'sheet' },
        h('div', { class: 'sheet-h' }, h('h2', null, '3. 판매가')),
        h('label', { class: 'qs-sale' }, h('span', null, `${tpl.name} 한 그릇`), sale, h('span', null, '원')),
        appsRow,
        result,
        h('div', { style: 'margin-top:14px' }, save)));
    recalc();
    first = snap();
  }
  // 재료나 가격을 넣다가 저장 안 하고 나가면 한 번 묻는다(main.js). 2026-12-15: 여기서 넣은 걸 잃은 사장님이 있었다.
  const snap = () => JSON.stringify([findIn.value, sale.value, [...pickedApps], lines.map((r) => [r.l.name, r.on, r.qty.value, r.packSize.value, r.packUnit.value, r.price.value])]);
  let first = null;
  app.leaveGuard = () => canWrite && !saved && !!tpl && first !== null && snap() !== first;

  box.append(
    h('div', { class: 'page-h' }, h('h1', null, '메뉴 하나 원가 내보기', h('span', { class: 'sub' }, '3분이면 돼요'))),
    h('section', { class: 'sheet' },
      h('div', { class: 'sheet-h' }, h('h2', null, '1. 어떤 메뉴를 파세요?')),
      h('p', { class: 'small muted' }, '아래에서 고르거나 메뉴 이름을 치면 필요한 재료와 보통 1인분 양을 채워 드려요.'),
      quick, findIn, findList, blankRow),
    step2,
    h('p', { class: 'xs muted', style: 'margin:12px 4px' }, '다른 방법으로 시작하려면 ', h('a', { href: '#/' }, '홈'), '으로 돌아가세요.'));
  // 홈에서 메뉴 이름을 누르고 왔으면 그 메뉴를 바로 고른 상태로 연다(이름이 딱 맞는 게 없으면 검색 결과만 보여 준다).
  let picked = '';
  try { picked = sessionStorage.getItem('cd-qs-pick') || ''; sessionStorage.removeItem('cd-qs-pick'); } catch { /* 빈 검색 칸 */ }
  if (picked) {
    findIn.value = picked;
    quickPick(picked);
  } else if (!window.matchMedia('(pointer: coarse)').matches) setTimeout(() => findIn.focus(), 50); // 휴대폰은 자판이 메뉴 버튼을 가려서 커서를 안 둔다
}
