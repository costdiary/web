/* 메뉴: 목록(원가율 순)과 편집(재료·양 입력 → 원가율·권장 판매가·배달앱 손익 즉시 계산) */
import {
  h, api, app, field, numInput, selectOf, parseNum, n0, n1, n3, nT, confirmDialog, busy, toast, errMsg,
  UNIT, UI_UNITS, ALL_UNITS, icon, go, refreshRoute, fill, openDialog,
} from './core.js';
import { marginBar, stamp, num, emptyBlock, stmt, sgn, localSuggest } from './ui.js';
import { menuTotals, channelResult, flatChannel, effUnitCost } from './calc.js';
import { menuTabs } from './menutabs.js';
import { openIngredientEditor } from './ingredients.js';
import { SIZE_GROUPS, sizeLabel, sizedName, suggestScale, sameNameMenus } from './menusize.js';

/* 메뉴 추천(ideas.js)에서 '이 메뉴 만들어 보기'를 누르면 새 메뉴 화면을 이 값으로 미리 채워 연다. */
let draft = null;
export function openDraft(d) {
  draft = d;
  go('#/menus/new');
}

/* ------------------------------------------------------------ 목록 */

const lossChannels = (m) => (m.delivery?.channels ?? []).filter((c) => c.profit != null && c.profit < 0);

function menuRow(m, target) {
  const est = m.estimated_count > 0;
  const loss = lossChannels(m);
  const sub = [m.category, m.item_count ? `재료 ${m.item_count}개` : '재료 없음', `판매가 ${n0(m.price)}원`].filter(Boolean).join(' · ');
  return h('li', null,
    h('a', { class: 'row', href: `#/menus/${m.id}` },
      h('div', { class: 'row-main' },
        h('span', { class: 'row-title' }, m.name, ' '), stamp(m.status),
        est ? h('span', { class: 'tag est', title: '사진으로 추정한 양이 들어 있습니다' }, '추정 포함') : null,
        h('div', { class: 'row-sub' }, sub)),
      h('div', { class: 'row-end' },
        m.cost_ratio == null
          ? h('span', { class: 'small muted' }, '판매가 없음')
          : h('span', { class: 'nu', style: 'font-size:1.375rem' }, h('span', { class: 'n' }, n1(m.cost_ratio)), h('span', { class: 'u' }, '%')),
        h('span', { class: 'xs muted' }, `재료비 ${n0(m.cost)}원`)),
      h('div', { class: 'row-wide' },
        marginBar({ ratio: m.cost_ratio, target }),
        est && m.ratio_low != null
          ? h('p', { class: 'xs muted list-note' }, '추정한 양이 들어 있어 원가율은 ', h('b', { class: 'n' }, n1(m.ratio_low)), '~', h('b', { class: 'n' }, n1(m.ratio_high)), '% 사이일 수 있습니다.')
          : null,
        m.incomplete ? h('p', { class: 'xs list-note', style: 'color:var(--red)' }, `단가가 없는 재료가 있어 원가가 실제보다 낮게 나옵니다: ${m.missing.join(', ')}`) : null,
        m.status !== 'good' && m.recommended_price && m.price_gap > 0
          ? h('p', { class: 'xs muted list-note' }, `목표 ${nT(target)}%에 맞는 판매가 `, h('b', { class: 'n' }, n0(m.recommended_price)), `원 (지금보다 +${n0(m.price_gap)}원)`)
          : null,
        loss.length
          ? h('p', { class: 'xs list-note bad' }, `배달앱에서 팔면 적자: ${loss.map((c) => `${c.short} ${sgn(c.profit)}원`).join(' · ')}`)
          : null)));
}

