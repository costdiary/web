"""메뉴 사이즈 추가와 비슷한 이름 규칙(static/js/menusize.js)을 node로 확인한다(2026-12-15 더하이브그룹 사례)."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

MOD = (Path(__file__).resolve().parent.parent / "static" / "js" / "menusize.js").as_uri()


def _run(expr: str):
    node = shutil.which("node")
    if not node:
        pytest.skip("node 없음")
    code = f"import({json.dumps(MOD)}).then((m) => console.log(JSON.stringify({expr})))"
    out = subprocess.run([node, "-e", code], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def test_size_label_uppercases_latin_but_keeps_units():
    assert _run("['xl', ' l ', 'large', '500ml', '곱빼기', '2인분'].map(m.sizeLabel)") == ["XL", "L", "LARGE", "500ml", "곱빼기", "2인분"]


def test_sized_name_and_scale():
    assert _run("m.sizedName('블루베리바나나', 'l')") == "블루베리바나나 L"
    assert _run("[m.suggestScale('제육볶음', '2인분'), m.suggestScale('제육 2인분', '3인분'), m.suggestScale('주스', 'L')]") == [2, 1.5, None]


def test_same_name_ignores_spaces_case_and_juice_spelling():
    got = _run("m.sameNameMenus('블루베리 바나나', [{id: 1, name: '블루베리바나나'}, {id: 2, name: '블루베리바나나 L'}, {id: 3, name: '아보카도바나나 쥬스'}])")
    assert [x["id"] for x in got] == [1]
    assert _run("m.sameNameMenus('아보카도 바나나 주스', [{id: 3, name: '아보카도바나나 쥬스'}]).length") == 1
    assert _run("m.sameNameMenus('블루베리바나나', [{id: 1, name: '블루베리바나나'}], 1).length") == 0
