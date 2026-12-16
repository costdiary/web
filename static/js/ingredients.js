/* 식자재: 목록·검색, 추가/수정 대화상자(단가 계산, 가격 이력, 쓰는 메뉴) */
import {
  h, api, app, field, numInput, selectOf, comboSelect, parseNum, n0, n3, nPrice, ago, ymd, daysSince, openDialog, confirmDialog, choiceDialog,
  busy, toast, errMsg, UNIT, UI_UNITS, ALL_UNITS, DISPLAY, icon, refreshRoute, fill, ocrOn,
} from './core.js';
import { chg, num, emptyBlock, termInput, newTag, pasteEntry } from './ui.js';

const STALE_DAYS = 45;
const kstDay = (iso) => (iso ? new Date(Date.parse(iso) + 9 * 3600e3).toISOString().slice(0, 10) : '');

/* 이름에 적힌 규격 읽기: '냉동우동(5개입)' → 5개, '양파 15kg' → 15kg. 2026-12-15: 5개입 값을 1개 값으로 넣은 사장님이 있었다.
   'L'은 꽃게(2L)처럼 크기 등급으로도 써서 채우지 않고 알려만 준다(auto: false). */
export function packFromName(name) {
  const s = String(name || '');
  const pats = [
    [/(\d+(?:\.\d+)?)\s*(?:kg|KG|Kg)(?![a-zA-Z])/, 'kg', true],
    [/(\d+(?:\.\d+)?)\s*(?:ml|mL|ML)(?![a-zA-Z])/, 'ml', true],
    [/(\d+(?:\.\d+)?)\s*(?:g|G)(?![a-zA-Z])/, 'g', true],
    [/(\d+)\s*(?:개입|입|개|구|ea|EA)(?![가-힣a-zA-Z])/, '개', true],
    [/(\d+(?:\.\d+)?)\s*(?:L|l|리터)(?![a-zA-Z])/, 'L', false],
  ];
  for (const [re, unit, auto] of pats) {
    const m = s.match(re);
    if (m && Number(m[1]) > 0) return { size: Number(m[1]), unit, text: m[0].replace(/\s+/g, ''), auto };
  }
  return null;
}
const SOURCE = { manual: '직접 입력', invoice: '명세서', seed: '예시', import: '가져오기' };

function row(it) {
  const stale = it.display_price != null && (daysSince(it.price_checked_at) ?? 0) >= STALE_DAYS;
  const sub = [it.supplier, it.used_in ? `메뉴 ${it.used_in}개에 사용` : '아직 메뉴에 안 씀', it.yield_pct < 100 ? `수율 ${n3(it.yield_pct)}%` : null].filter(Boolean).join(' · ');
  const main = h('div', { class: 'row-main' },
    h('span', { class: 'row-title' }, it.name, newTag(it),
      it.from_prep_id ? h('span', { class: 'tag' }, '미리 만든') : (stale ? h('span', { class: 'tag warn' }, `${ago(it.price_checked_at)} 확인`) : null)),
    h('div', { class: 'row-sub' }, sub));
  const end = h('div', { class: 'row-end' },
    it.display_price == null
      ? h('span', { class: 'tag bad' }, '단가 없음')
      : [num(nPrice(it.display_price), `원/${it.display_unit}`), chg(it.change_pct)]);
  if (it.from_prep_id) {
    return h('li', null, h('a', { class: 'row', href: `#/preps/${it.from_prep_id}` }, main, end));
  }
  return h('li', null, h('button', { class: 'row', type: 'button', onclick: () => openIngredientEditor(it.id, refreshRoute) }, main, end));
}