export async function renderList(box) {
  const { items, summary } = await api('/api/menus');
  const canWrite = app.me.plan.writable;
  const add = h('a', { class: 'btn sm', href: '#/menus/new', 'aria-disabled': String(!canWrite) }, icon('plus', 18), '메뉴 추가');
  // 사진으로 만들기 — 정확도 부족으로 비공개 처리
  // const photo = h('a', { class: 'btn ghost sm', href: '#/menus/photo', 'aria-disabled': String(!canWrite) }, icon('camera', 18), '사진으로 만들기');
  box.append(h('div', { class: 'page-h' }, h('h1', null, '메뉴', h('span', { class: 'sub' }, `${items.length}개`)), h('div', { class: 'btn-row' }, add)),
    menuTabs('#/menus'));

  if (!items.length) {
    box.append(h('section', { class: 'sheet' }, emptyBlock({
      title: '아직 등록한 메뉴가 없습니다',
      text: '메뉴마다 재료와 양을 넣으면 원가율과 권장 판매가가 계산됩니다. 쓰던 엑셀이 있으면 그대로 가져올 수도 있습니다.',
      actions: [
        h('a', { class: 'btn', href: '#/menus/new' }, '직접 입력하기'),
        h('a', { class: 'btn ghost', href: '#/import' }, '엑셀·다른 앱에서 가져오기'),
      ],
    })));
    return;
  }

  let sort = 'ratio';
  const list = h('ul', { class: 'rows' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': '정렬' });
  const paint = () => {
    const sorted = [...items].sort(sort === 'ratio'
      ? (a, b) => (b.cost_ratio ?? -1) - (a.cost_ratio ?? -1)
      : (a, b) => a.name.localeCompare(b.name, 'ko'));
    list.replaceChildren(...sorted.map((m) => menuRow(m, summary.target)));
    chips.replaceChildren(...[['ratio', '원가율 높은 순'], ['name', '이름순']].map(([k, label]) =>
      h('button', { class: 'chip', type: 'button', 'aria-pressed': String(sort === k), onclick: () => { sort = k; paint(); } }, label)));
  };
  paint();

  box.append(h('section', { class: 'sheet' },
    h('p', { class: 'small muted' }, summary.avg_cost_ratio == null ? '판매가를 넣으면 평균 원가율이 계산됩니다.'
      : [`평균 원가율 `, h('b', { class: 'n' }, n1(summary.avg_cost_ratio)), `% · 목표 ${nT(summary.target)}% 초과 ${summary.over_target}개`]),
    chips, list,
    h('div', { class: 'sheet-tools' },
      h('a', { class: 'btn ghost sm', href: '/api/export/menus.csv', download: '' }, icon('download', 18), '엑셀(CSV)로 내려받기'),
      h('a', { class: 'btn ghost sm', href: '#/import' }, '다른 앱·엑셀에서 가져오기'))));
}

/* ------------------------------------------------------------ 편집 */

export async function renderEditor(box, id) {
  const [ingRes, menuRes, chRes, allRes] = await Promise.all([
    api('/api/ingredients'),
    id ? api(`/api/menus/${id}`) : Promise.resolve(null),
    api('/api/channels'),
    api('/api/menus').catch(() => ({ items: [] })), // 이름이 겹치는 메뉴를 알려 주는 데만 쓴다
  ]);
  const others = allRes.items.map((m) => ({ id: m.id, name: m.name }));
  const ings = ingRes.items;
  const byName = new Map(ings.map((i) => [i.name, i]));
  const menu = menuRes?.item ?? null;
  const fromIdea = !id && draft ? draft : null;
  draft = null;
  const chans = chRes.items.filter((c) => c.state.enabled);
  const { target_cost_ratio: target, vat_mode: vat } = app.me.settings;
  const canWrite = app.me.plan.writable;

  const ingNames = ings.map((i) => i.name);
  const err = h('div', { class: 'form-err', role: 'alert', hidden: true });
  let saved = false; // 저장했으면 나갈 때 묻지 않는다
  const sizeDraft = fromIdea?.kind === 'size' ? fromIdea : null;
  const name = h('input', { class: 'input', type: 'text', maxLength: 60, autocomplete: 'off', value: menu?.name ?? fromIdea?.name ?? '', placeholder: '예: 제육볶음' });
  const price = numInput({ value: menu ? n3(menu.price) : fromIdea?.price ? n3(fromIdea.price) : '', placeholder: '예: 9,500' });
  const deliveryPrice = numInput({ value: menu?.delivery_price ? n3(menu.delivery_price) : '', placeholder: '비워 두면 매장 판매가' });
  const category = h('input', { class: 'input', type: 'text', maxLength: 30, autocomplete: 'off', value: menu?.category ?? fromIdea?.category ?? '', placeholder: '예: 볶음, 찌개' });
  const other = numInput({ value: menu ? n3(menu.other_cost) : '0' });
  const note = h('textarea', { class: 'textarea', maxLength: 300, placeholder: '조리법이나 1인분 기준 메모' });
  note.value = menu?.note ?? fromIdea?.note ?? '';

  /* ----- 재료 줄 ----- */
  const rowsBox = h('div', { 'aria-label': '재료 목록' });
  const rows = [];
  const defaultUnit = (kind) => ({ g: 'g', ml: 'ml', ea: '개' }[kind]);

  /* 미리 만든 재료를 장·국자로 세면(unit_label) 값은 '개' 그대로 두고 보이는 글자만 바꾼다. */
  function setUnits(r, kind) {
    const opts = kind ? UI_UNITS[kind] : ALL_UNITS;
    const label = byName.get(r.name.value.trim())?.unit_label || '개';
    const cur = r.unit.value;
    if ([...r.unit.options].map((o) => `${o.value}:${o.textContent}`).join() === opts.map((u) => `${u}:${u === '개' ? label : u}`).join()) return;
    r.unit.replaceChildren(...opts.map((u) => h('option', { value: u }, u === '개' ? label : u)));
    r.unit.value = opts.includes(cur) ? cur : (kind ? defaultUnit(kind) : 'g');
  }

  /* 사진으로 짐작한 양: 사장님이 양이나 재료를 고치면 '추정'이 풀립니다. */
  function paintEst(r) {
    r.estLine.hidden = !r.est;
    if (!r.est) return;
    const rng = r.low != null && r.high != null && r.low !== r.high ? `${n3(r.low)}~${n3(r.high)}${r.unit.value}` : '';
    const what = r.estNote || '사진으로 짐작한 양입니다';
    fill(r.estLine,
      h('span', { class: 'tag est' }, '추정'),
      h('span', null, rng ? `${what} (범위 ${rng})` : what),
      h('button', { class: 'link-btn', type: 'button', disabled: !canWrite, onclick: () => { confirmEst(r); recalc(); } }, '이 양으로 확정'));
  }
  function confirmEst(r) {
    r.est = false;
    r.low = null;
    r.high = null;
    paintEst(r);
  }

  function addRow(pre = {}) {
    const r = {
      est: !!pre.estimated, low: pre.qty_low ?? null, high: pre.qty_high ?? null, estNote: pre.est_note || '',
      name: h('input', { class: 'input', type: 'text', autocomplete: 'off', placeholder: '재료 이름', 'aria-label': '재료 이름', value: pre.name ?? '' }),
      qty: numInput({ placeholder: '양', 'aria-label': '사용량', value: pre.qty != null ? n3(pre.qty) : '' }),
      unit: selectOf(ALL_UNITS, 'g', { 'aria-label': '단위' }),
      cost: h('span', { class: 'm-cost muted' }, '–'),
      estLine: h('div', { class: 'm-est' }),
      err: h('div', { class: 'err', role: 'alert' }),
    };
    const del = h('button', { class: 'icon-btn m-del', type: 'button', 'aria-label': '이 재료 빼기', onclick: () => { rows.splice(rows.indexOf(r), 1); r.el.remove(); recalc(); } }, icon('trash', 20));
    const nameBox = localSuggest(r.name, ingNames); // 내 식자재 이름 중에서 글자로 찾기
    nameBox.classList.add('m-name');
    r.qty.classList.add('m-qty');
    r.unit.classList.add('m-unit');
    r.el = h('div', { class: 'mrow' }, nameBox, r.qty, r.unit, r.cost, del, r.estLine, r.err);
    const ing0 = byName.get(r.name.value.trim());
    setUnits(r, ing0?.kind);
    if (pre.unit && [...r.unit.options].some((o) => o.value === pre.unit)) r.unit.value = pre.unit;
    const edited = () => { if (r.est) confirmEst(r); recalc(); };
    r.name.addEventListener('input', () => { setUnits(r, byName.get(r.name.value.trim())?.kind); edited(); });
    r.name.addEventListener('change', () => { setUnits(r, byName.get(r.name.value.trim())?.kind); edited(); });
    r.qty.addEventListener('input', edited);
    r.unit.addEventListener('change', edited);
    paintEst(r);
    rows.push(r);
    rowsBox.append(r.el);
    return r;
  }

  /* ----- 요약(화면에서 바로 계산. 서버 계산과 같은 식: static/js/calc.js) ----- */
  const sumRatio = h('span', { class: 'n ratio' }, '–');
  const sumStamp = h('span');
  const sumBar = h('div');
  const sumEst = h('p', { class: 'sum-est', hidden: true });
  const dCost = h('dd');
  const dMargin = h('dd');
  const dBasis = h('dd');
  const recText = h('span');
  const applyRec = h('button', { class: 'btn ghost sm', type: 'button', hidden: true });
  const missingBox = h('div', { class: 'note-warn', role: 'status', hidden: true });
  /* 위에 붙어 다니는 막대(원가율만) / 재료 아래의 계산 결과(자세한 값과 권장 판매가) */
  const stickyBar = h('div', { class: 'sticky-sum', 'aria-live': 'polite', 'aria-atomic': 'true' },
    h('div', { class: 'sum-top' },
      h('span', { class: 'lbl' }, '원가율'),
      h('span', { class: 'nu' }, sumRatio, h('span', { class: 'u', style: 'font-size:1.125rem' }, '%')),
      sumStamp,
      h('span', { class: 'tgt' }, `목표 ${nT(target)}%`)),
    sumBar, sumEst);
  const detail = h('section', { class: 'sheet', 'aria-label': '계산 결과' },
    h('div', { class: 'sheet-h' }, h('h2', null, '계산 결과')),
    h('dl', { class: 'sum-grid' },
      h('div', null, h('dt', null, '재료비'), dCost),
      h('div', null, h('dt', null, '한 그릇에 남는 돈'), dMargin),
      h('div', null, h('dt', null, vat === 'excl' ? '공급가(부가세 뺀 값)' : '판매가'), dBasis)),
    h('div', { class: 'rec' }, recText, applyRec),
    missingBox);

  /* ----- 배달앱에서 팔면 ----- */
  const chanBox = h('div', { class: 'chan-list' });
  const deliverySec = h('section', { class: 'sheet', 'aria-label': '배달앱에서 팔면' },
    h('div', { class: 'sheet-h' }, h('h2', null, '배달앱에서 팔면'), h('a', { class: 'xs', href: '#/delivery' }, '수수료 설정')),
    field('배달앱 판매가 (원)', deliveryPrice, '매장과 다른 가격으로 팔 때만 넣으세요. 비워 두면 매장 판매가로 계산합니다.'),
    chanBox);

  function channelBlock(c, r, sale, t) {
    const incomplete = t.missing > 0;
    const status = incomplete ? 'unknown' : r.status;
    let range = null;
    if (t.estimatedCount && t.costLow != null) {
      const best = channelResult(t.costLow, sale, flatChannel(c), target, vat).profit;
      const worst = channelResult(t.costHigh, sale, flatChannel(c), target, vat).profit;
      if (best != null && worst != null && Math.round(best) !== Math.round(worst)) range = [worst, best];
    }
    const note = !c.fee_verified ? '요율 확인 필요' : c.stale ? '요율 오래됨' : !c.pay_verified ? '결제수수료 임시값' : null;
    const tone = r.profit == null ? '' : r.profit < 0 ? 'neg' : 'pos';
    const rows2 = [
      ['판매가', num(n0(sale), '원')],
      vat === 'excl' ? ['부가세 10% 제외', num(`−${n0(sale - sale / 1.1)}`, '원'), 'minus'] : null,
      ...r.fee_items.map((i) => [i.label, num(`−${n0(i.amount)}`, '원'), 'minus']),
      ['받는 돈', num(n0(r.net), '원'), 'total'],
      [c.state.pack_cost > 0 ? '재료비·기타 원가·포장비' : '재료비·기타 원가', num(`−${n0(r.cost)}`, '원'), 'minus'],
      ['남는 돈', num(`${sgn(r.profit)}`, '원'), `total ${tone}`],
    ];
    const rec = r.recommended_price;
    const useRec = h('button', { class: 'btn ghost sm', type: 'button', disabled: !canWrite, onclick: () => { deliveryPrice.value = n3(rec); recalc(); } }, '배달 판매가로 쓰기');
    return h('div', { class: 'chan-res' },
      h('div', { class: 'chan-res-h' }, h('b', null, c.short), stamp(status),
        note ? h('a', { class: 'tag warn', href: '#/delivery', title: '설정 화면에서 정산내역서와 비교해 고쳐 주세요' }, note) : null),
      h('div', { class: 'chan-res-main' },
        h('span', { class: 'small muted' }, '한 건 팔면 남는 돈'),
        r.profit == null ? '–' : h('span', { class: `nu ${tone}` }, h('span', { class: 'n' }, sgn(r.profit)), h('span', { class: 'u' }, '원'))),
      range ? h('p', { class: 'xs muted' }, `추정한 양에 따라 ${sgn(range[0])} ~ ${sgn(range[1])}원`) : null,
      incomplete ? h('p', { class: 'xs', style: 'color:var(--warn-ink, var(--ink))' }, `단가가 없는 재료 ${t.missing}개가 빠져 있어 실제로는 이보다 적게 남을 수 있습니다.`) : null,
      r.ratio_raw == null
        ? h('p', { class: 'small', style: 'color:var(--red);font-weight:600' }, '받는 돈이 0원 이하입니다. 수수료와 배달비가 판매가보다 큽니다.')
        : [marginBar({ ratio: r.ratio_raw, target }),
          h('p', { class: 'xs muted', style: 'margin-top:4px' }, '배달 원가율 ', h('b', { class: 'n' }, n1(r.ratio_raw)), `% · 받는 돈 ${n0(r.net)}원 기준 (목표 ${nT(target)}%)`)],
      h('details', null, h('summary', null, '계산 내역 보기'), stmt(rows2, `${c.short} 계산 내역`)),
      rec
        ? h('div', { class: 'rec' },
          h('span', null, `목표 ${nT(target)}%에 맞는 배달 판매가 `, h('b', { class: 'n' }, n0(rec)), '원', r.price_gap > 0 ? ` (지금보다 +${n0(r.price_gap)}원)` : ''),
          Math.abs(rec - sale) >= 1 ? useRec : null)
        : null);
  }

  function paintDelivery(t) {
    if (!chans.length) {
      fill(chanBox, h('p', { class: 'small muted' }, '쓰는 배달앱의 수수료를 켜 두면, 배달 주문 한 건에 실제로 얼마가 남는지 계산합니다.'),
        h('div', { class: 'btn-row', style: 'margin-top:10px' }, h('a', { class: 'btn ghost sm', href: '#/delivery' }, '배달앱 수수료 설정하기')));
      return;
    }
    const p = parseNum(price.value);
    const dp = parseNum(deliveryPrice.value);
    const sale = dp > 0 ? dp : (p > 0 ? p : 0);
    if (!(sale > 0)) { fill(chanBox, h('p', { class: 'small muted' }, '판매가를 넣으면 배달 손익을 계산합니다.')); return; }
    if (!(t.cost > 0)) { fill(chanBox, h('p', { class: 'small muted' }, '재료와 양을 넣으면 배달 손익을 계산합니다.')); return; }
    fill(chanBox, chans.map((c) => channelBlock(c, channelResult(t.cost, sale, flatChannel(c), target, vat), sale, t)));
  }

  /* 메뉴 화면을 떠나지 않고 새 식자재 등록: 산 양과 가격만 적으면 이 줄에 바로 들어간다. */
  async function addIngredientFor(r, nm) {
    await openIngredientEditor(null, (item) => {
      if (!item) return;
      ings.push(item);
      byName.set(item.name, item);
      if (!ingNames.includes(item.name)) ingNames.push(item.name);
      r.name.value = item.name;
      setUnits(r, item.kind);
      recalc();
      r.qty.focus();
    }, { name: nm });
  }

  /* 2026-12-15: 용기값을 메뉴 '기타 원가'와 배달 설정 '포장, 용기비'에 둘 다 넣어 배달 남는 돈이 그만큼 적게 나온 가게가 있었다. */
  const packChans = chans.filter((c) => c.state.pack_cost > 0);
  const packWarn = h('p', { class: 'note-warn', role: 'status', hidden: true });
  function paintPackWarn() {
    const o = parseNum(other.value) || 0;
    packWarn.hidden = !(o > 0 && packChans.length);
    if (packWarn.hidden) return;
    fill(packWarn, h('b', null, '포장비가 두 번 들어갔을 수 있어요. '),
      `배달 설정에 포장, 용기비(${packChans.map((c) => `${c.short} ${n0(c.state.pack_cost)}원`).join(', ')})가 이미 있어서 배달 한 건 계산에 더해지고 있어요. `,
      '기타 원가에 용기값을 넣으셨다면 여기서는 빼 주세요.');
  }

  let recommended = null;
  function recalc() {
    const parts = [];
    const missingNames = [];
    let bad = false;
    for (const r of rows) {
      const nm = r.name.value.trim();
      const q = parseNum(r.qty.value);
      const ing = byName.get(nm);
      r.err.textContent = '';
      r.cost.className = 'm-cost muted';
      if (!nm && !r.qty.value.trim()) { r.cost.textContent = '–'; continue; }
      if (!ing) {
        if (nm && canWrite && document.activeElement !== r.name) {
          // 2026-12-15: 목록에 없는 재료(순살, 소스)를 넣으려고 메뉴와 식자재 화면을 10번 넘게 오간 사장님이 있었다.
          // 이 자리에서 새 식자재로 등록하고, 적던 메뉴는 그대로 둔다.
          fill(r.err, `'${nm}'은(는) 아직 내 식자재에 없어요. `,
            h('button', { class: 'btn ghost sm m-newing', type: 'button', onclick: () => addIngredientFor(r, nm) }, icon('plus', 16), `'${nm}' 새 식자재로 추가`));
        } else r.err.textContent = nm ? `'${nm}'은(는) 등록된 식자재가 아닙니다. 목록에서 골라 주세요.` : '재료 이름을 골라 주세요.';
        r.cost.textContent = '–'; bad = true; continue;
      }
      if (!(q > 0)) { r.cost.textContent = '–'; continue; }
      const f = UNIT[r.unit.value].f;
      if (ing.unit_price == null) {
        r.cost.className = 'm-cost noprice';
        r.cost.textContent = '단가 없음';
        if (!missingNames.includes(ing.name)) missingNames.push(ing.name);
        parts.push({ unitPrice: null, yieldPct: ing.yield_pct, qty: q * f, est: r.est, low: null, high: null });
        continue;
      }
      parts.push({
        unitPrice: ing.unit_price, yieldPct: ing.yield_pct, qty: q * f, est: r.est,
        low: r.est && r.low != null ? r.low * f : null, high: r.est && r.high != null ? r.high * f : null,
      });
      r.cost.replaceChildren(h('span', { class: 'n' }, n0(q * f * effUnitCost(ing.unit_price, ing.yield_pct))), '원');
    }
    const p = parseNum(price.value);
    const t = menuTotals(parts, parseNum(other.value) || 0, p, vat, target);
    sumRatio.textContent = t.ratio == null ? '–' : n1(t.ratio);
    sumStamp.replaceChildren(t.ratio == null ? '' : stamp(t.status));
    sumBar.replaceChildren(marginBar({ ratio: t.ratio, target }));
    sumEst.hidden = !(t.estimatedCount && t.ratioLow != null);
    if (!sumEst.hidden) {
      fill(sumEst, '추정한 양이 들어 있어 원가율은 ', h('b', { class: 'n' }, n1(t.ratioLow)), '~', h('b', { class: 'n' }, n1(t.ratioHigh)), '% 사이일 수 있습니다.');
    }
    dCost.replaceChildren(num(n0(t.cost), '원'));
    dMargin.replaceChildren(t.basis > 0 ? num(n0(t.basis - t.cost), '원') : '–');
    dBasis.replaceChildren(t.basis > 0 ? num(n0(t.basis), '원') : '–');
    recommended = t.recommended;
    if (recommended) {
      recText.replaceChildren(`목표 ${nT(target)}%에 맞는 판매가 `, h('b', { class: 'n' }, n0(recommended)), '원');
      applyRec.hidden = !(p > 0) || Math.abs(recommended - p) < 1 || !canWrite;
      applyRec.textContent = '이 가격으로 바꾸기';
    } else {
      recText.textContent = '재료와 양을 넣으면 권장 판매가를 알려 드립니다.';
      applyRec.hidden = true;
    }
    missingBox.hidden = !missingNames.length;
    if (missingNames.length) {
      fill(missingBox, h('b', null, `단가가 없는 재료 ${missingNames.length}개: `), missingNames.join(', '), '. ',
        '이 재료는 원가에 들어가지 않아 실제보다 낮게 나옵니다. ',
        h('a', { href: '#/invoice' }, '거래명세서를 올리면'), ' 단가가 채워지고, ', h('a', { href: '#/ingredients' }, '식자재 화면'), '에서 직접 넣을 수도 있습니다.');
    }
    estTools.hidden = !rows.some((r) => r.est);
    paintPackWarn();
    paintDelivery(t);
    return bad;
  }
  applyRec.addEventListener('click', () => { price.value = n3(recommended); recalc(); });
  for (const el of [price, other, deliveryPrice]) el.addEventListener('input', recalc);

  const lines = menu?.lines ?? (fromIdea?.lines || []).filter((l) => byName.has(l.name)).map((l) => ({ ...l, qty: l.qty != null ? Math.round(l.qty * 100) / 100 : null }));
  if (lines.length) {
    lines.forEach((l) => addRow({ name: l.name, qty: l.qty, unit: l.unit, estimated: l.estimated, qty_low: l.qty_low, qty_high: l.qty_high }));
  } else addRow();

  const estTools = h('div', { class: 'sheet-tools', hidden: true },
    h('button', { class: 'btn ghost sm', type: 'button', disabled: !canWrite, onclick: () => { rows.forEach(confirmEst); recalc(); toast('추정한 양을 모두 확정했습니다. 저장하면 반영됩니다.'); } }, '추정한 양 모두 확정'),
    h('span', { class: 'xs muted' }, '실제로 재 보고 맞다고 판단되면 눌러 주세요.'));

  /* ----- 메뉴 이름으로 찾기: 기본 레시피·내 메뉴·다른 사장님들 메뉴에서 1인분 재료를 가져와 줄을 채운다 ----- */
  const findIn = h('input', { class: 'input', type: 'search', maxLength: 60, autocomplete: 'off', placeholder: '예: 김치찌개, 제육볶음', 'aria-label': '메뉴 이름으로 찾기' });
  const findList = h('div', { class: 'find-list', role: 'list' });
  const findNote = h('div', { class: 'find-note', role: 'status', hidden: true });
  let findSeq = 0;
  let findTimer;
  async function runFind() {
    const my = ++findSeq;
    let res;
    try { res = await api(`/api/recipe/search?q=${encodeURIComponent(findIn.value.trim())}`); } catch (e) { if (my === findSeq) fill(findList, h('p', { class: 'small muted' }, errMsg(e))); return; }
    if (my !== findSeq) return;
    fill(findList, ...(res.items.length ? res.items.slice(0, 6).map((it) => h('button', { class: 'find-item', type: 'button', role: 'listitem', disabled: !canWrite, onclick: (ev) => useTemplate(it, ev.currentTarget) },
      h('b', null, it.name),
      h('span', { class: 'xs muted' }, it.count ? `${it.source} · 재료 ${it.count}가지` : it.source)))
      : [h('p', { class: 'small muted' }, '맞는 메뉴를 찾지 못했어요. 아래에 재료를 직접 넣어 주세요.')]));
  }
  findIn.addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(runFind, 200); });
  findIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(findTimer); runFind(); } });

  async function useTemplate(it, btn) {
    let t;
    try { t = await busy(btn, () => api(`/api/recipe/template?id=${encodeURIComponent(it.id)}`)); } catch (e) { toast(errMsg(e), 'err'); return; }
    if (!t) return;
    const filled = rows.filter((r) => r.name.value.trim() || r.qty.value.trim());
    if (filled.length) {
      const ok = await confirmDialog({ title: '재료 바꾸기', message: `지금 넣은 재료 ${filled.length}줄을 '${t.name}' 재료로 바꿉니다.`, confirmText: '바꾸기' });
      if (!ok) return;
    }
    rows.splice(0).forEach((r) => r.el.remove());
    if (!name.value.trim()) name.value = t.name;
    if (!category.value.trim() && t.category) category.value = t.category;
    const estNote = t.source === '내 메뉴' ? '' : `${t.source} 1인분 어림값입니다`;
    const missing = [];
    for (const l of t.lines) {
      const m = l.match && byName.has(l.match.name) ? l.match.name : null;
      if (!m) { missing.push(l.name); continue; }
      addRow({ name: m, qty: l.qty, unit: l.unit, estimated: !l.confirmed && !!estNote, qty_low: l.qty_low, qty_high: l.qty_high, est_note: estNote });
    }
    if (!rows.length) addRow();
    fill(findNote,
      h('b', null, `'${t.name}' ${t.source}로 재료 ${t.lines.length - missing.length}가지를 채웠어요. `),
      estNote ? '양은 보통 1인분 어림값이니 실제로 재 보고 고쳐 주세요. ' : '',
      missing.length ? h('span', null, `내 식자재에 없어서 뺀 재료: ${missing.join(', ')}. `, h('a', { href: '#/ingredients' }, '식자재에 먼저 추가'), '하면 넣을 수 있어요.') : null);
    findNote.hidden = false;
    fill(findList);
    findIn.value = '';
    recalc();
    rowsBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  const findSec = menu || fromIdea ? null : h('section', { class: 'sheet find', 'aria-label': '메뉴 이름으로 찾기' },
    h('div', { class: 'sheet-h' }, h('h2', null, '메뉴 이름으로 찾기'), h('span', { class: 'sub' }, '재료와 1인분 양을 채워 드려요')),
    findIn, findList, findNote);

  /* ----- 저장·복제·삭제 ----- */
  const save = h('button', { class: 'btn', type: 'submit', disabled: !canWrite }, '저장');
  async function onSave(ev) {
    ev.preventDefault();
    err.hidden = true;
    const items = [];
    for (const r of rows) {
      const nm = r.name.value.trim();
      if (!nm && !r.qty.value.trim()) continue;
      const ing = byName.get(nm);
      const q = parseNum(r.qty.value);
      if (!ing || !(q > 0)) {
        recalc();
        if (ing) r.err.textContent = `'${nm}'의 사용량을 입력해 주세요.`;
        (ing ? r.qty : r.name).focus();
        return;
      }
      items.push({
        ingredient_id: ing.id, qty: q, unit: r.unit.value,
        estimated: r.est, qty_low: r.est ? r.low : null, qty_high: r.est ? r.high : null,
      });
    }
    const dp = parseNum(deliveryPrice.value);
    const body = {
      name: name.value.trim(), price: parseNum(price.value), delivery_price: dp > 0 ? dp : null,
      category: category.value.trim(), note: note.value.trim(), other_cost: parseNum(other.value) || 0, items,
    };
    const problem = !body.name ? '메뉴 이름을 입력해 주세요.' : !(body.price > 0) ? '판매가를 입력해 주세요.' : '';
    if (problem) { err.textContent = problem; err.hidden = false; (body.name ? price : name).focus(); return; }
    // 띄어쓰기나 '주스/쥬스'만 다른 같은 이름이 이미 있으면 한 번 묻는다(같은 메뉴를 두 번 만드는 일이 잦았다)
    const twins = sameNameMenus(body.name, others, menu?.id ?? null);
    if (twins.length && body.name !== menu?.name) {
      const ok = await confirmDialog({
        title: '비슷한 이름의 메뉴가 있어요',
        message: `이미 '${twins.map((m) => m.name).join("', '")}' 메뉴가 있어요. 띄어쓰기나 표기만 다른 같은 이름이에요. 사이즈가 다른 메뉴라면 이름 뒤에 사이즈(예: L)를 붙여 주세요. 그래도 '${body.name}'(으)로 저장할까요?`,
        confirmText: '그대로 저장',
      });
      if (!ok) { name.focus(); return; }
    }
    await busy(save, async () => {
      let res;
      try {
        res = await api(menu ? `/api/menus/${menu.id}` : '/api/menus', { method: menu ? 'PUT' : 'POST', body });
      } catch (e) { err.textContent = errMsg(e); err.hidden = false; err.scrollIntoView({ block: 'center' }); return; }
      toast('저장했습니다.');
      saved = true;
      if (menu) refreshRoute(); else go(`#/menus/${res.item.id}`);
    });
  }

  /* ----- 사이즈 추가: 이 메뉴를 바탕으로 이름 뒤에 사이즈를 붙이고, 재료 양을 늘린 새 메뉴를 만든다 ----- */
  function onAddSize() {
    if (isDirty()) { toast('바뀐 내용을 먼저 저장한 뒤 사이즈를 추가해 주세요.', 'err'); return; }
    openSizeDialog(menu);
  }

  async function onDuplicate(ev) {
    await busy(ev.currentTarget, async () => {
      const res = await api(`/api/menus/${menu.id}/duplicate`, { method: 'POST' });
      toast('복제했습니다. 이름과 양을 바꿔 보세요.');
      go(`#/menus/${res.item.id}`);
    });
  }

  async function onDelete() {
    const ok = await confirmDialog({ title: '메뉴 삭제', message: `'${menu.name}' 메뉴를 삭제합니다. 되돌릴 수 없습니다.`, confirmText: '삭제', danger: true });
    if (!ok) return;
    try { await api(`/api/menus/${menu.id}`, { method: 'DELETE' }); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast('삭제했습니다.');
    go('#/menus');
  }

  const moreBox = h('details', { class: 'more', open: !!menu?.note },
    h('summary', null, '분류·메모 (선택)'),
    field('분류', category),
    field('메모', note));

  const form = h('form', { novalidate: true, onsubmit: onSave },
    stickyBar,
    err,
    findSec,
    h('section', { class: 'sheet' },
      h('div', { class: 'two keep' },
        field('메뉴 이름', name),
        field('판매가 (원)', price, vat === 'excl' ? '부가세 포함 가격' : null)),
      moreBox),
    h('section', { class: 'sheet' },
      h('div', { class: 'sheet-h' }, h('h2', null, '재료와 양'), h('span', { class: 'sub' }, '1인분 기준')),
      ings.length ? null : h('p', { class: 'small', style: 'margin-bottom:8px' }, '등록된 식자재가 없습니다. ', h('a', { href: '#/ingredients' }, '식자재를 먼저 등록'), '해 주세요.'),
      menu ? null : h('p', { class: 'hint', style: 'margin-bottom:6px' }, '재료 양을 잘 모르겠다면 일단 어림잡은 양으로 입력하고 나중에 고쳐도 됩니다.'),
      rowsBox,
      h('div', { style: 'margin-top:8px' }, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => addRow().name.focus() }, icon('plus', 18), '재료 추가')),
      estTools,
      h('div', { class: 'other' }, field('기타 원가 (원)', other, '식자재 목록에 없는 비용(예: 소스 한 번 쓰는 값). 한 그릇 기준. 배달 용기, 봉투 값은 배달앱 수수료 설정의 포장, 용기비에 넣으세요.'), packWarn)),
    detail,
    deliverySec,
    h('div', { class: 'btn-row', style: 'margin-top:16px' }, save,
      menu ? h('button', { class: 'btn ghost', type: 'button', disabled: !canWrite, onclick: onDuplicate }, icon('copy', 18), '복제') : null,
      menu ? h('button', { class: 'btn danger', type: 'button', disabled: !canWrite, onclick: onDelete }, '삭제') : null),
    !canWrite ? h('p', { class: 'hint', style: 'margin-top:10px' }, '지금은 수정할 수 없습니다.') : null);

  const back = sizeDraft ? [`#/menus/${sizeDraft.baseId}`, sizeDraft.baseName] : fromIdea ? ['#/menus/ideas', '메뉴 추천'] : ['#/menus', '메뉴 목록'];
  box.append(...[
    h('div', { class: 'page-h' },
      h('a', { class: 'btn ghost sm', href: back[0] }, icon('back', 18), back[1]),
      h('h1', { style: 'font-size:1.125rem' }, menu ? '메뉴 수정' : sizeDraft ? '새 사이즈' : '새 메뉴'),
      menu && canWrite ? h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm', type: 'button', onclick: onAddSize }, icon('plus', 18), '사이즈 추가')) : null),
    sizeDraft ? h('div', { class: 'banner info', role: 'status' }, icon('spark', 20), h('div', null,
      h('b', null, `'${sizeDraft.baseName}'에서 ${sizeDraft.size} 사이즈를 만들고 있어요. `),
      sizeDraft.scale !== 1 ? `재료 양은 ${nT(sizeDraft.scale)}배로 늘려 두었어요${sizeDraft.keptEa ? '(컵처럼 개로 세는 재료는 그대로)' : ''}. ` : '재료 양은 원래 메뉴와 같아요. ',
      '실제로 들어가는 양에 맞게 재료마다 고친 뒤 저장하면 새 메뉴로 생겨요. 원래 메뉴는 그대로예요.')) : null,
    fromIdea && !sizeDraft ? h('div', { class: 'banner info', role: 'status' }, icon('spark', 20), h('div', null,
      h('b', null, `추천 메뉴 '${fromIdea.from}'에서 가져왔어요. `),
      '재료 양과 판매가는 보통 1인분 어림값이니 실제로 재 보고 고쳐 주세요.',
      fromIdea.missing?.length ? h('p', { class: 'small', style: 'margin-top:4px' }, `아직 식자재에 없는 재료(${fromIdea.missing.join(', ')})는 빠져 있어요. `, h('a', { href: '#/ingredients' }, '식자재에 먼저 추가'), '하면 재료 목록에서 고를 수 있어요.') : null)) : null,
    form].filter(Boolean)); // 그냥 append 하면 null 이 'null' 글자로 찍힌다
  recalc();
  // 저장 안 한 채 다른 화면으로 가려 하면 묻는다(main.js). 사이즈·추천에서 미리 채운 새 메뉴는 처음부터 저장 전 상태다.
  const snap = () => JSON.stringify([name.value, price.value, deliveryPrice.value, category.value, note.value, other.value,
    rows.map((r) => [r.name.value, r.qty.value, r.unit.value])]);
  const first = snap();
  app.leaveGuard = isDirty;
  function isDirty() { return canWrite && !saved && (!!fromIdea || snap() !== first); }
  if (sizeDraft) price.focus();
  else if (!menu && !fromIdea) findIn.focus();
}

