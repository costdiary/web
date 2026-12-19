/* 홈: 들어오자마자 "지금 할 일" 하나만 크게 보여 준다.
   2026-12-09 남기: "홈 화면이 너무 어지러워서 뭘 어떻게 눌러야 하는지 모르는 것 같다."
   예전 홈은 바로 가기 3칸, 요약 숫자 7개, 알림 띠, 배달 안내, 오른 식자재 막대그래프, 원가율 높은 메뉴,
   단가 확인, 최근 명세서까지 한 화면에 쌓여 있어서 무엇부터 눌러야 할지 보이지 않았다.
   지금 홈은 세 덩어리뿐이다.
   1) 지금 할 일: 가게 상태를 보고 가장 급한 일 하나를 골라 큰 버튼 하나로 보여 준다(nextTask).
   2) 우리 가게 원가율: 숫자 하나와 막대 하나.
   3) 확인해 볼 것: 나머지 일을 한 줄씩. 누르면 그 내용이 있는 화면으로 간다.
   자세한 목록(오른 식자재별 메뉴 영향, 메뉴별 막대)은 식자재·메뉴 화면에 이미 있어서 홈에서는 뺐다.
   단가 넣기는 아래 가운데 버튼, 메뉴 추가는 메뉴 칸, 매출 넣기는 '전체'에 있다. */
import { h, api, icon, n0, n1, nT, ago, busy, refreshRoute, toast, ocrOn, invoiceEntry } from './core.js';
import { marginBar, stamp, emptyBlock, sgn } from './ui.js';
import { openIngredientEditor } from './ingredients.js';
import { QUICK_MENUS } from './quickstart.js';

/* 식자재 화면을 특정 보기(오른 것, 확인 필요, 단가 없음)로 열기 */
function toIngredients(mode) {
  return () => { try { sessionStorage.setItem('cd-ing-mode', mode); } catch { /* 저장 못 해도 전체 보기로 열림 */ } };
}

function onboarding() {
  const seed = h('button', { class: 'btn sm', type: 'button', 'aria-label': '예시 데이터로 둘러보기' }, '둘러보기');
  seed.addEventListener('click', () => busy(seed, async () => {
    await api('/api/demo/seed', { method: 'POST' });
    toast('예시 식당의 식자재 14개와 메뉴 5개를 넣었습니다.');
    refreshRoute();
  }));
  const other = (href, title, sub, btn) => h('li', null, h('a', { class: 'row', href },
    h('div', { class: 'row-main' }, h('span', { class: 'row-title' }, title), h('div', { class: 'row-sub' }, sub)),
    h('span', { class: 'btn ghost sm' }, btn)));
  // 2026-12-09 남기: 홈에서 메뉴 등록도 안 해 보고 나간다. 예전에는 설명 글 + 작은 '시작' 버튼 하나라
  // 무엇을 하는 건지 감이 안 왔다. 이제 홈에서 바로 메뉴 이름을 누르면 그 메뉴의 재료 적는 화면으로 간다.
  const pickMenu = (q) => () => { try { sessionStorage.setItem('cd-qs-pick', q); } catch { /* 검색 칸만 비어서 열림 */ } };
  const find = h('input', { class: 'input ob-find', type: 'search', maxLength: 60, autocomplete: 'off', placeholder: '다른 메뉴 이름 (예: 순두부찌개)', 'aria-label': '메뉴 이름', enterkeyhint: 'search' });
  const findGo = h('button', { class: 'btn', type: 'submit' }, '찾기');
  const form = h('form', { class: 'ob-find-row', role: 'search' }, find, findGo);
  form.addEventListener('submit', (e) => { e.preventDefault(); const q = find.value.trim(); if (!q) { find.focus(); return; } pickMenu(q)(); location.hash = '#/start'; });
  return h('section', { class: 'sheet ob-first' },
    h('p', { class: 'home-kicker' }, '첫 메뉴 원가 내보기, 3분이면 돼요'),
    h('h2', { class: 'ob-q' }, '어떤 메뉴를 파세요?'),
    h('p', { class: 'home-task-s' }, '하나만 눌러 보세요. 재료와 1인분 양은 채워 드려요. 산 가격만 적으면 한 그릇에 얼마 남는지, 배달앱 수수료를 떼면 얼마 남는지까지 나와요.'),
    h('div', { class: 'ob-menus' }, QUICK_MENUS.map((m) =>
      h('a', { class: 'ob-menu', href: '#/start', onclick: pickMenu(m) }, m))),
    form,
    h('details', { class: 'ob-more' },
      h('summary', { class: 'small' }, '다른 방법으로 시작하기'),
      h('ul', { class: 'rows', style: 'margin-top:8px' },
        h('li', null, h('div', { class: 'row' },
          h('div', { class: 'row-main' }, h('span', { class: 'row-title' }, '예시 식당으로 둘러보기'),
            h('div', { class: 'row-sub' }, '가상의 한식당 메뉴 5개, 식자재 14개가 한 번에 들어가요. 마음에 안 들면 그냥 지우면 됩니다.')), seed)),
        ocrOn()
          ? other('#/invoice', '거래명세서 사진으로 시작', '사진에 찍힌 품목과 단가를 그대로 식자재로 등록해 드려요.', '올리기')
          : other('#/invoice', '영수증, 명세서 단가로 시작', '산 재료와 가격을 적으면 식자재로 등록해 드려요.', '넣기'),
        other('#/import', '쓰던 앱, 엑셀에서 가져오기', '쓰던 단가표나 레시피 파일, 그대로 올리면 옮겨 드립니다.', '가져오기'),
        other('#/menus/photo', '요리 사진으로 메뉴 만들기', '재료 양을 몰라도 괜찮아요. 사진만 보고 어림잡아 초안을 잡아 드립니다.', '사진 올리기'),
        other('#/ingredients', '식자재부터 직접 등록', '구매 규격과 가격만 넣으면 kg, L, 개당 단가는 계산해 드려요.', '등록'))));
}