export async function render(box) {
  const { items } = await api('/api/ingredients');
  const canWrite = app.me.plan.writable;
  const add = h('button', { class: 'btn sm', type: 'button', disabled: !canWrite, onclick: () => openIngredientEditor(null, refreshRoute) }, icon('plus', 18), '식자재 추가');
  box.append(h('div', { class: 'page-h' }, h('h1', null, '식자재', h('span', { class: 'sub' }, `${items.length}개`)), add));

  // 식자재가 몇 개 없을 때는 붙여넣기 칸을 열어 두고 맨 위에, 많으면 접어 둔다.
  box.append(pasteEntry({ open: items.length < 5, canWrite }));

  if (!items.length) {
    box.append(h('section', { class: 'sheet' }, emptyBlock({
      title: '아직 등록한 식자재가 없습니다',
      text: ocrOn()
        ? '거래명세서 사진 한 장만 올리면 한 번에 등록됩니다. 쓰던 앱이나 엑셀 파일이 있다면 그대로 가져오고, 없으면 하나씩 입력해도 됩니다.'
        : '영수증이나 명세서를 보며 여러 개를 한 번에 적을 수 있어요. 쓰던 앱이나 엑셀 파일이 있다면 그대로 가져오면 됩니다.',
      actions: [h('a', { class: 'btn', href: '#/invoice' }, ocrOn() ? '명세서로 등록' : '영수증 보고 넣기'), h('a', { class: 'btn ghost', href: '#/import' }, '엑셀·다른 앱에서 가져오기'), h('button', { class: 'btn ghost', type: 'button', disabled: !canWrite, onclick: () => openIngredientEditor(null, refreshRoute) }, '직접 등록')],
    })));
    return;
  }

  let q = '';
  // 홈의 '확인해 볼 것'에서 누르고 오면 그 보기(오른 것, 확인 필요, 단가 없음)로 바로 연다. 한 번만 쓴다.
  let mode = 'all';
  try { mode = sessionStorage.getItem('cd-ing-mode') || 'all'; sessionStorage.removeItem('cd-ing-mode'); } catch { /* 전체 보기 */ }
  const list = h('ul', { class: 'rows' });
  const info = h('p', { class: 'small muted', style: 'padding:14px 0 4px', hidden: true }, '조건에 맞는 식자재가 없습니다.');
  const cpBar = h('div', { class: 'cp-box', hidden: true });
  const rising = items.filter((i) => (i.change_pct ?? 0) > 0).length;
  const stale = items.filter((i) => i.display_price != null && (daysSince(i.price_checked_at) ?? 0) >= STALE_DAYS).length;
  const unpriced = items.filter((i) => i.display_price == null).length;
  const chipDefs = [['all', `전체 ${items.length}`], ['up', `오른 것 ${rising}`], ['stale', `확인 필요 ${stale}`], ...(unpriced ? [['nop', `단가 없음 ${unpriced}`]] : [])];
  if (!chipDefs.some(([k]) => k === mode)) mode = 'all';
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': '보기 조건' });
  const paint = () => {
    const needle = q.trim().toLowerCase();
    const shown = items.filter((i) => {
      if (needle && !(`${i.name} ${i.supplier} ${i.category}`.toLowerCase().includes(needle))) return false;
      if (mode === 'up') return (i.change_pct ?? 0) > 0;
      if (mode === 'nop') return i.display_price == null;
      if (mode === 'stale') return i.display_price != null && (daysSince(i.price_checked_at) ?? 0) >= STALE_DAYS;
      return true;
    });
    list.replaceChildren(...shown.map(row));
    info.hidden = shown.length > 0;
    const cps = mode === 'up' ? shown.filter((i) => i.coupang) : [];
    cpBar.hidden = !cps.length;
    cpBar.replaceChildren(...(cps.length ? [
      h('p', { class: 'small' }, '오른 식자재, 쿠팡 가격도 같이 보세요: ',
        ...cps.flatMap((i, k) => [k ? ' · ' : null, coupangLink(i.coupang, i.name)])),
      h('p', { class: 'xs muted' }, CP_NOTE)] : []));
    chips.replaceChildren(...chipDefs.map(([k, label]) => h('button', {
      class: 'chip', type: 'button', 'aria-pressed': String(mode === k), onclick: () => { mode = k; paint(); },
    }, label)));
  };
  const search = h('input', { class: 'input', type: 'search', placeholder: '이름·거래처로 찾기', 'aria-label': '식자재 검색', autocomplete: 'off' });
  search.addEventListener('input', () => { q = search.value; paint(); });
  paint();

  box.append(h('section', { class: 'sheet' },
    h('div', { class: 'search' }, icon('search', 18), search),
    chips, cpBar, list, info,
    h('div', { style: 'margin-top:14px' }, h('a', { class: 'btn ghost sm', href: '/api/export/ingredients.csv', download: '' }, icon('download', 18), '엑셀(CSV)로 내려받기'),
      ' ', h('a', { class: 'btn ghost sm', href: '#/import' }, '다른 앱·엑셀에서 가져오기'))));
}

