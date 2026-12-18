"""가입 전 이탈 추적(journey.py)과 로그인 후 클릭 기록(activity.py)."""
import os
import tempfile

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())
os.environ["API_BLOCK_UA"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

H = {"X-Requested-With": "fetch"}
CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1"


def _admin(c):
    email = f"admin{os.urandom(3).hex()}@example.com"
    os.environ["ADMIN_EMAILS"] = email
    r = c.post("/api/auth/signup", json={"email": email, "password": "password1234", "store_name": "운영", "code": ""}, headers=H)
    assert r.status_code == 200, r.text
    from app.db import connect
    conn = connect()
    try:
        conn.execute("UPDATE users SET email_verified_at = created_at WHERE email = ?", (email,))
    finally:
        conn.close()
    return email


def _send(c, sid, events, ua=CHROME, **extra):
    r = c.post("/api/journey", json={"sid": sid, "entry": extra.get("entry", "/"), "src": extra.get("src", ""), "events": events},
               headers={**H, "user-agent": ua})
    assert r.status_code == 204


def test_funnel_and_exit_points():
    with TestClient(app) as adm, TestClient(app) as anon:
        _admin(adm)
        before = adm.get("/api/admin/journey?days=1&only=all").json()
        s1, s2, s3, s4, s5 = (os.urandom(12).hex() for _ in range(5))
        # 1: 맨 위만 보고 나감
        _send(anon, s1, [{"s": "view"}, {"s": "sec:hero"}, {"s": "scroll", "d": 8}], src="threads")
        # 2: 가격까지 보고 나감
        _send(anon, s2, [{"s": "view"}, {"s": "sec:hero"}, {"s": "sec:pain"}, {"s": "sec:price"}, {"s": "demo", "d": "판매가"}], ua=PHONE)
        # 3: 가입 창 열고 인증번호 받고 멈춤
        _send(anon, s3, [{"s": "view"}, {"s": "signup_open", "d": "맨 위 시작하기"}, {"s": "form_start"}, {"s": "code_sent"}])
        # 4: 오류 보고 창 닫음
        _send(anon, s4, [{"s": "view"}, {"s": "signup_open"}, {"s": "form_start"}, {"s": "submit"},
                         {"s": "error", "d": "이미 가입된 이메일입니다."}, {"s": "signup_close"}])
        # 5: 가입 완료(가입 직후 로그인 쿠키가 생긴 상태로 done 을 보낸다)
        _send(anon, s5, [{"s": "view"}, {"s": "signup_open"}, {"s": "form_start"}, {"s": "submit"}])
        r = anon.post("/api/auth/signup", json={"email": f"u{os.urandom(3).hex()}@example.com", "password": "password1234",
                                                "store_name": "", "code": ""}, headers=H)
        assert r.status_code == 200
        _send(anon, s5, [{"s": "done", "d": "email"}, {"s": "sec:faq"}])  # 로그인 뒤엔 done 만 받는다
        # 로그인한 상태로 새 세션은 만들지 않는다
        _send(anon, os.urandom(12).hex(), [{"s": "view"}])
        # 이상한 값은 버린다
        _send(anon, "nothex!", [{"s": "view"}])
        _send(anon, os.urandom(12).hex(), [{"s": "view"}], ua="Mozilla/5.0 (compatible; Googlebot/2.1)")

        after = adm.get("/api/admin/journey?days=1&only=all").json()
        assert after["total"] - before["total"] == 5
        f = {x["stage"]: x["count"] - next(y["count"] for y in before["funnel"] if y["stage"] == x["stage"]) for x in after["funnel"]}
        # 각 단계는 '거기까지 간 세션 수'(더 간 세션도 포함)
        assert [f[n] for n in range(1, 8)] == [5, 4, 3, 3, 3, 2, 1]
        mine = {s["id"]: s for s in after["sessions"] if s["id"] in {x[:6] for x in (s1, s2, s3, s4, s5)}}
        assert mine[s1[:6]]["exit"].startswith("맨 위만")
        assert mine[s1[:6]]["source"] == "쓰레드" and mine[s1[:6]]["scroll"] == 8
        assert "가격" in mine[s2[:6]]["exit"] and mine[s2[:6]]["device"] == "mobile"
        assert mine[s3[:6]]["exit"] == "인증번호 받고 안 넣음"
        assert mine[s4[:6]]["exit"].startswith("가입 오류 뒤 창 닫음") and "이미 가입된" in mine[s4[:6]]["exit"]
        assert mine[s5[:6]]["signed_up"] and "sec:faq" not in [x["step"] for x in mine[s5[:6]]["steps"]]

        dropped = adm.get("/api/admin/journey?days=1").json()
        assert all(not s["signed_up"] for s in dropped["sessions"])
        assert any(e["label"] == "인증번호 받고 안 넣음" for e in dropped["exits"])

        # 운영자만
        with TestClient(app) as other:
            assert other.get("/api/admin/journey").status_code in (401, 404)


def test_logged_in_activity():
    with TestClient(app) as adm, TestClient(app) as user:
        _admin(adm)
        email = f"a{os.urandom(3).hex()}@example.com"
        r = user.post("/api/auth/signup", json={"email": email, "password": "password1234", "store_name": "가게", "code": ""}, headers=H)
        assert r.status_code == 200
        from app.db import connect
        conn = connect()
        try:
            uid = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()[0]
        finally:
            conn.close()
        r = user.post("/api/activity", json={"events": [
            {"k": "page", "r": "#/menus/12"},
            {"k": "click", "r": "#/menus/12", "l": "  저장  하기 "},
            {"k": "click", "r": "#/admin/stats", "l": "운영"},  # 운영자 화면은 안 남김
            {"k": "click", "r": "#/", "l": ""},  # 글자 없는 클릭은 버림
            {"k": "weird", "r": "#/", "l": "x"},
        ]}, headers=H)
        assert r.status_code == 204
        a = adm.get(f"/api/admin/users/{uid}/activity").json()
        assert a["total"] == 2
        assert a["items"][0]["label"] == "저장 하기" and a["items"][0]["route"] == "#/menus/:id"
        assert a["items"][1]["screen"] == "메뉴 수정"
        s = adm.get("/api/admin/activity?days=1").json()
        assert any(c["label"] == "저장 하기" for c in s["clicks"])
        assert any(p["user_id"] == uid for p in s["people"])
        # 로그인 안 하면 저장 안 됨
        with TestClient(app) as anon:
            assert anon.post("/api/activity", json={"events": [{"k": "page", "r": "#/"}]}, headers=H).status_code == 204
        assert adm.get(f"/api/admin/users/{uid}/activity").json()["total"] == 2


def test_bounce_per_source():
    """들어온 경로별로 '첫 화면만 보고 나간' 세션 수를 따로 준다(직접 유입과 쓰레드 유입을 나눠 보려고)."""
    with TestClient(app) as adm, TestClient(app) as anon:
        _admin(adm)
        src = f"t{os.urandom(4).hex()}.example"  # 다른 테스트와 섞이지 않는 경로 이름
        a, b, c = (os.urandom(12).hex() for _ in range(3))
        _send(anon, a, [{"s": "view"}, {"s": "sec:hero"}], src=src)                       # 첫 화면만
        _send(anon, b, [{"s": "view"}], src=src)                                          # 첫 화면만(구역 기록도 없음)
        _send(anon, c, [{"s": "view"}, {"s": "sec:hero"}, {"s": "sec:features"}], src=src)  # 둘러봄
        out = adm.get("/api/admin/journey?days=1&only=all").json()
        row = next(r for r in out["by_source"] if r["label"] == src)
        assert row["sessions"] == 3 and row["bounced"] == 2
        assert all("bounced" in r for r in out["by_device"] + out["by_entry"])