function todayLabel() {
  const d = new Date(Date.now() + 9 * 3600e3); // 한국 시간
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${'일월화수목금토'[d.getUTCDay()]}요일`;
}

/* 가게 상태를 보고 가장 먼저 할 일 하나. 위에 있을수록 급하다.
   단가 없는 재료가 있으면 다른 숫자가 다 틀리니 그게 먼저, 그다음 손해 보는 배달, 목표를 넘은 메뉴, 값이 오른 재료,
   오래된 단가 순. 아무것도 없으면 매일 하는 일(명세서 단가 넣기). */
function nextTask(d) {
  const s = d.summary;
  const over = d.worst_menus.filter((m) => m.status !== 'good');
  if (!s.menu_count) {
    return { key: 'menu', tone: 'good', title: '첫 메뉴 원가를 내 보세요',
      text: `식자재 ${s.ingredient_count}개가 들어 있어요. 메뉴 이름을 고르면 재료와 1인분 양을 채워 드리고, 한 그릇에 얼마 남는지 바로 나와요.`,
      label: '메뉴 하나 원가 내보기', href: '#/start' };
  }
  if (d.unpriced_count) {
    return { key: 'unpriced', tone: 'warn', title: `단가가 없는 식자재가 ${d.unpriced_count}개 있어요`,
      text: '단가가 없으면 그 재료는 메뉴 원가에 안 들어가요. 산 가격만 넣어 주세요.',
      label: '단가 채우기', href: '#/ingredients', onclick: toIngredients('nop') };
  }
  if (d.delivery.loss_count) {
    const x = d.delivery.loss[0];
    return { key: 'loss', tone: 'bad', title: `${x.name}, ${x.channel}에서 팔면 손해예요`,
      text: `배달 한 건에 ${sgn(x.profit)}원. ${x.recommended_price ? `배달 판매가를 ${n0(x.recommended_price)}원으로 올리면 목표에 맞아요.` : '판매가를 올리거나 재료비를 줄여야 해요.'}`,
      label: `${x.name} 보기`, href: `#/menus/${x.menu_id}` };
  }
  if (over.length) {
    const m = over[0];
    return { key: 'over', tone: m.status, title: `${m.name}, 재료비가 판매가의 ${n1(m.cost_ratio)}%예요`,
      text: m.recommended_price && m.price_gap > 0
        ? `목표 ${nT(s.target)}%에 맞추려면 판매가 ${n0(m.recommended_price)}원(지금보다 ${n0(m.price_gap)}원 더). 재료를 바꿔 봐도 돼요.`
        : `목표 ${nT(s.target)}%보다 높아요. 재료 양이나 판매가를 살펴봐 주세요.`,
      label: `${m.name} 보기`, href: `#/menus/${m.id}` };
  }
  if (d.alerts.length) {
    const a = d.alerts[0];
    return { key: 'rising', tone: 'warn', title: `${a.name} 값이 ${Math.abs(a.change_pct).toFixed(1)}% 올랐어요`,
      text: `${n0(a.prev_price)}원에서 ${n0(a.price)}원(${a.unit}당)으로 올랐어요. 이걸 쓰는 메뉴의 원가도 같이 올랐어요.`,
      label: '오른 식자재 보기', href: '#/ingredients', onclick: toIngredients('up') };
  }
  if (d.stale.length) {
    const i = d.stale[0];
    return { key: 'stale', tone: 'warn', title: `${i.name} 단가, 지금도 같은가요?`,
      text: `${ago(i.checked_at)}에 마지막으로 확인했어요. 요즘 산 가격과 같으면 그대로 저장만 하면 돼요.`,
      label: '단가 확인하기', open: i.id };
  }
  const e = invoiceEntry();
  return { key: 'daily', tone: 'good', title: '지금은 급한 일이 없어요',
    text: ocrOn() ? '오늘 받은 거래명세서를 찍어 두면 값이 오른 재료를 바로 알려 드려요.' : '오늘 산 재료 가격을 넣어 두면 값이 오른 재료를 바로 알려 드려요.',
    label: e.label, href: '#/invoice' };
}