/* 쿠팡 파트너스 링크(운영자가 넣어 둔 품목만, 단가가 오른 식자재에만 서버가 붙여 준다). 고지 문구는 링크 바로 옆에 둔다.
   아직 쿠팡 가격을 받아오지 않으므로 "더 싸다" 같은 비교 문구는 쓰지 않는다. */
const CP_NOTE = '쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.';
function coupangLink(cp, label) {
  return h('a', { class: 'cp-link', href: `/go/coupang/${cp.id}`, target: '_blank', rel: 'sponsored noopener' }, label || `쿠팡에서 '${cp.keyword}' 가격 보기`, icon('external', 14));
}
function coupangBox(cp) {
  return h('div', { class: 'cp-box' }, coupangLink(cp), h('p', { class: 'xs muted' }, CP_NOTE));
}

/* 추가·수정 대화상자. id가 null이면 새 식자재. 저장·삭제하면 onChange를 부릅니다. */
/* 가격 이력 목록. onRemove가 있으면 한 줄을 왼쪽으로 밀어서(휴대폰) 또는 휴지통 버튼(PC)으로 지울 수 있다.
   마지막 한 줄은 지울 수 없어서(단가가 사라지므로) 기록이 하나뿐이면 지우는 방법을 붙이지 않는다. */
function histList(history, it, onRemove) {
  const canRemove = !!onRemove && history.length > 1;
  return h('ul', { class: `hist${canRemove ? ' can-del' : ''}` }, history.slice(0, 10).map((x) => {
    const body = h('div', { class: 'hist-row' },
      h('span', { class: 'muted' }, ymd(x.date)),
      h('span', null, `${n3(x.pack_size)}${x.pack_unit} ${n0(x.pack_price)}원 `, h('span', { class: 'xs muted' }, SOURCE[x.source] || x.source)),
      h('span', { class: 'nu' }, h('span', { class: 'n' }, nPrice(x.display_price)), h('span', { class: 'u' }, `원/${it.display_unit}`)),
      canRemove ? h('button', {
        class: 'hist-del', type: 'button', title: '이 가격 기록 삭제', 'aria-label': `${ymd(x.date)} 가격 기록 삭제`,
        onclick: () => onRemove(x),
      }, icon('trash', 18)) : null);
    if (!canRemove) return h('li', { class: 'hist-li' }, body);
    const li = h('li', null, h('div', { class: 'hist-under', 'aria-hidden': 'true' }, icon('trash', 18), '삭제'), body);
    swipeToDelete(li, body, () => onRemove(x));
    return li;
  }));
}

/* 손가락으로 왼쪽으로 밀면 빨간 '삭제'가 드러나고, 충분히 밀고 놓으면 삭제할지 묻는다.
   세로 스크롤은 막지 않는다(touch-action: pan-y). 취소하면 제자리로 돌아온다. */
