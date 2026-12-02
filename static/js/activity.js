/* 로그인한 사장님의 화면 이동·클릭 기록(운영자 화면 '로그인 후 클릭', 서버 app/activity.py).

   - 본 화면 주소('#/menus/12' → 서버에서 '#/menus/:id')와 누른 버튼·링크·탭의 글자(40자까지)만 보낸다.
   - 입력칸에 적은 값, 금액, 사진은 보내지 않는다. 운영자 화면(#/admin)은 남기지 않는다.
   - 몇 초마다 모아 보내고, 화면을 떠날 때 남은 것을 마저 보낸다. 실패해도 앱 사용에는 영향 없음. */
let on = false;
let queue = [];
let timer = null;
let wired = false;

function route() { return (location.hash || '#/').split('?')[0]; }

function flush(leaving = false) {
  clearTimeout(timer);
  timer = null;
  if (!queue.length) return;
  const body = JSON.stringify({ events: queue.splice(0, 40) });
  try {
    fetch('/api/activity', {
      method: 'POST', credentials: 'same-origin', keepalive: leaving,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body,
    }).catch(() => {});
  } catch { /* 무시 */ }
  if (queue.length) flush(leaving);
}

function push(ev) {
  if (!on || route().startsWith('#/admin')) return;
  queue.push(ev);
  if (queue.length >= 40) flush();
  else if (!timer) timer = setTimeout(() => flush(false), 4000);
}

const CLICKABLE = 'a,button,summary,[role="tab"],[role="radio"],[role="button"],[role="menuitem"],label.chip,.tab';

function labelOf(el) {
  const t = el.getAttribute('data-track') || el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '';
  return t.replace(/\s+/g, ' ').trim().slice(0, 40);
}

function onClick(e) {
  if (!on) return;
  const el = e.target instanceof Element ? e.target.closest(CLICKABLE) : null;
  if (!el || el.closest('[data-no-track]')) return;
  const label = labelOf(el);
  if (label) push({ k: 'click', r: route(), l: label });
}

export function page(hash) {
  push({ k: 'page', r: (hash || '#/').split('?')[0] });
}

export function start() {
  on = true;
  if (wired) return;
  wired = true;
  document.addEventListener('click', onClick, true);
  window.addEventListener('pagehide', () => flush(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(true); });
}

export function stop() { flush(true); on = false; }