function taskCard(t) {
  const btn = t.open
    ? h('button', { class: 'btn home-go', type: 'button', onclick: () => openIngredientEditor(t.open, refreshRoute) }, t.label, icon('chevron', 18))
    : h('a', { class: 'btn home-go', href: t.href, onclick: t.onclick }, t.label, icon('chevron', 18));
  return h('section', { class: `sheet home-task is-${t.tone}`, 'aria-labelledby': 'task-t' },
    h('p', { class: 'home-kicker' }, '지금 할 일'),
    h('h2', { id: 'task-t', class: 'home-task-t' }, t.title),
    h('p', { class: 'home-task-s' }, t.text),
    btn);
}

/* 우리 가게 원가율: 큰 숫자 하나, 막대 하나, 한 줄 설명 */
function statusCard(s) {
  if (s.avg_cost_ratio == null) {
    return h('section', { class: 'sheet' }, emptyBlock({
      title: '메뉴를 만들면 원가율이 나와요',
      text: `식자재 ${s.ingredient_count}개가 등록되어 있어요. 메뉴에 재료와 양을 넣어 보세요.`,
      actions: [h('a', { class: 'btn', href: '#/start' }, '메뉴 하나 원가 내보기')],
    }));
  }
  const hasSales = (s.sales_total || 0) > 0;
  // sales_ingredient_cost는 메뉴별 판매 수량만 넣어도 채워지는데 총 매출은 비어 있을 수 있다(분모 0). 매출이 있을 때만 쓴다.
  const real = hasSales && s.sales_ingredient_cost != null;
  const ratio = real ? (s.sales_ingredient_cost / s.sales_total) * 100 : s.avg_cost_ratio;
  const st = ratio <= s.target ? 'good' : ratio <= s.target + 5 ? 'warn' : 'bad';
  return h('section', { class: 'sheet home-status', 'aria-labelledby': 'st-t' },
    h('div', { class: 'home-status-h' },
      h('h2', { id: 'st-t' }, real ? '이번 달 원가율' : '우리 가게 원가율'),
      h('span', { class: 'home-big' }, h('span', { class: 'n' }, n1(ratio)), '%'), stamp(st)),
    marginBar({ ratio, target: s.target, big: true, labels: true }),
    h('p', { class: 'kpi-sub' }, real
      ? `이번 달 매출 ${n0(s.sales_total)}원 중 재료비 ${n0(s.sales_ingredient_cost)}원.`
      : s.over_target
        ? `메뉴 ${s.menu_count}개 중 ${s.over_target}개가 목표 ${nT(s.target)}%를 넘어요.`
        : `메뉴 ${s.menu_count}개 모두 목표 ${nT(s.target)}% 안이에요.`));
}

/* 나머지 할 일을 한 줄씩. 지금 할 일 카드에 이미 나온 것은 뺀다. */
function checkList(d, shown) {
  const s = d.summary;
  const over = d.worst_menus.filter((m) => m.status !== 'good').length ? s.over_target : 0;
  const rows = [
    ['unpriced', d.unpriced_count, '단가가 없는 식자재', '#/ingredients', toIngredients('nop')],
    ['loss', d.delivery.loss_count, '배달하면 손해인 메뉴', '#/delivery'],
    ['over', over, '목표 원가율을 넘는 메뉴', '#/menus'],
    ['rising', s.rising_count, '요즘 값이 많이 오른 식자재', '#/ingredients', toIngredients('up')],
    ['stale', s.stale_count, '단가를 확인할 식자재', '#/ingredients', toIngredients('stale')],
    ['est', d.estimated_menu_count, '사진으로 양을 어림잡은 메뉴', '#/menus'],
  ].filter(([k, c]) => c && (k !== shown || c > 1));
  if (s.menu_count && !d.delivery.configured) rows.push(['delivery', -1, '배달앱 수수료 넣기', '#/delivery']);
  if (!rows.length) return null;
  return h('section', { class: 'sheet', 'aria-labelledby': 'ck-t' },
    h('div', { class: 'sheet-h' }, h('h2', { id: 'ck-t' }, '확인해 볼 것')),
    h('ul', { class: 'rows' }, rows.map(([, c, label, href, onclick]) => h('li', null,
      h('a', { class: 'row home-check', href, onclick },
        h('span', { class: 'row-title' }, label),
        h('span', { class: 'home-check-end' }, c > 0 ? h('b', { class: 'n' }, `${n0(c)}개`) : null, icon('chevron', 18)))))));
}

const helpLine = () => h('p', { class: 'home-help small' }, '쓰는 법이 헷갈리면 ', h('a', { href: '#/help' }, '사용 설명서'), '를 보세요.');

export async function render(box) {
  const d = await api('/api/dashboard');
  const s = d.summary;
  const fresh = !s.menu_count && !s.ingredient_count;
  box.append(h('div', { class: 'page-h' }, h('h1', null, fresh ? '반가워요, 사장님' : '오늘의 원가', h('span', { class: 'sub' }, todayLabel()))));
  if (fresh) {
    box.append(onboarding(), helpLine());
    return;
  }
  const t = nextTask(d);
  box.append(h('div', { class: 'home' },
    taskCard(t),
    statusCard(s),
    checkList(d, t.key),
    helpLine()));
}