function swipeToDelete(li, body, ask) {
  let sx = 0, sy = 0, dx = 0, id = null, horiz = null;
  const W = () => li.clientWidth;
  const set = (x, anim) => {
    body.style.transition = anim ? 'transform .2s ease' : 'none';
    body.style.transform = x ? `translateX(${x}px)` : '';
    li.classList.toggle('armed', -x >= Math.min(96, W() * 0.3));
  };
  li.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.target.closest('button')) return;
    id = e.pointerId; sx = e.clientX; sy = e.clientY; dx = 0; horiz = null;
  });
  li.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const mx = e.clientX - sx, my = e.clientY - sy;
    if (horiz === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) {
      horiz = Math.abs(mx) > Math.abs(my);
      if (horiz) { try { li.setPointerCapture(id); } catch { /* 이미 끝난 터치 */ } }
    }
    if (!horiz) return;
    dx = Math.max(-W() * 0.6, Math.min(0, mx));
    set(dx, false);
  });
  const end = async (e) => {
    if (e.pointerId !== id) return;
    id = null;
    if (!horiz) return;
    const armed = li.classList.contains('armed');
    if (!armed) { set(0, true); return; }
    set(-Math.min(96, W() * 0.3), true);
    const done = await ask();
    if (!done) set(0, true);
  };
  li.addEventListener('pointerup', end);
  li.addEventListener('pointercancel', (e) => { if (e.pointerId === id) { id = null; set(0, true); } });
}

