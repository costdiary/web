/* 설정 > AI 비서 연결: 비밀번호 대신 연결 키로 메타 뮤즈, Claude, ChatGPT 같은 AI 비서를 원가다이어리에 연결한다.
   키 원문은 만들 때 한 번만 보여 주고, 목록에는 끝 네 자리만 보인다. */
import { h, api, fill, busy, toast, errMsg, field, openDialog, confirmDialog, ymd } from './core.js';

function copyBtn(text, label = '복사') {
  const b = h('button', { class: 'btn ghost sm', type: 'button' }, label);
  b.addEventListener('click', () => {
    const done = () => { b.textContent = '복사됨'; setTimeout(() => { b.textContent = label; }, 1600); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => toast('복사하지 못했습니다. 글을 길게 눌러 복사해 주세요.', 'err'));
    else toast('복사하지 못했습니다. 글을 길게 눌러 복사해 주세요.', 'err');
  });
  return b;
}

function copyField(label, value, hint) {
  const out = h('input', { class: 'input mono', type: 'text', readOnly: true, value, spellcheck: false, autocomplete: 'off' });
  out.addEventListener('focus', () => out.select());
  return field(label, h('div', { class: 'ak-copy' }, out, copyBtn(value)), hint);
}

function sayText(url) {
  return `원가다이어리 커넥터(MCP)를 만들어줘.
주소: ${url}
방식: Streamable HTTP, 인증은 Authorization: Bearer 헤더야.
키는 대화창 말고 보안 입력 칸으로 줄게.
연결되면 내 식자재랑 메뉴 넣고 원가율 알려줘.`;
}

function showNewKey(res) {
  const body = h('div', { class: 'ak-new' },
    h('p', { class: 'ak-warn', role: 'note' }, '이 키는 지금 한 번만 보여요. 창을 닫기 전에 AI 비서에 넣어 두세요.'),
    copyField('연결 주소', res.mcp_url),
    copyField('연결 키', res.key, 'AI 비서가 띄우는 보안 입력 칸(키, 토큰, Authorization)에만 넣으세요. 대화창에는 붙여넣지 마세요.'),
    h('div', { class: 'field' },
      h('div', { class: 'lbl' }, 'AI 비서에게 이렇게 말하세요'),
      h('pre', { class: 'ak-say' }, sayText(res.mcp_url)),
      h('div', { class: 'btn-row', style: 'margin-top:8px' }, copyBtn(sayText(res.mcp_url), '말 복사'),
        h('a', { class: 'btn ghost sm', href: '/ai#connect', target: '_blank', rel: 'noopener' }, '자세한 방법'))),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, '다 넣었어요')));
  const dlg = openDialog({ title: '연결 키를 만들었어요', content: body, wide: true });
}

function openCreate(onDone) {
  const err = h('div', { class: 'form-err', role: 'alert', hidden: true });
  const name = h('input', { class: 'input', type: 'text', maxLength: 30, value: '', placeholder: '예: 메타 뮤즈', autocomplete: 'off' });
  const rw = h('input', { type: 'radio', name: 'ak-scope', value: 'rw', checked: true });
  const ro = h('input', { type: 'radio', name: 'ak-scope', value: 'ro' });
  const btn = h('button', { class: 'btn', type: 'submit' }, '키 만들기');
  const form = h('form', { novalidate: true },
    err,
    field('어떤 AI 비서에 쓸 건가요?', name, '나중에 목록에서 알아보기 위한 이름이에요.'),
    h('div', { class: 'field' }, h('div', { class: 'lbl' }, '맡길 일'),
      h('div', { class: 'radios', role: 'radiogroup' },
        h('label', { class: 'radio' }, rw, h('span', null, h('b', null, '읽기와 입력'), h('div', { class: 'hint' }, '식자재, 메뉴를 넣고 가격을 고치고 원가율을 읽어요. 지우기와 설정 바꾸기는 못 해요.'))),
        h('label', { class: 'radio' }, ro, h('span', null, h('b', null, '읽기만'), h('div', { class: 'hint' }, '원가율과 목록을 보기만 하고 아무것도 저장하지 못해요.'))))),
    btn);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    err.hidden = true;
    await busy(btn, async () => {
      let res;
      try {
        res = await api('/api/agent-keys', { method: 'POST', body: { name: name.value.trim() || 'AI 비서', can_write: rw.checked } });
      } catch (e) { err.textContent = errMsg(e); err.hidden = false; return; }
      dlg.close();
      showNewKey(res);
      onDone();
    });
  });
  const dlg = openDialog({ title: 'AI 비서 연결 키 만들기', content: form });
  name.focus();
}

export function agentSection() {
  const list = h('div', { class: 'skel' });
  const add = h('button', { class: 'btn sm', type: 'button' }, '연결 키 만들기');
  const section = h('section', { class: 'sheet', id: 'ai-connect' },
    h('div', { class: 'sheet-h' }, h('h2', null, 'AI 비서 연결'), h('a', { class: 'small', href: '/ai#connect', target: '_blank', rel: 'noopener' }, '연결 방법')),
    h('p', { class: 'small muted', style: 'margin-bottom:10px' }, '메타 뮤즈, Claude, ChatGPT처럼 커넥터(MCP)를 지원하는 AI 비서에 연결 키를 넣으면, 비밀번호를 알려 주지 않아도 AI 비서가 식자재와 메뉴를 넣고 원가율을 읽어 와요. 키는 언제든 끊을 수 있어요.'),
    list,
    h('div', { class: 'btn-row', style: 'margin-top:10px' }, add));

  async function paint() {
    let d;
    try { d = await api('/api/agent-keys'); } catch (e) { list.classList.remove('skel'); fill(list, h('p', { class: 'small muted' }, errMsg(e))); return; }
    list.classList.remove('skel');
    add.disabled = d.items.length >= d.max;
    if (!d.items.length) { fill(list, h('p', { class: 'small' }, '아직 연결한 AI 비서가 없어요.')); return; }
    fill(list, h('ul', { class: 'ak-list' }, ...d.items.map((k) => {
      const cut = h('button', { class: 'btn ghost sm', type: 'button' }, '끊기');
      cut.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: '연결 끊기', message: `'${k.name}' 키를 끊으면 그 AI 비서는 바로 원가다이어리에 들어올 수 없어요. 넣어 둔 식자재와 메뉴는 그대로예요.`, confirmText: '끊기', danger: true });
        if (!ok) return;
        await busy(cut, async () => {
          try { await api(`/api/agent-keys/${k.id}`, { method: 'DELETE' }); } catch (e) { toast(errMsg(e), 'err'); return; }
          toast('연결을 끊었어요.');
          paint();
        });
      });
      return h('li', { class: 'ak-row' },
        h('div', { class: 'ak-main' },
          h('b', null, k.name),
          h('span', { class: `ak-scope${k.can_write ? ' rw' : ''}` }, k.can_write ? '읽기와 입력' : '읽기만'),
          h('div', { class: 'small muted' }, `…${k.hint} · ${k.last_used_at ? `마지막 사용 ${ymd(k.last_used_at)}` : '아직 안 씀'} · ${ymd(k.expires_at)}까지`)),
        cut);
    })));
  }
  add.addEventListener('click', () => openCreate(paint));
  paint();
  return section;
}
