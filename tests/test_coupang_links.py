"""쿠팡 파트너스 링크(1단계): 운영자가 넣은 품목만, 단가가 오른 식자재에만 뜬다. 넣은 링크가 없으면 아무 데도 안 보인다.
나가는 길(/go/coupang/<id>)은 클릭 수만 세고, 쿠팡 주소가 아니면 넣을 수도 나갈 수도 없다."""
import os
import tempfile

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())
os.environ["API_BLOCK_UA"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.routes_account import reset_rate_limits  # noqa: E402

H = {"X-Requested-With": "fetch"}
LINK = "https://link.coupang.com/a/abc123"


def _signup(c, email):
    r = c.post("/api/auth/signup", json={"email": email, "password": "password1234", "store_name": "테스트 식당", "code": ""},
               headers=H)
    assert r.status_code == 200, r.text


def _verify(email):
    from app.db import connect
    conn = connect()
    try:
        conn.execute("UPDATE users SET email_verified_at = created_at WHERE email = ?", (email,))
    finally:
        conn.close()


def _ing(name, price):
    return {"name": name, "supplier": "", "category": "", "pack_size": 10, "pack_unit": "kg", "pack_price": price, "yield_pct": 100}


def test_coupang_links():
    reset_rate_limits()
    admin_email = f"cp{os.urandom(3).hex()}@example.com"
    os.environ["ADMIN_EMAILS"] = admin_email
    with TestClient(app) as adm, TestClient(app) as c:
        _signup(adm, admin_email)
        _verify(admin_email)
        _signup(c, f"o{os.urandom(3).hex()}@example.com")

        up = c.post("/api/ingredients", json=_ing("국산 양파 10kg", 10000), headers=H).json()["item"]["id"]
        c.put(f"/api/ingredients/{up}", json=_ing("국산 양파 10kg", 12000), headers=H)  # 단가 오름
        flat = c.post("/api/ingredients", json=_ing("대파", 8000), headers=H).json()["item"]["id"]  # 그대로

        # 링크가 하나도 없으면 아무것도 안 붙는다
        items = {i["id"]: i for i in c.get("/api/ingredients").json()["items"]}
        assert items[up]["coupang"] is None and items[flat]["coupang"] is None
        assert c.get(f"/api/ingredients/{up}").json()["coupang"] is None

        # 사장님은 운영자 화면을 못 쓴다
        assert c.post("/api/admin/coupang-links", json={"keyword": "양파", "url": LINK}, headers=H).status_code in (403, 404)
        # 쿠팡이 아닌 주소, http 주소는 거절
        for bad in ("https://evil.example.com/a", "http://link.coupang.com/a/x", "javascript:alert(1)",
                    "https://link.coupang.com.evil.com/a", "https://user@link.coupang.com/a"):
            assert adm.post("/api/admin/coupang-links", json={"keyword": "양파", "url": bad}, headers=H).status_code == 400, bad

        r = adm.post("/api/admin/coupang-links", json={"keyword": "양파", "url": LINK}, headers=H)
        assert r.status_code == 200, r.text
        lid = r.json()["id"]
        adm.post("/api/admin/coupang-links", json={"keyword": "대파", "url": LINK + "d"}, headers=H)
        assert adm.post("/api/admin/coupang-links", json={"keyword": "양파", "url": LINK}, headers=H).status_code == 409

        # 단가가 오른 양파에만 붙고, 그대로인 대파에는 안 붙는다
        items = {i["id"]: i for i in c.get("/api/ingredients").json()["items"]}
        assert items[up]["coupang"] == {"id": lid, "keyword": "양파"}
        assert items[flat]["coupang"] is None
        assert c.get(f"/api/ingredients/{up}").json()["coupang"]["id"] == lid
        assert c.get(f"/api/ingredients/{flat}").json()["coupang"] is None

        # 나가는 길: 쿠팡으로 보내고 클릭 수만 센다
        r = c.get(f"/go/coupang/{lid}", follow_redirects=False)
        assert r.status_code == 302 and r.headers["location"] == LINK
        assert c.get("/go/coupang/999999", follow_redirects=False).headers["location"] == "/"
        clicks = {i["keyword"]: i["clicks"] for i in adm.get("/api/admin/coupang-links").json()["items"]}
        assert clicks["양파"] == 1 and clicks["대파"] == 0
        assert "Disallow: /go/" in c.get("/robots.txt").text

        # 지우면 다시 안 보인다
        assert adm.delete(f"/api/admin/coupang-links/{lid}", headers=H).status_code == 200
        assert c.get(f"/api/ingredients/{up}").json()["coupang"] is None