/* 사이즈 고르기 창: 소/중/대, S/M/L/XL, 1인분/2인분/3인분 중 고르거나 직접 적는다.
   재료 양에 곱할 배수와 새 판매가를 정하면, 원래 메뉴를 바탕으로 채운 새 메뉴 화면을 연다(저장은 거기서). */
function openSizeDialog(menu) {
  const sizeIn = h('input', { class: 'input', type: 'text', maxLength: 20, autocomplete: 'off', placeholder: '직접 적기 (예: 곱빼기, 500ml)', 'aria-label': '사이즈' });
  const scaleIn = numInput({ value: '1', 'aria-label': '재료 양 배수' });
  const priceIn = numInput({ value: menu.price ? n3(menu.price) : '', placeholder: '예: 8,000', 'aria-label': '새 판매가' });
  const preview = h('p', { class: 'small', 'aria-live': 'polite' });
  const note = h('div', { class: 'form-err', role: 'alert', hidden: true });
  const SCALES = [1, 1.2, 1.5, 2, 3];
  let scaleTouched = false;
  let priceWarned = false;

  const sizeChips = SIZE_GROUPS.map((g) => h('div', { class: 'chips', role: 'group', 'aria-label': '사이즈 고르기' },
    g.map((v) => h('button', { class: 'chip', type: 'button', 'data-size': v, onclick: () => { sizeIn.value = v; onSize(); } }, v))));
  const scaleChips = h('div', { class: 'chips', role: 'group', 'aria-label': '재료 양' },
    SCALES.map((v) => h('button', { class: 'chip', type: 'button', 'data-scale': String(v), onclick: () => { scaleTouched = true; scaleIn.value = nT(v); paint(); } }, v === 1 ? '그대로' : `${nT(v)}배`)));

  function paint() {
    const s = sizeLabel(sizeIn.value);
    for (const b of dlg.el.querySelectorAll('[data-size]')) b.setAttribute('aria-pressed', String(b.dataset.size === s));
    const k = parseNum(scaleIn.value);
    for (const b of dlg.el.querySelectorAll('[data-scale]')) b.setAttribute('aria-pressed', String(Number(b.dataset.scale) === k));
    fill(preview, s ? ['새 메뉴 이름: ', h('b', null, sizedName(menu.name, s))] : '사이즈를 고르거나 적어 주세요.');
  }
  function onSize() {
    const s = sizeLabel(sizeIn.value);
    if (!scaleTouched) {
      const k = suggestScale(menu.name, s);
      scaleIn.value = nT(k || 1);
    }
    paint();
  }
  sizeIn.addEventListener('input', onSize);
  // 영어 소문자는 다 적고 나면 대문자로 바꿔 보여 준다(치는 도중에 바꾸면 한글 조합이 깨질 수 있다)
  sizeIn.addEventListener('change', () => { sizeIn.value = sizeLabel(sizeIn.value); onSize(); });
  scaleIn.addEventListener('input', () => { scaleTouched = true; paint(); });
  priceIn.addEventListener('input', () => { priceWarned = false; note.hidden = true; });

  function make() {
    const size = sizeLabel(sizeIn.value);
    const scale = parseNum(scaleIn.value);
    const price = parseNum(priceIn.value);
    const problem = !size ? '사이즈를 고르거나 적어 주세요.' : !(scale > 0 && scale <= 20) ? '재료 양 배수를 확인해 주세요.' : !(price > 0) ? '새 판매가를 넣어 주세요.' : '';
    if (problem) { note.textContent = problem; note.hidden = false; return; }
    // 이름만 바꾸고 가격은 그대로 둔 실수가 있었다(블루베리 바나나 L 7,000원). 재료가 늘었는데 값이 같거나 싸면 한 번 알린다.
    if (scale > 1 && price <= (menu.price || 0) && !priceWarned) {
      priceWarned = true;
      note.textContent = `새 판매가가 '${menu.name}'(${n0(menu.price)}원)보다 비싸지 않아요. 맞으면 한 번 더 눌러 주세요.`;
      note.hidden = false;
      return;
    }
    const base = { g: 'g', ml: 'ml', ea: '개' };
    const r2 = (v) => Math.round(v * 100) / 100;
    dlg.close();
    openDraft({
      kind: 'size', size, scale, baseId: menu.id, baseName: menu.name,
      name: sizedName(menu.name, size), price, category: menu.category, note: menu.note,
      // 컵, 빨대처럼 개로 세는 재료는 1.5배 같은 배수로 늘리면 1.5개가 되니, 2배, 3배처럼 딱 떨어질 때만 늘린다
      keptEa: !Number.isInteger(scale) && menu.lines.some((l) => l.kind === 'ea'),
      lines: menu.lines.map((l) => ({
        name: l.name, qty: r2(l.qty_base * (l.kind === 'ea' && !Number.isInteger(scale) ? 1 : scale)), unit: base[l.kind] || l.unit, estimated: l.estimated,
        qty_low: l.qty_low_base != null ? r2(l.qty_low_base * scale) : null,
        qty_high: l.qty_high_base != null ? r2(l.qty_high_base * scale) : null,
      })),
    });
  }

  const body = h('div', null,
    h('p', { class: 'small muted', style: 'margin-bottom:10px' }, `'${menu.name}'의 재료를 그대로 가져와 사이즈만 다른 새 메뉴를 만들어요. 원래 메뉴는 바뀌지 않아요.`),
    h('h3', { class: 'small', style: 'margin:6px 0' }, '1. 사이즈'),
    ...sizeChips.map((c) => (c.style.marginBottom = '6px', c)),
    sizeIn,
    h('p', { class: 'xs muted', style: 'margin-top:4px' }, '영어는 대문자로 바꿔 드려요. 예: xl → XL'),
    h('h3', { class: 'small', style: 'margin:14px 0 6px' }, '2. 재료 양'),
    scaleChips,
    h('div', { style: 'display:flex;align-items:center;gap:6px;margin-top:6px' }, scaleIn, h('span', null, '배')),
    h('p', { class: 'xs muted', style: 'margin-top:4px' }, '모든 재료 양에 곱해요. 다음 화면에서 재료마다 따로 고칠 수 있어요.'),
    h('h3', { class: 'small', style: 'margin:14px 0 6px' }, '3. 새 판매가 (원)'),
    priceIn,
    h('div', { style: 'margin-top:14px' }, preview),
    note,
    h('div', { class: 'btn-row', style: 'margin-top:12px' },
      h('button', { class: 'btn', type: 'button', onclick: make }, '새 메뉴로 만들기'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, '취소')));
  const dlg = openDialog({ title: '사이즈 추가', content: body });
  paint();
  setTimeout(() => sizeIn.focus(), 30);
}
