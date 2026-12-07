/* 안내 글 /guide/cost-calculation 의 "원가로 판매가·마진율" 계산기. 브라우저 안에서만 계산한다.
   첫 화면 숫자는 HTML에 미리 적어 두었다(자바스크립트를 실행하지 않는 검색엔진도 읽도록). */
(() => {
  const form = document.getElementById('mcalc');
  if (!form) return;
  const $ = (id) => document.getElementById(id);
  const num = (id) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : 0; };
  const won = (v) => `${Math.round(v).toLocaleString('ko-KR')}원`;
  const pct = (v) => (Number.isFinite(v) ? `${v.toFixed(1)}%` : '-');
  function update() {
    const cost = num('mCost'), target = num('mTarget') / 100, price = num('mPrice');
    $('mSuggest').textContent = target < 1 ? won(cost / (1 - target)) : '-';
    $('mRate').textContent = price > 0 ? pct((cost / price) * 100) : '-';
    $('mMargin').textContent = price > 0 ? pct(((price - cost) / price) * 100) : '-';
    $('mMarkup').textContent = cost > 0 ? pct(((price - cost) / cost) * 100) : '-';
  }
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('input', update);
  update();
})();
