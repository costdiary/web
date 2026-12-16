/* 메뉴 사이즈 추가와 이름 비교에 쓰는 작은 규칙(화면 없이 node로도 확인할 수 있게 따로 둔다).
   2026-12-15 남기: 음료 가게가 L 사이즈를 메뉴로 따로 만들면서 재료를 매번 다시 넣고,
   "딸기바나나 L 사이즈", "쥬스L"처럼 이름이 제각각이 됐다. 사이즈는 고르거나 직접 적고,
   영어 소문자는 대문자로 바꾼다. 양이 늘어나니 재료 양에 곱할 배수도 함께 정한다. */

export const SIZE_GROUPS = [
  ['소', '중', '대'],
  ['S', 'M', 'L', 'XL'],
  ['1인분', '2인분', '3인분'],
];

/* 사이즈 글자 정리: 앞뒤 공백, 겹친 공백을 줄이고 영어 소문자는 대문자로.
   숫자 바로 뒤에 붙은 단위(500ml, 1kg)는 단위라서 그대로 둔다. */
export function sizeLabel(v) {
  return String(v || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(^|[^0-9a-zA-Z])([a-z]+)/g, (_, pre, w) => pre + w.toUpperCase())
    .slice(0, 20);
}

/* 새 메뉴 이름: 원래 이름 뒤에 한 칸 띄우고 사이즈. 60자 안으로. */
export function sizedName(base, size) {
  const b = String(base || '').trim();
  const s = sizeLabel(size);
  if (!s) return b.slice(0, 60);
  return `${b.slice(0, Math.max(0, 59 - s.length))} ${s}`.trim();
}

/* 'N인분'이면 원래 메뉴가 몇 인분인지 보고 배수를 짐작한다. 모르면 null(사장님이 고름). */
export function suggestScale(base, size) {
  const m = /(\d+(?:\.\d+)?)\s*인분/.exec(sizeLabel(size));
  if (!m) return null;
  const b = /(\d+(?:\.\d+)?)\s*인분/.exec(String(base || ''));
  const from = b ? Number(b[1]) : 1;
  const n = Number(m[1]) / from;
  return n > 0 ? Math.round(n * 100) / 100 : null;
}

/* 이름 비교용 열쇠: 띄어쓰기, 대소문자, '쥬스/주스'처럼 흔히 섞어 쓰는 표기를 같게 본다. */
export function nameKey(v) {
  return String(v || '')
    .toLowerCase()
    .replace(/쥬스/g, '주스')
    .replace(/[\s·.,_\-()[\]]+/g, '');
}

/* 같은 가게의 다른 메뉴 중 이름이 사실상 같은 것(띄어쓰기만 다른 것 포함). 자기 자신은 뺀다. */
export function sameNameMenus(name, menus, selfId = null) {
  const k = nameKey(name);
  if (!k) return [];
  return menus.filter((m) => m.id !== selfId && nameKey(m.name) === k);
}
