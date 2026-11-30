"""여러 가게가 등록한 메뉴로 늘어나는 메뉴 추천(app/menu_community.py)."""
import os
import tempfile

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())
os.environ["API_BLOCK_UA"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app import menu_community  # noqa: E402
from app.main import app  # noqa: E402
from app.routes_account import reset_rate_limits  # noqa: E402
from tests.menu_store import H, build  # noqa: E402


def _signup(c, store="동네 가게"):
    reset_rate_limits()
    c.cookies.clear()
    r = c.post("/api/auth/signup", json={"email": f"com{os.urandom(4).hex()}@example.com", "password": "password1234",
                                         "store_name": store, "code": ""}, headers=H)
    assert r.status_code == 200, r.text


def _store(c, store, menus):
    """menus: [(메뉴 이름, [(식자재 이름, 양 g)])]"""
    _signup(c, store)
    ids = {}
    for _menu, items in menus:
        for name, _q in items:
            if name in ids:
                continue
            r = c.post("/api/ingredients", json={"name": name, "pack_size": 1, "pack_unit": "kg", "pack_price": 10000, "category": ""}, headers=H)
            assert r.status_code == 200, r.text
            ids[name] = r.json()["item"]["id"]
    for menu, items in menus:
        r = c.post("/api/menus", json={"name": menu, "price": 12000, "category": "볶음",
                                       "items": [{"ingredient_id": ids[n], "qty": q, "unit": "g"} for n, q in items]}, headers=H)
        assert r.status_code == 200, r.text


def test_shared_menus_become_ideas():
    with TestClient(app) as c:
        # 세 가게가 '목살김치볶음'을 판다. 양은 가게마다 다르고, 한 가게만 쓰는 비밀 재료가 있다.
        _store(c, "가게A", [("목살김치볶음", [("국내산 돼지 목살 1kg", 180), ("배추김치", 120), ("양파", 40), ("특제 비밀소스", 30)]),
                          ("두 곳만 파는 볶음", [("돼지 목살", 100), ("양파", 50)])])
        _store(c, "가게B", [("목살 김치볶음(1인)", [("돼지 목살", 200), ("포기김치", 100), ("양파", 50)]),
                          ("두 곳만 파는 볶음", [("돼지 목살", 100), ("양파", 50)])])
        _store(c, "가게C", [("목살김치볶음", [("목살", 160), ("김치", 140), ("양파", 30), ("대파", 10)])])
        # 체험용 예시 데이터는 셈에 넣지 않는다
        for _ in range(3):
            _signup(c, "예시 가게")
            r = c.post("/api/demo/seed", headers=H)
            assert r.status_code == 200, r.text
        menu_community.clear()
        from app.db import connect
        conn = connect()
        try:
            assert not any(r["name"] == "돈까스" for r in menu_community.recipes(conn))
        finally:
            conn.close()

        # 고깃집(목살·김치·양파가 있음)에서 추천을 본다
        _signup(c, "동네 고깃집")
        build(c, with_sales=False)
        menu_community.clear()
        res = c.get("/api/menu-ideas", headers=H).json()
        by = {x["name"]: x for x in res["items"]}
        assert "목살김치볶음" in by, list(by)
        x = by["목살김치볶음"]
        assert x["src"] == "stores" and "stores" not in x
        assert x["pitch"] == "바로 만들 수 있는 추천 메뉴예요."
        assert "곳" not in x["pitch"]
        names = {ln["name"] for ln in x["lines"]}
        # 세 곳 모두 쓰는 재료만, 재료 가족 이름으로
        assert names == {"돼지고기", "배추김치", "양파"}, names
        assert not any("비밀" in n or "대파" == n for n in names)
        qty = {ln["name"]: ln["qty"] for ln in x["lines"]}
        assert qty["돼지고기"] == 180 and qty["배추김치"] == 120 and qty["양파"] == 40  # 가운데 값
        assert not any(s in str(x) for s in ("가게A", "가게B", "가게C", "비밀소스"))
        assert "두 곳만 파는 볶음" not in by


def test_secret_ingredient_hidden():
    """열 곳 중 한 곳만 넣는 조미료(비법)나 일곱 곳만 넣는 재료는 안 나오고, 가장 많이 겹치는 재료만 나온다."""
    with TestClient(app) as c:
        for i in range(10):
            items = [("돼지 앞다리살", 200), ("양파", 50), ("고추장", 30)]
            if i == 0:
                items.append(("혼다시", 3))
            if i < 7:
                items.append(("깻잎", 5))
            _store(c, f"제육집{i}", [("비법제육", items)])
        menu_community.clear()
        from app.db import connect
        conn = connect()
        try:
            r = next(r for r in menu_community.recipes(conn) if r["name"] == "비법제육")
            names = {n for n, _q, _u in r["lines"]}
            assert names == {"돼지고기", "양파", "고추장"}, names
        finally:
            conn.close()


def test_own_store_not_counted():
    with TestClient(app) as c:
        for s in ("갑", "을"):
            _store(c, s, [("우리끼리 덮밥", [("돼지 목살", 150), ("양파", 40), ("배추김치", 50)])])
        # 세 번째 가게 자신이 파는 메뉴는 '3곳'으로 세지 않는다(자기 빼면 2곳)
        _store(c, "병", [("우리끼리 덮밥", [("돼지 목살", 150), ("양파", 40), ("배추김치", 50)])])
        menu_community.clear()
        from app.db import connect
        conn = connect()
        try:
            me = conn.execute("SELECT id FROM users ORDER BY id DESC LIMIT 1").fetchone()["id"]
            assert not any(r["name"] == "우리끼리 덮밥" for r in menu_community.recipes(conn, exclude_user_id=me))
            assert any(r["name"] == "우리끼리 덮밥" for r in menu_community.recipes(conn))
        finally:
            conn.close()


def test_best_sellers_first():
    """다른 가게에서 많이 팔리는 메뉴가 추천 맨 앞에 온다."""
    from datetime import date
    with TestClient(app) as c:
        for i in range(3):
            _store(c, f"인기집{i}", [("대박 목살덮밥", [("돼지 목살", 150), ("양파", 40), ("배추김치", 50)]),
                                    ("조용한 김치목살", [("돼지 목살", 120), ("배추김치", 90), ("양파", 20)])])
            mid = next(m["id"] for m in c.get("/api/menus", headers=H).json()["items"] if m["name"] == "대박 목살덮밥")
            r = c.put("/api/sales/items", json={"day": date.today().isoformat(), "menu_id": mid, "qty": 300}, headers=H)
            assert r.status_code == 200, r.text
        _signup(c, "새 고깃집")
        build(c, with_sales=False)
        menu_community.clear()
        res = c.get("/api/menu-ideas", headers=H).json()
        names = [x["name"] for x in res["items"]]
        assert names[0] == "대박 목살덮밥", names[:6]
        assert names.index("조용한 김치목살") < names.index("콩나물불고기")
        assert all("_pop" not in x and "stores" not in x for x in res["items"])
        assert len(names) > 5  # 화면은 5개씩, 나머지는 더보기
