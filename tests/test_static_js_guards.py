"""화면 스크립트의 정적 검사: 사람이 눈으로 찾은 결함이 다시 생기지 않게 막는다."""
import re
from pathlib import Path

JS = Path(__file__).resolve().parent.parent / "static" / "js"
STATIC = JS.parent


def _calls(src: str, name: str):
    """src 안의 name( ... ) 호출마다, 맨 바깥 인자들을 (문자열·괄호 짝을 맞춰) 목록으로 돌려준다."""
    for m in re.finditer(re.escape(name) + r"\(", src):
        args, cur, depth, i, quote = [], [], 1, m.end(), None
        while i < len(src) and depth:
            c = src[i]
            if quote:
                if c == "\\":
                    cur.append(src[i:i + 2]); i += 2; continue
                if c == quote:
                    quote = None
            elif c in "'\"`":
                quote = c
            elif c in "([{":
                depth += 1
            elif c in ")]}":
                depth -= 1
            elif c == "," and depth == 1:
                args.append("".join(cur)); cur = []; i += 1; continue
            if depth:
                cur.append(c)
            i += 1
        args.append("".join(cur))
        yield args


def test_dom_insert_never_gets_bare_null():
    # replaceChildren/append/prepend는 null을 'null' 글자로 넣는다 (첫 화면 배달 계산기에 'null'이 보였던 일).
    # h()는 null 자식을 건너뛰므로 괜찮고, DOM 메서드에 바로 넘기는 '조건 ? 요소 : null'만 막는다.
    bad = []
    for f in JS.rglob("*.js"):
        src = f.read_text(encoding="utf-8")
        for name in (".replaceChildren", ".append", ".prepend"):
            for args in _calls(src, name):
                for a in args:
                    if re.search(r"\?[\s\S]*:\s*null\s*$", a) and not a.lstrip().startswith("..."):
                        bad.append(f"{f.name}: {name}(... {a.strip()[:70]})")
    assert not bad, bad


def test_first_screen_is_not_blank_before_scripts():
    # 스크립트가 뜨기 전에도 첫 화면 글이 보여야 한다 (모듈 수십 개 + /api/public을 기다리는 동안 빈 화면).
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    boot = html.split('<div id="app">', 1)[1].split('<main class="seo-pre"', 1)[0]
    assert 'class="lp lp-boot"' in boot and "수수료 떼면" in boot
    css = (STATIC / "landing.css").read_text(encoding="utf-8")
    assert ".lp .lp-hero-copy .rv { opacity: 1;" in css
