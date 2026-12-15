"""2026-12-15 최근 가입 가게 조사에서 나온 것:
- 잘못 넣은 가격을 '고친다'(correction)고 하면 새 가격 이력, '올랐어요/내렸어요' 알림이 생기지 않는다.
- 처음 시작 화면(/api/recipe/confirm)에서 단가 없던 내 식자재에 산 가격을 적으면 그 값이 들어간다."""
import os
import tempfile

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())
os.environ["API_BLOCK_UA"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app import notifications  # noqa: E402
from app.main import app  # noqa: E402
from app.routes_account import reset_rate_limits  # noqa: E402

H = {"X-Requested-With": "fetch"}


def _signup(c):
    r = c.post("/api/auth/signup", json={"email": f"fx{os.urandom(3).hex()}@example.com", "password": "password1234",
                                         "store_name": "테스트 식당", "code": ""}, headers=H)
    assert r.status_code == 200, r.text


def _ing(name, size, unit, price, **kw):
    return {"name": name, "supplier": "", "category": "", "pack_size": size, "pack_unit": unit, "pack_price": price, "yield_pct": 100, **kw}


def _hist(c, iid):
    return [x["pack_price"] for x in c.get(f"/api/ingredients/{iid}").json()["history"]]


def _price_alerts(c, name):
    notifications.reset_sync_cache()
    return [i for i in c.get("/api/notifications").json()["items"] if i["kind"] in ("price_up", "price_down") and name in i["title"]]


def test_correction_rewrites_latest_history_without_alert():
    reset_rate_limits()
    with TestClient(app) as c:
        _signup(c)
        # 5개입 2,950원을 1개 값으로 넣었다가 고친다
        iid = c.post("/api/ingredients", json=_ing("냉동우동테스트", 1, "개", 2950), headers=H).json()["item"]["id"]
        r = c.put(f"/api/ingredients/{iid}", json=_ing("냉동우동테스트", 5, "개", 2950, correction=True), headers=H)
        assert r.status_code == 200, r.text
        assert r.json()["item"]["unit_price"] == 590
        assert _hist(c, iid) == [2950]  # 새 줄 없이 덮어씀
        assert _price_alerts(c, "냉동우동테스트") == []

        # 고친다고 하지 않으면 지금처럼 변동으로 남고 알림이 생긴다
        jid = c.post("/api/ingredients", json=_ing("순살테스트", 1, "kg", 2800), headers=H).json()["item"]["id"]
        c.put(f"/api/ingredients/{jid}", json=_ing("순살테스트", 1, "kg", 5600), headers=H)
        assert _hist(c, jid) == [5600, 2800]
        assert _price_alerts(c, "순살테스트")
        # 그 뒤 '잘못 넣음'으로 원래 값으로 되돌리면 잘못 넣은 줄과 알림이 사라진다
        c.put(f"/api/ingredients/{jid}", json=_ing("순살테스트", 1, "kg", 2800, correction=True), headers=H)
        assert _hist(c, jid) == [2800]
        assert _price_alerts(c, "순살테스트") == []
        # 다른 값으로 고치면 마지막 줄만 그 값으로 바뀐다
        c.put(f"/api/ingredients/{jid}", json=_ing("순살테스트", 2, "kg", 6000), headers=H)
        c.put(f"/api/ingredients/{jid}", json=_ing("순살테스트", 2, "kg", 5800, correction=True), headers=H)
        assert _hist(c, jid) == [5800, 2800]


def test_quickstart_fills_price_of_unpriced_existing_ingredient():
    reset_rate_limits()
    with TestClient(app) as c:
        _signup(c)
        body = {"name": "볶음테스트", "price": 9000, "category": "", "lines": [
            {"apply": True, "name": "양파단가없음", "qty": 100, "unit": "g", "estimated": True}]}
        assert c.post("/api/recipe/confirm", json=body, headers=H).status_code == 200
        ing = next(i for i in c.get("/api/ingredients").json()["items"] if i["name"] == "양파단가없음")
        assert ing["unit_price"] is None
        body2 = {"name": "볶음테스트2", "price": 9000, "category": "", "lines": [
            {"apply": True, "name": "양파단가없음", "qty": 100, "unit": "g", "estimated": False,
             "ingredient_id": ing["id"], "pack_size": 10, "pack_unit": "kg", "pack_price": 20000}]}
        r = c.post("/api/recipe/confirm", json=body2, headers=H)
        assert r.status_code == 200, r.text
        ing = next(i for i in c.get("/api/ingredients").json()["items"] if i["name"] == "양파단가없음")
        assert ing["unit_price"] == 2.0