export async function openIngredientEditor(id, onChange, preset = {}) {
  let detail = null;
  let catalog = null;
  try {
    [detail, catalog] = await Promise.all([
      id ? api(`/api/ingredients/${id}`) : Promise.resolve(null),
      api('/api/market/catalog').catch(() => null), // 원산지 목록이 없어도 식자재 등록 자체는 막지 않습니다.
    ]);
  } catch (e) { toast(errMsg(e), 'err'); return null; }
  const it = detail?.item;
  const canWrite = app.me.plan.writable;
  const units = it && it.used_in > 0 ? UI_UNITS[it.kind] : ALL_UNITS;
  const noPrice = !!it && it.pack_price == null;

  const err = h('div', { class: 'form-err', role: 'alert', hidden: true });
  const name = h('input', { class: 'input', type: 'text', maxLength: 60, autocomplete: 'off', value: it?.name ?? preset.name ?? '' });
  const supplier = h('input', { class: 'input', type: 'text', maxLength: 60, autocomplete: 'off', value: it?.supplier ?? preset.supplier ?? '', placeholder: '예: 한우리유통' });
  const category = termInput({ kind: 'category', maxLength: 30, value: it?.category ?? '', placeholder: '예: 정육, 채소, 양념' });
  const catVal = () => category.control.value.trim();
  // 정육은 원산지가 국가별로 훨씬 다양하고(한우/육우 포함) 다른 식자재와 체계가 달라서 목록을 따로 쓴다.
  const generalOrigins = [['', '선택 안 함'], ...(catalog?.origins.map((o) => [o.code, o.label]) ?? [])];
  const meatOrigins = [['', '선택 안 함'], ...(catalog?.meat_origins.map((o) => [o.code, o.label]) ?? [])];
  const originSel = comboSelect(catVal() === '정육' ? meatOrigins : generalOrigins, it?.origin ?? preset.origin ?? '', { placeholder: '검색 또는 선택' });
  category.control.addEventListener('input', () => {
    originSel.setOptions(catVal() === '정육' ? meatOrigins : generalOrigins);
  });
  const gradeInput = termInput({ kind: 'grade', category: catVal, maxLength: 10, value: it?.grade ?? preset.grade ?? '', placeholder: '예: 1++, Prime (선택)' });
  const cut = termInput({ kind: 'cut', category: catVal, maxLength: 40, value: it?.cut ?? preset.cut ?? '', placeholder: '예: 등심, 삼겹살, 안심 (선택)' });
  const size = numInput({ value: it ? (it.pack_size == null ? '' : n3(it.pack_size)) : preset.pack_size ? n3(preset.pack_size) : '', placeholder: '예: 15' });
  const unit = selectOf(units, it?.pack_unit ?? preset.pack_unit ?? (it ? DISPLAY[it.kind][0] : 'kg'));
  const price = numInput({ value: it ? (it.pack_price == null ? '' : n3(it.pack_price)) : preset.pack_price ? n3(preset.pack_price) : '', placeholder: '예: 18,000' });
  const yld = numInput({ value: n3(it?.yield_pct ?? 100) });
  const preview = h('div', { class: 'preview', 'aria-live': 'polite' });

  const upd = () => {
    const s = parseNum(size.value);
    const p = parseNum(price.value);
    const y = parseNum(yld.value);
    if (!(s > 0 && p > 0)) { fill(preview, '규격과 가격을 넣으면 단가가 계산됩니다.'); return; }
    const u = UNIT[unit.value];
    const [du, df] = DISPLAY[u.kind];
    const per = (p / (s * u.f)) * df;
    const eff = y > 0 && y < 100 ? per / (y / 100) : null;
    const breakdown = u.kind === 'ea' ? null : h('p', { class: 'xs muted', style: 'margin-top:4px' },
      `100${du === 'kg' ? 'g' : 'ml'}당 ${nPrice(per / 10)}원 · 10${du === 'kg' ? 'g' : 'ml'}당 ${nPrice(per / 100)}원`);
    fill(preview, du === '개' ? '1개당 ' : `1${du}당 `, h('b', { class: 'n' }, nPrice(per)), '원',
      eff ? [` · 수율 ${n3(y)}% 반영 시 `, h('b', { class: 'n' }, nPrice(eff)), '원'] : null,
      breakdown);
  };
  for (const el of [size, price, yld]) el.addEventListener('input', upd);
  unit.addEventListener('change', upd);
  upd();

  // 이름 속 규격: 새로 넣을 때 구매 수량 칸이 비어 있으면 채우고, 다르면 한 줄로 알려 준다.
  let sizeTouched = !!it || !!preset.pack_size;
  size.addEventListener('input', () => { sizeTouched = true; });
  unit.addEventListener('change', () => { sizeTouched = true; });
  const nameHint = h('p', { class: 'note-warn', role: 'status', hidden: true });
  const hasUnit = (u) => [...unit.options].some((o) => o.value === u);
  function paintNameHint() {
    const p = packFromName(name.value);
    if (p && p.auto && !sizeTouched && hasUnit(p.unit)) {
      size.value = n3(p.size);
      unit.value = p.unit;
      upd();
    }
    const same = p && parseNum(size.value) === p.size && unit.value === p.unit;
    nameHint.hidden = !p || same || !hasUnit(p.unit);
    if (nameHint.hidden) return;
    fill(nameHint, `이름에 '${p.text}'가 있어요. ${p.text} 묶음 가격이면 구매 수량을 ${n3(p.size)}${p.unit}로 맞춰 주세요. `,
      h('button', { class: 'link-btn', type: 'button', onclick: () => { size.value = n3(p.size); unit.value = p.unit; sizeTouched = true; upd(); paintNameHint(); } },
        `${n3(p.size)}${p.unit}로 바꾸기`));
  }
  name.addEventListener('input', paintNameHint);
  size.addEventListener('input', paintNameHint);
  unit.addEventListener('change', paintNameHint);
  paintNameHint();

  const save = h('button', { class: 'btn', type: 'submit', disabled: !canWrite }, '저장');
  const form = h('form', { novalidate: true },
    err,
    field('식자재 이름', name),
    nameHint,
    h('div', { class: 'two keep' }, field('거래처 (선택)', supplier), field('분류 (선택)', category)),
    h('div', { class: 'two keep' }, field('원산지 (선택)', originSel),
      field('등급 (선택)', gradeInput, '목록에 없으면 직접 입력해도 됩니다.')),
    field('부위 (선택)', cut, '정육류에 주로 씁니다. 그 외 식자재는 비워 둬도 됩니다.'),
    h('div', { class: 'lbl', style: 'margin-bottom:6px' }, '구매 규격과 가격'),
    h('div', { class: 'pair', style: 'margin-bottom:10px' },
      h('div', null, h('label', { class: 'sr', for: 'ie-size' }, '구매 수량'), size),
      h('div', null, h('label', { class: 'sr', for: 'ie-unit' }, '단위'), unit)),
    noPrice ? h('p', { class: 'note-warn' }, h('b', null, '단가가 없는 식자재입니다. '), '구매 규격과 가격을 넣으면 이 식자재를 쓰는 메뉴의 원가에 반영됩니다. 거래명세서를 올려도 채워집니다.') : null,
    field('구매 가격 (원)', price, '명세서에 적힌 한 포장의 가격입니다. 바뀌면 가격 이력에 남고, 쓰는 메뉴의 원가가 다시 계산됩니다.'),
    preview,
    field('수율 (%)', yld, '다듬고 남는 비율입니다. 양파 90, 대파 85처럼 넣으면 실제로 쓰는 양 기준으로 계산합니다. 모르면 100.'),
    it && it.used_in > 0 ? h('p', { class: 'hint', style: 'margin:-4px 0 12px' }, '메뉴에서 쓰는 식자재라서 무게/부피/개수 단위 종류는 바꿀 수 없습니다.') : null,
    h('div', { class: 'btn-row' }, save,
      it ? h('button', { class: 'btn danger', type: 'button', disabled: !canWrite, onclick: onDelete }, '삭제') : null),
    !canWrite ? h('p', { class: 'hint', style: 'margin-top:10px' }, '지금은 수정할 수 없습니다.') : null);
  size.id = 'ie-size';
  unit.id = 'ie-unit';

  const histBox = h('div');
  let histChanged = null;
  const drawHist = () => fill(histBox, histList(detail.history, it, canWrite ? removeHist : null));
  if (detail) {
    drawHist();
    form.append(
      h('div', { class: 'h-sec' }, '가격 이력'),
      histBox,
      detail.coupang ? coupangBox(detail.coupang) : '', // DOM append는 null을 'null' 글자로 넣는다
      h('div', { class: 'h-sec' }, '쓰고 있는 메뉴'),
      detail.used_in.length
        ? h('ul', { class: 'hist' }, detail.used_in.map((m) => h('li', null,
          h('a', { href: `#/menus/${m.menu_id}` }, m.name), h('span', null), h('span', { class: 'nu' }, h('span', { class: 'n' }, n3(m.qty)), h('span', { class: 'u' }, m.unit)))))
        : h('p', { class: 'small muted' }, '아직 어느 메뉴에도 넣지 않았습니다.'));
  }

  // 가격 이력 한 줄 지우기. 가장 최근 기록이면 서버가 지금 단가를 바로 전 기록으로 되돌리므로
  // 위의 규격·가격 칸도 그 값으로 바꿔 둔다(그대로 저장을 눌러 지운 가격이 되살아나지 않게).
  async function removeHist(x) {
    const latest = detail.history[0].id === x.id;
    const prev = detail.history[1];
    const uses = it.used_in > 0 ? ` 이 식자재를 쓰는 메뉴 ${it.used_in}개의 원가도 다시 계산돼요.` : '';
    const message = latest
      ? `${ymd(x.date)} 가격 기록을 지웁니다. 지금 단가가 바로 전 가격(${nPrice(prev.display_price)}원/${it.display_unit})으로 돌아가요.${uses}`
      : `${ymd(x.date)} 가격 기록(${nPrice(x.display_price)}원/${it.display_unit})을 지웁니다. 지금 단가는 그대로예요.`;
    const ok = await confirmDialog({ title: '가격 기록 삭제', message, confirmText: '삭제', danger: true });
    if (!ok) return false;
    let res;
    try {
      res = await api(`/api/ingredients/${it.id}/history/${x.id}`, { method: 'DELETE' });
    } catch (e) { toast(errMsg(e), 'err'); return false; }
    detail.history = res.history;
    drawHist();
    if (res.rolled_back) {
      size.value = n3(res.item.pack_size);
      unit.value = res.item.pack_unit;
      price.value = n3(res.item.pack_price);
      upd();
      toast('삭제했어요. 단가를 바로 전 가격으로 되돌렸어요.');
    } else {
      toast('삭제했어요.');
    }
    // 목록 화면은 대화상자를 닫을 때 새로 그린다(지금 새로 그리면 열린 대화상자가 닫혀 버린다).
    histChanged = res.item;
    return true;
  }

  async function onDelete() {
    const ok = await confirmDialog({ title: '식자재 삭제', message: `'${it.name}'과(와) 가격 이력을 삭제합니다. 되돌릴 수 없습니다.`, confirmText: '삭제', danger: true });
    if (!ok) return;
    try {
      await api(`/api/ingredients/${it.id}`, { method: 'DELETE' });
    } catch (e) { toast(errMsg(e), 'err'); return; }
    histChanged = null;
    dlg.close();
    toast('삭제했습니다.');
    if (onChange) onChange(null);
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    err.hidden = true;
    const body = {
      name: name.value.trim(), supplier: supplier.value.trim(), category: catVal(),
      pack_size: parseNum(size.value), pack_unit: unit.value, pack_price: parseNum(price.value), yield_pct: parseNum(yld.value),
      origin: originSel.value.trim(), grade: gradeInput.control.value.trim(), cut: cut.control.value.trim(),
    };
    const problem = !body.name ? '식자재 이름을 입력해 주세요.'
      : !(body.pack_size > 0) ? '구매 수량을 입력해 주세요.'
        : !(body.pack_price > 0) ? '구매 가격을 입력해 주세요.'
          : !(body.yield_pct > 0 && body.yield_pct <= 100) ? '수율은 1에서 100 사이로 넣어 주세요.' : '';
    if (problem) { err.textContent = problem; err.hidden = false; return; }
    // 오늘 넣은 가격을 다시 고치면, 값이 바뀐 건지 잘못 넣은 걸 고치는 건지 묻는다.
    // 고치는 거면 새 가격 이력, '올랐어요/내렸어요' 알림을 남기지 않는다(2026-12-15 사장님이 이력을 직접 지우던 일).
    const last = detail?.history?.[0];
    const u = UNIT[body.pack_unit];
    const newUnit = u ? body.pack_price / (body.pack_size * u.f) : null;
    const priceMoved = it && it.unit_price != null && newUnit != null && u.kind === it.kind
      && Math.abs(newUnit - it.unit_price) > 1e-9 * Math.max(1, Math.abs(it.unit_price));
    if (priceMoved && last && kstDay(last.date) === kstDay(new Date().toISOString())) {
      const pick = await choiceDialog({
        title: '가격을 바꾸시나요?',
        message: `오늘 넣은 가격(${n3(last.pack_size)}${last.pack_unit} ${n0(last.pack_price)}원)을 바꾸려고 해요. 산 값이 바뀐 건가요, 아니면 처음에 잘못 넣은 걸 고치는 건가요?`,
        choices: [
          { text: '잘못 넣은 걸 고쳐요', value: 'fix', primary: true },
          { text: '값이 바뀌었어요', value: 'moved' },
        ],
      });
      if (!pick) return;
      body.correction = pick === 'fix';
    }
    await busy(save, async () => {
      let res;
      try {
        res = await api(it ? `/api/ingredients/${it.id}` : '/api/ingredients', { method: it ? 'PUT' : 'POST', body });
      } catch (e) { err.textContent = errMsg(e); err.hidden = false; return; }
      histChanged = null;
      dlg.close();
      toast(it ? '저장했습니다.' : `'${res.item.name}'을(를) 등록했습니다.`);
      if (onChange) onChange(res.item);
    });
  });

  const dlg = openDialog({
    title: it ? '식자재 수정' : '식자재 추가', content: form,
    onClose: () => { if (histChanged && onChange) onChange(histChanged); },
  });
  if (!it) name.focus();
  return dlg;
}
