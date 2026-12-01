/* 처음 들어온 경로(쓰레드, 네이버 검색 등)를 이 브라우저에 30일 기억했다가, 가입할 때 같이 보낸다.
   운영 현황의 '가입 경로'용이며 사이트 이름이나 utm_source 값만 남긴다(주소 전체, 검색어는 남기지 않음).
   직접 들어온 기록만 있을 때 다른 사이트에서 오면 그 경로로 바꾼다. 서버의 app/visits.py _source 와 같은 규칙. */
const KEY = 'first_src';
const KEEP_MS = 30 * 24 * 3600e3;

function current() {
  try {
    const utm = (new URLSearchParams(location.search).get('utm_source') || '').trim().toLowerCase().slice(0, 40);
    if (utm) return utm;
    if (!document.referrer) return '';
    let host = new URL(document.referrer).hostname.toLowerCase();
    if (!host || host === location.hostname) return '';
    if (host.startsWith('www.')) host = host.slice(4);
    if (host.startsWith('m.')) host = host.slice(2);
    return host.slice(0, 60);
  } catch { return ''; }
}

function read() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    return v && Date.now() - v.t < KEEP_MS ? v : null;
  } catch { return null; }
}

(function remember() {
  const now = current();
  const old = read();
  if (old && (old.s || !now)) return;
  try { localStorage.setItem(KEY, JSON.stringify({ s: now, t: Date.now() })); } catch { /* 저장 못 해도 가입은 된다 */ }
})();

/* 가입할 때 보낼 값. 기록이 없으면 지금 들어온 경로. 빈 값은 서버에서 '직접'으로 저장된다. */
export function firstSource() {
  const v = read();
  return v ? v.s : current();
}
