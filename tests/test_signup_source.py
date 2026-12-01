"""가입 경로: 처음 들어온 곳을 가입할 때 계정에 저장하고, 운영 현황에 경로별 가입 수로 보여 주는지."""
import os
import tempfile

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())
os.environ["API_BLOCK_UA"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app import visits  # noqa: E402
from app.main import app  # noqa: E402

H = {"X-Requested-With": "fetch"}


def _signup(c, email, source=None):
    body = {"email": email, "password": "password1234", "store_name": "테스트 식당", "code": ""}
    if source is not None:
        body["source"] = source
    r = c.post("/api/auth/signup", json=body, headers=H)
    assert r.status_code == 200, r.text


def _src_of(email):
    from app.db import connect
    conn = connect()
    try:
        return conn.execute("SELECT signup_source FROM users WHERE email = ?", (email,)).fetchone()[0]
    finally:
        conn.close()


def test_clean_and_label():
    assert visits.clean_source("Threads") == "threads"
    assert visits.clean_source("www.Google.com") == "google.com"
    assert visits.clean_source("") == "direct"
    assert visits.clean_source(None) == "direct"
    assert visits.clean_source("<script>x</script>") == "scriptxscript"
    assert visits.source_label("threads") == "쓰레드"
    assert visits.source_label("l.threads.com") == "쓰레드"
    assert visits.source_label("search.naver.com") == "네이버"
    assert visits.source_label("gemini.google.com") == "AI 검색"
    assert visits.source_label("google.co.kr") == "구글"
    assert visits.source_label("direct") == "직접 입력, 즐겨찾기"
    assert visits.source_label(None) == "기록 전 가입"
    assert visits.source_label("example.org") == "example.org"


def test_signup_saves_source_and_admin_sees_groups():
    admin = f"admin{os.urandom(3).hex()}@example.com"
    os.environ["ADMIN_EMAILS"] = admin
    with TestClient(app) as adm:
        _signup(adm, admin)
        from app.db import connect
        conn = connect()
        try:
            conn.execute("UPDATE users SET email_verified_at = created_at WHERE email = ?", (admin,))
        finally:
            conn.close()
        before = {r["label"]: r for r in adm.get("/api/admin/stats?days=7").json()["signup_sources"]}

        a, b, c = (f"u{os.urandom(3).hex()}@example.com" for _ in range(3))
        with TestClient(app) as u:
            _signup(u, a, "threads")
        with TestClient(app) as u:
            _signup(u, b, "search.naver.com")
        with TestClient(app) as u:
            _signup(u, c)  # 옛 화면처럼 경로를 안 보내도 가입은 되고 '직접'으로 남는다
        assert _src_of(a) == "threads" and _src_of(b) == "search.naver.com" and _src_of(c) == "direct"

        after = {r["label"]: r for r in adm.get("/api/admin/stats?days=7").json()["signup_sources"]}

    def grew(label):
        return after.get(label, {}).get("signups", 0) - before.get(label, {}).get("signups", 0)
    assert grew("쓰레드") == 1 and grew("네이버") == 1
    assert grew("직접 입력, 즐겨찾기") >= 1
    assert all("used" in r for r in after.values())


def test_oauth_start_keeps_source_cookie(monkeypatch):
    from app import oauth
    monkeypatch.setattr(oauth, "client_id", lambda p: "cid")
    with TestClient(app) as c:
        r = c.get("/api/auth/oauth/kakao?src=Threads", follow_redirects=False)
        assert r.status_code == 302
        assert c.cookies.get("oauth_src") == "threads"


def test_oauth_user_stores_source():
    from app import auth
    from app.db import connect
    conn = connect()
    try:
        uid = f"k{os.urandom(4).hex()}"
        user = auth.oauth_user(conn, "kakao", uid, None, source="instagram.com")
        assert user["signup_source"] == "instagram.com"
    finally:
        conn.close()


def test_quickstart_confirm_creates_priced_ingredients():
    """처음 시작 화면: 빈 가게가 재료 가격을 같이 보내면 식자재(첫 가격 포함)와 메뉴가 한 번에 만들어진다."""
    with TestClient(app) as c:
        _signup(c, f"q{os.urandom(3).hex()}@example.com", "threads")
        body = {"name": "김치찌개", "price": 9000, "lines": [
            {"name": "배추김치", "qty": 200, "unit": "g", "pack_size": 10, "pack_unit": "kg", "pack_price": 36000},
            {"name": "두부", "qty": 0.5, "unit": "개", "pack_size": 1, "pack_unit": "개", "pack_price": 1800},
            {"name": "대파", "qty": 20, "unit": "g"},  # 가격 모름: 단가 없음으로 들어간다
        ]}
        r = c.post("/api/recipe/confirm", json=body, headers=H)
        assert r.status_code == 200, r.text
        out = r.json()
        assert out["created_ingredients"] == 3 and out["unpriced"] == 1
        ings = {i["name"]: i for i in c.get("/api/ingredients", headers=H).json()["items"]}
        assert ings["배추김치"]["pack_price"] == 36000
        # 200g / 10kg * 36,000 = 720원, 두부 반 모 900원
        assert abs(out["item"]["cost"] - 1620) < 1

        bad = {"name": "계란말이", "price": 7000, "lines": [{"name": "달걀", "qty": 4, "unit": "개", "pack_size": 1, "pack_unit": "kg", "pack_price": 7000}]}
        r = c.post("/api/recipe/confirm", json=bad, headers=H)
        assert r.status_code == 400 and "단위" in r.json()["detail"]
