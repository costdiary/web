"""AI 비서용 붙여넣기 가져오기: '[식자재]', '[메뉴]'로 나뉜 글 한 덩어리를 두 표로 읽고,
재료를 안 적은 새 메뉴는 기본 레시피 1인분으로 채워 미리보기에 보여 주는지. 그리고 /ai 안내 페이지."""
import json
import os
import tempfile

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())
os.environ["API_BLOCK_UA"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app import importer, routes_account  # noqa: E402
from app.main import app  # noqa: E402

H = {"X-Requested-With": "fetch"}

PASTE = """[식자재]
식자재,규격 수량,규격 단위,구매가,거래처
양파,15,kg,18000,한우리유통
돼지고기 앞다리,1,kg,9800,
신김치,10,kg,32000,

[메뉴]
메뉴,판매가,재료,사용량,단위
제육볶음,9000,돼지고기 앞다리,200,g
,,양파,60,g
김치찌개,9000,,,
"""


def _client():
    routes_account.reset_rate_limits()
    c = TestClient(app)
    c.__enter__()
    r = c.post("/api/auth/signup", json={"email": f"p{os.urandom(4).hex()}@example.com", "password": "password1234",
                                         "store_name": "붙여넣기 식당", "code": ""}, headers=H)
    assert r.status_code == 200, r.text
    return c


def _form(c, path, **data):
    files = {"file": ("붙여넣기.txt", PASTE.encode("utf-8"), "text/plain")}
    return c.post(path, files=files, data=data, headers=H)


def test_split_sections_keeps_plain_csv_as_one_sheet():
    assert importer.split_sections("a,b\n1,2") == [("CSV", "a,b\n1,2")]
    parts = importer.split_sections("[식자재],,\nx,y\n1,2\n[메뉴]\nm,p\n김밥,3000")
    assert [p[0] for p in parts] == ["식자재", "메뉴"]


def test_paste_two_sections_then_basic_recipe_fill():
    c = _client()
    r = _form(c, "/api/import/parse")
    assert r.status_code == 200, r.text
    sheets = {s["name"]: s for s in r.json()["sheets"]}
    assert sheets["식자재"]["kind"] == "ingredients"
    assert sheets["메뉴"]["kind"] == "menus"

    m = sheets["식자재"]["mappings"]["ingredients"]
    r = _form(c, "/api/import/preview", sheet="식자재", kind="ingredients", mapping=json.dumps(m))
    assert r.status_code == 200, r.text
    recs = [x for x in r.json()["records"] if x["ok"]]
    assert {x["name"] for x in recs} == {"양파", "돼지고기 앞다리", "신김치"}
    keys = ["name", "supplier", "category", "pack_unit", "pack_size", "pack_price", "yield_pct"]
    body = {"kind": "ingredients", "ingredients": [{k: x[k] for k in keys} for x in recs]}
    assert c.post("/api/import/commit", json=body, headers=H).status_code == 200

    m = sheets["메뉴"]["mappings"]["menus"]
    r = _form(c, "/api/import/preview", sheet="메뉴", kind="menus", mapping=json.dumps(m))
    assert r.status_code == 200, r.text
    by = {x["name"]: x for x in r.json()["records"]}
    assert [ln["name"] for ln in by["제육볶음"]["lines"]] == ["돼지고기 앞다리", "양파"]
    assert not by["제육볶음"].get("filled_from")
    kim = by["김치찌개"]
    assert kim["filled_from"] and len(kim["lines"]) >= 3
    assert any("1인분으로 채웠습니다" in w for w in kim["warn"])
    assert all(ln["qty"] > 0 and ln["unit"] in ("g", "ml", "개") for ln in kim["lines"])

    # 채우기를 끄면 이름과 가격만
    r = _form(c, "/api/import/preview", sheet="메뉴", kind="menus", mapping=json.dumps(m), fill_basic="false")
    assert {x["name"]: x for x in r.json()["records"]}["김치찌개"]["lines"] == []

    menus = [{"name": x["name"], "price": x["price"], "lines": [{"name": ln["name"], "ingredient_id": ln["ingredient_id"],
                                                                 "qty": ln["qty"], "unit": ln["unit"]} for ln in x["lines"]]}
             for x in by.values()]
    r = c.post("/api/import/commit", json={"kind": "menus", "menus": menus}, headers=H)
    assert r.status_code == 200, r.text
    assert r.json()["created"] == 2


def test_ai_guide_page_public_and_listed():
    c = TestClient(app)
    r = c.get("/ai")
    assert r.status_code == 200
    t = r.text
    assert "[식자재]" in t and "[메뉴]" in t and "#/import" in t
    assert "비밀번호" in t  # 계정 정보 다루는 규칙이 적혀 있어야 함
    assert "/ai" in c.get("/llms.txt").text
    assert "https://testserver/ai" in c.get("/sitemap.xml").text or "/ai<" in c.get("/sitemap.xml").text

