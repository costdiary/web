/* 가입 전 이탈 추적(운영자 화면 '가입 전 이탈'용, 서버 app/journey.py).

   - 로그인하지 않은 방문자가 첫 화면·안내 글에서 어디까지 보고, 가입 창의 어느 단계에서 멈췄는지 남긴다.
   - 세션 번호는 무작위 값이고 이 탭의 sessionStorage 에만 둔다(쿠키 아님). 탭을 닫거나 30분 동안
     아무것도 안 하면 새 번호가 된다. 이메일·입력한 값·IP 는 보내지 않는다. 보내는 건 단계 이름뿐.
   - 몇 초마다 모아서 보내고, 화면을 떠날 때(pagehide) 남은 것을 마저 보낸다. 실패해도 화면에는 영향 없음. */
import { firstSource } from './firstsrc.js';

const KEY = 'jx';
const IDLE_MS = 30 * 60e3;
let queue = [];
let timer = null;
let off = false;
let maxScroll = 0;
let sentScroll = 0;
const sentOnce = new Set();

/* 운영자 본인과 점검용 브라우저는 통계에서 뺀다. 운영자로 로그인한 적이 있거나 주소 끝에 ?notrack=1 을 붙여 연
   브라우저는 이 표시를 남기고, 그 뒤로는 아무 단계도 보내지 않는다(?notrack=0 으로 되돌린다).
   방문자 기기에는 생기지 않는 표시이고, 서버로 보내는 값도 아니다. */
const MUTE_KEY = 'cd_notrack';
export function muteThisBrowser(on = true) {
  try { if (on) localStorage.setItem(MUTE_KEY, '1'); else localStorage.removeItem(MUTE_KEY); } catch { /* 저장소를 못 쓰면 그대로 둔다 */ }
}
export function muted() {
  try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
}

function newId() {
  const a = new Uint8Array(12);
  (window.crypto || window.msCrypto).getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

function session() {
  let s = null;
  try { s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { /* 저장소를 못 쓰면 이 화면에서만 */ }
  const now = Date.now();
  if (!s || !s.id || now - (s.t || 0) > IDLE_MS) {
    s = { id: newId(), t: now, entry: entryPath(), fresh: true };
  }
  s.t = now;
  try { sessionStorage.setItem(KEY, JSON.stringify({ id: s.id, t: s.t, entry: s.entry })); } catch { /* 무시 */ }
  return s;
}

function entryPath() {
  const p = location.pathname.replace(/\/+$/, '') || '/';
  return /^\/(guide(\/[a-z0-9-]+)?|about)?$/.test(p) ? p : '/';
}

function flush(leaving = false) {
  clearTimeout(timer);
  timer = null;
  if (maxScroll > sentScroll) { queue.push({ s: 'scroll', d: maxScroll }); sentScroll = maxScroll; }
  if (!queue.length) return;
  const s = session();
  const body = JSON.stringify({ sid: s.id, entry: s.entry, src: firstSource(), events: queue.splice(0, 30) });
  try {
    fetch('/api/journey', {
      method: 'POST', credentials: 'same-origin', keepalive: leaving,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body,
    }).catch(() => {});
  } catch { /* 무시 */ }
  if (queue.length) flush(leaving);
}

/* 단계 하나. once=false 면 같은 단계를 여러 번 보낸다(가입 창 열기·닫기·오류처럼). */
export function step(name, detail = '', { once = true, now = false } = {}) {
  if (off || muted()) return;
  const k = `${name}|${once ? '' : Math.random()}`;
  if (once && sentOnce.has(k)) return;
  sentOnce.add(k);
  queue.push(detail ? { s: name, d: String(detail).slice(0, 80) } : { s: name });
  if (now) { flush(true); return; }
  if (!timer) timer = setTimeout(() => flush(false), 2500);
}

/* 로그인한 사장님 화면에서는 아무것도 보내지 않는다. 가입·로그인 직후의 마무리 단계만 예외. */
export function stop() { flush(true); off = true; }

/* 첫 화면 구역(data-jx="pain" 같은 표시가 있는 요소). 구역 윗부분이 화면 위쪽 60% 안으로 한 번이라도 올라오면
   본 것으로 센다. 빨리 휙 내려서 지나친 구역도 '지나갔다'로 잡히도록 화면 위치로 계산한다. */
let sections = [];
function checkSections() {
  if (!sections.length) return;
  const line = window.innerHeight * 0.6;
  sections = sections.filter((el) => {
    if (!el.isConnected) return false;
    if (el.getBoundingClientRect().top < line) { step(`sec:${el.dataset.jx}`); return false; }
    return true;
  });
}
let raf = 0;
export function watchSections(root) {
  sections = Array.from(root.querySelectorAll('[data-jx]'));
  checkSections();
}

function onScroll() {
  const h = document.documentElement;
  const max = h.scrollHeight - h.clientHeight;
  if (max <= 0) return;
  const pct = Math.round((window.scrollY / max) * 100);
  if (pct > maxScroll) maxScroll = Math.min(100, pct);
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; checkSections(); });
}

/* 소셜 가입·로그인은 다른 사이트를 거쳐 첫 화면으로 ?joined=kakao / ?login=kakao 를 붙여 돌아온다.
   analytics.js 가 주소를 지우기 전에(이 파일이 먼저 실행됨) 읽어 둔다. */
const q = new URLSearchParams(location.search);
if (q.get('notrack') === '1') muteThisBrowser(true);
else if (q.get('notrack') === '0') muteThisBrowser(false);
const socialJoined = q.get('joined');
const socialLogin = q.get('login');

export function start() {
  off = false;
  session();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('pagehide', () => flush(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(true); });
}

/* 앱 시작 때 한 번: 소셜로 막 가입·로그인하고 돌아온 경우 그 세션을 마무리한다. */
export function finishSocial() {
  if (socialJoined) step('done', socialJoined, { now: true });
  else if (socialLogin) step('login_done', socialLogin, { now: true });
}
