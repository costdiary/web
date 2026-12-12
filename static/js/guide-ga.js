/* 안내 글(/guide/...) 페이지용 GA4. 이 페이지에는 앱 화면용 스타일이 없어서 동의 창은 띄우지 않고,
   첫 화면에서 이미 "통계"를 허용한 사람만 이 페이지 방문을 보낸다(같은 사이트라 선택이 공유됨).
   허용 전의 방문은 서버의 운영 현황(방문자 수)에만 잡힌다. */
import { app } from './core.js';
import { initAnalytics, page } from './analytics.js';
import './firstsrc.js';
import * as journey from './journey.js';

(async () => {
  try {
    const res = await fetch('/api/public', { credentials: 'same-origin' });
    app.pub = res.ok ? await res.json() : {};
  } catch { return; }
  initAnalytics(app.pub, { banner: false });
  page(location.pathname, document.title);
  // 가입 전 이탈 추적: 로그인 안 한 방문자만. 안내 글을 읽고 시작하기로 넘어가는지, 계산기를 써 봤는지.
  if (!app.pub.logged_in) {
    journey.start();
    journey.step('view', location.pathname, { now: true });
    document.addEventListener('click', (e) => {
      const el = e.target instanceof Element ? e.target : null;
      const a = el?.closest('a[href="/"]');
      if (a) journey.step('guide_cta', (a.textContent || '').trim().slice(0, 40), { now: true });
      // 글 위쪽 '가입 없이 계산해 보기'(guide_try), 'AI 비서에게 맡기기'(guide_ai) 입구
      const t = el?.closest('a[data-jx]');
      if (t) journey.step(t.dataset.jx, location.pathname, { now: true });
    }, true);
    document.addEventListener('input', () => journey.step('guide_calc'), { once: true });
  }
})();
