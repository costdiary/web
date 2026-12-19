"""첫 메뉴 화면(메뉴 하나 원가 내보기)에서 배달앱을 고르면 배달 한 건에 남는 돈을 바로 보여 주고,
저장할 때 그 앱을 켠다. 화면이 쓰는 계산(static/js/calc.js)은 node로, 저장은 API로 확인한다."""
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import pytest

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())
os.environ["API_BLOCK_UA"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app import costing, routes_account  # noqa: E402
from app.main import app  # noqa: E402

H = {"X-Requested-With": "fetch"}
MOD = (Path(__file__).resolve().parent.parent / "static" / "js" / "calc.js").as_uri()


def _run(expr: str, **data):
    node = shutil.which("node")
    if not node:
        pytest.skip("node 없음")
    code = f"const d = {json.dumps(data, ensure_ascii=False)}; import({json.dumps(MOD)}).then((m) => console.log(JSON.stringify({expr})))"
    out = subprocess.run([node, "-e", code], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


@pytest.fixture(scope="module")
def store():
    """새로 가입한 가게 하나와, 아무것도 켜기 전의 배달앱 목록.
    가입은 한 번만 하고, 끝나면 가입 횟수 기록을 원래대로 돌려 다른 테스트의 몫(한 시간 10번)을 쓰지 않는다."""
    before = {k: list(v) for k, v in routes_account._hits.items()}
    with TestClient(app) as c:
        r = c.post("/api/auth/signup", json={"email": f"d{os.urandom(3).hex()}@example.com", "password": "password1234", "store_name": "배달 식당", "code": ""}, headers=H)
        assert r.status_code == 200, r.text
        yield c, c.get("/api/channels", headers=H).json()["items"]
    routes_account._hits.clear()
    routes_account._hits.update(before)


def test_offers_only_the_two_delivery_apps_and_marks_none_as_on_for_a_new_store(store):
    _c, items = store
    got = _run("m.offerApps(d.items)", items=items)
    assert [a["key"] for a in got] == ["baemin", "coupang"]
    assert [a["short"] for a in got] == ["배민", "쿠팡이츠"]
    assert [a["on"] for a in got] == [False, False]
    assert [a["mine"] for a in got] == [False, False]  # 아직 사장님이 요율을 맞춘 적 없음


def test_delivery_line_matches_server_math_with_default_rates(store):
    _c, items = store
    baemin = next(i for i in items if i["key"] == "baemin")
    got = _run("m.deliveryLine(3000, 10000, d.item, 35, 'incl')", item=baemin)
    # 1만 원: 중개 7.8%와 결제 3%에 부가세 10% = 858 + 330, 배달비 3,400원에 부가세 = 3,740 → 뗀 돈 4,928원
    assert got["charges"] == 4928 and got["net"] == 5072 and got["profit"] == 2072
    server = costing.channel_result(3000, 10000, {"key": "baemin", "short": "배민", "label": "", "kind": "delivery", **baemin["state"]}, 35, "incl")
    assert got["profit"] == server["profit"] and got["charges"] == server["charges"]
    # 판매가나 재료비가 아직 없으면 계산하지 않는다
    assert _run("[m.deliveryLine(0, 10000, d.item, 35, 'incl'), m.deliveryLine(3000, 0, d.item, 35, 'incl')]", item=baemin) == [None, None]


def test_apps_already_on_are_not_sent_again(store):
    _c, items = store
    # 쿠팡이츠를 요율 6.8%로 맞춰 켜 둔 가게
    items = [{**i, "configured": True, "state": {**i["state"], "enabled": True, "fee_pct": 6.8, "tier": "custom"}} if i["key"] == "coupang" else i for i in items]
    apps = _run("m.offerApps(d.items)", items=items)
    assert [(a["key"], a["on"], a["mine"]) for a in apps] == [("baemin", False, False), ("coupang", True, True)]
    # 고른 앱 중 꺼져 있던 것만 켠다. 이미 켜 둔 쿠팡이츠의 요율은 건드리지 않는다.
    assert _run("m.toEnable(d.items, ['baemin', 'coupang']).map((b) => b.key)", items=items) == ["baemin"]


def test_enable_body_turns_app_on_and_the_first_menu_gets_delivery_profit(store):
    c, items = store
    baemin = next(i for i in items if i["key"] == "baemin")
    body = _run("m.enableBody(d.item)", item=baemin)
    assert body["enabled"] is True and body["fee_pct"] == 7.8 and body["delivery_fee"] == 3400
    r = c.post("/api/recipe/confirm", json={"name": "김치찌개", "price": 10000, "lines": [
        {"name": "배추김치", "qty": 200, "unit": "g", "pack_size": 10, "pack_unit": "kg", "pack_price": 36000}]}, headers=H)
    assert r.status_code == 200, r.text
    mid = r.json()["item"]["id"]
    r = c.put("/api/channels/baemin", json=body, headers=H)
    assert r.status_code == 200, r.text
    assert r.json()["item"]["state"]["enabled"] is True
    menu = c.get(f"/api/menus/{mid}", headers=H).json()["item"]
    chans = menu["delivery"]["channels"]
    assert [x["key"] for x in chans] == ["baemin"]
    # 재료비 720원: 받는 돈 5,072원에서 빼면 4,352원
    assert chans[0]["profit"] == 4352
    assert c.get("/api/dashboard", headers=H).json()["delivery"]["configured"] is True


def test_touched_screens_still_parse_as_modules():
    # 같은 이름을 두 번 선언하면 화면 전체가 안 뜬다(브라우저만 알려 준다). node 로 문법을 미리 본다.
    node = shutil.which("node")
    if not node:
        pytest.skip("node 없음")
    js = Path(__file__).resolve().parent.parent / "static" / "js"
    with tempfile.TemporaryDirectory() as tmp:
        for name in ("quickstart.js", "calc.js", "dashboard.js"):
            copy = Path(tmp) / (name[:-3] + ".mjs")
            copy.write_text((js / name).read_text(encoding="utf-8"), encoding="utf-8")
            r = subprocess.run([node, "--check", str(copy)], capture_output=True, text=True)
            assert r.returncode == 0, f"{name}: {r.stderr[:300]}"
