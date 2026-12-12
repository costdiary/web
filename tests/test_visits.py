"""운영 현황: 첫 화면 방문을 하루 한 사람 한 번만 세고, 로봇은 빼고, 운영자만 숫자를 볼 수 있는지."""
import os
import tempfile

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())
os.environ["API_BLOCK_UA"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

H = {"X-Requested-With": "fetch"}
CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1"


def _mark_verified(email):
    """운영자 권한은 이메일이 확인된 계정에만 준다(auth.is_admin_user). 시험에서는 바로 확인됨으로 표시."""
    from app.db import connect
    conn = connect()
    try:
        conn.execute("UPDATE users SET email_verified_at = created_at WHERE email = ?", (email,))
    finally:
        conn.close()


def _signup(c, email):
    r = c.post("/api/auth/signup", json={"email": email, "password": "password1234", "store_name": "테스트 식당", "code": ""},
               headers=H)
    assert r.status_code == 200, r.text


def test_visits_and_signups_for_admin_only():
    admin_email = f"admin{os.urandom(3).hex()}@example.com"
    os.environ["ADMIN_EMAILS"] = admin_email
    with TestClient(app) as anon:
        before = None
        with TestClient(app) as adm:
            _signup(adm, admin_email)
            _mark_verified(admin_email)
            before = adm.get("/api/admin/stats?days=7").json()

            anon.get("/", headers={"user-agent": CHROME, "referer": "https://www.instagram.com/p/abc"})
            anon.get("/", headers={"user-agent": CHROME})  # 같은 사람 다시: 조회만 +1
            anon.get("/?utm_source=threads", headers={"user-agent": PHONE})  # 다른 브라우저: 새 방문자
            anon.get("/", headers={"user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)"})  # 로봇은 안 셈
            anon.get("/", headers={"user-agent": "GPTBot/1.1"})

            _signup(anon, f"u{os.urandom(3).hex()}@example.com")
            after = adm.get("/api/admin/stats?days=7").json()

        assert after["visits"]["today"] - before["visits"]["today"] == 2
        assert after["visits"]["today_views"] - before["visits"]["today_views"] == 3
        assert after["signups"]["total"] - before["signups"]["total"] == 1
        assert after["signups"]["today"] >= 2
        srcs = {r["source"]: r["visitors"] for r in after["sources"]}
        assert srcs.get("instagram.com", 0) >= 1 and srcs.get("threads", 0) >= 1
        assert len(after["series"]) == 7 and after["series"][-1]["day"] == after["today"]

        # 운영자가 아니면 숫자를 볼 수 없다
        assert anon.get("/api/admin/stats").status_code == 404


def test_admin_panel_users_tables_and_funnel():
    admin_email = f"boss{os.urandom(3).hex()}@example.com"
    os.environ["ADMIN_EMAILS"] = admin_email
    with TestClient(app) as adm, TestClient(app) as other:
        _signup(adm, admin_email)
        _mark_verified(admin_email)
        owner = f"o{os.urandom(3).hex()}@example.com"
        _signup(other, owner)
        assert other.post("/api/demo/seed", headers=H).status_code == 200

        st = adm.get("/api/admin/stats?days=30").json()
        f = {x["key"]: x["count"] for x in st["funnel"]}
        assert f["signup"] >= 2 and f["menu"] >= 1 and f["ingredient"] >= 1

        users = adm.get(f"/api/admin/users?q={owner[:8]}").json()
        assert users["total"] == 1 and users["items"][0]["menus"] > 0
        uid = users["items"][0]["id"]
        d = adm.get(f"/api/admin/users/{uid}").json()
        assert d["email"] == owner and d["counts"]["menus"] > 0

        r = adm.post(f"/api/admin/users/{uid}/temp-password", headers=H).json()
        assert r["temp_password"]
        assert other.get("/api/me").status_code == 401  # 기존 로그인은 풀린다
        assert adm.post("/api/auth/logout", headers=H).status_code == 200
        with TestClient(app) as again:
            assert again.post("/api/auth/login", json={"email": owner, "password": r["temp_password"]}, headers=H).status_code == 200
        assert adm.post("/api/auth/login", json={"email": admin_email, "password": "password1234"}, headers=H).status_code == 200

        tables = {t["name"] for t in adm.get("/api/admin/tables").json()["items"]}
        assert {"users", "menus", "visit_daily"} <= tables
        tu = adm.get("/api/admin/tables/users", params={"q": owner}).json()
        row = dict(zip(tu["columns"], tu["rows"][0]))
        assert row["email"] == owner and row["pw_hash"] == "••••"
        assert adm.get("/api/admin/tables/nope; DROP TABLE users").status_code == 404

        # 운영자가 아니면 전부 404
        with TestClient(app) as stranger:
            _signup(stranger, f"s{os.urandom(3).hex()}@example.com")
            for path in ("/api/admin/users", f"/api/admin/users/{uid}", "/api/admin/tables", "/api/admin/tables/users"):
                assert stranger.get(path).status_code == 404, path
            assert stranger.post(f"/api/admin/users/{uid}/temp-password", headers=H).status_code == 404


def test_public_config_and_csp_for_ga4():
    os.environ["GA4_MEASUREMENT_ID"] = "G-TEST12345"
    with TestClient(app) as c:
        assert c.get("/api/public").json()["ga4_id"] == "G-TEST12345"
        csp = c.get("/", headers={"user-agent": CHROME}).headers["content-security-policy"]
        assert "https://www.googletagmanager.com" in csp and "google-analytics.com" in csp
    del os.environ["GA4_MEASUREMENT_ID"]


def test_same_person_across_days_counted_once():
    """여러 날 온 같은 사람은 '실제 방문자'에서 한 명, '다시 온 사람'으로 잡히고, IP 원문은 남지 않는다."""
    from datetime import datetime, timedelta
    from app import visits
    from app.db import connect
    admin_email = f"admin{os.urandom(3).hex()}@example.com"
    os.environ["ADMIN_EMAILS"] = admin_email
    ua = f"Mozilla/5.0 (Macintosh) Firefox/{os.urandom(2).hex()}"
    with TestClient(app) as adm, TestClient(app) as anon:
        _signup(adm, admin_email)
        _mark_verified(admin_email)
        before = adm.get("/api/admin/stats?days=30").json()["visits"]
        anon.get("/", headers={"user-agent": ua})
        # 같은 사람이 사흘 전에도 왔던 것처럼 오늘 기록을 하루 더 복사
        conn = connect()
        try:
            day3 = (datetime.now(visits.KST) - timedelta(days=3)).strftime("%Y-%m-%d")
            row = conn.execute("SELECT vhash FROM visit_ids WHERE day = ? ORDER BY rowid DESC LIMIT 1",
                               (visits.today_kst(),)).fetchone()
            conn.execute("INSERT OR IGNORE INTO visit_ids(day, vhash, member) VALUES (?, ?, 0)", (day3, row["vhash"]))
            conn.execute("UPDATE visit_key SET since = ?", (day3,))
            # 31일 넘은 기록은 다음 방문 때 지워진다
            old = (datetime.now(visits.KST) - timedelta(days=40)).strftime("%Y-%m-%d")
            conn.execute("INSERT OR IGNORE INTO visit_ids(day, vhash, member) VALUES (?, 'x', 0)", (old,))
            # IP 원문은 어디에도 없다
            assert "testclient" not in row["vhash"] and len(row["vhash"]) == 32
        finally:
            conn.close()
        anon.get("/", headers={"user-agent": ua})  # 같은 날 다시: 그대로
        after = adm.get("/api/admin/stats?days=30").json()
    v = after["visits"]
    assert v["people_30"]["people"] - before["people_30"]["people"] == 1
    assert v["people_30"]["returning"] >= 1
    today = [d for d in after["series"] if d["day"] == after["today"]][0]
    assert today["returning"] >= 1
    conn = connect()
    try:
        assert conn.execute("SELECT COUNT(*) FROM visit_ids WHERE day = ?", (old,)).fetchone()[0] == 0
    finally:
        conn.close()


def test_stats_leave_out_admin_and_test_accounts_and_count_return_by_activity():
    """운영 현황 가입 숫자는 실제 손님만. 운영자, 우리 도메인 시험 계정은 빼고, 계정 목록엔 표시만 한다.
    로그인해 둔 채 다음 날 쓴 사람도 '다시 옴'으로 센다."""
    from app.db import connect
    admin_email = f"boss{os.urandom(3).hex()}@example.com"
    os.environ["ADMIN_EMAILS"] = admin_email
    with TestClient(app) as adm, TestClient(app) as qa, TestClient(app) as guest:
        _signup(adm, admin_email)
        _mark_verified(admin_email)
        before = adm.get("/api/admin/stats?days=30").json()["signups"]
        _signup(qa, f"qa{os.urandom(3).hex()}@mycostdiary.com")
        guest_email = f"g{os.urandom(3).hex()}@example.com"
        _signup(guest, guest_email)
        after = adm.get("/api/admin/stats?days=30").json()
        assert after["signups"]["total"] == before["total"] + 1  # 시험 계정은 안 늘어남
        assert after["signups"]["internal"] >= 2
        items = adm.get("/api/admin/users?limit=200").json()["items"]
        flag = {u["email"]: u["internal"] for u in items}
        assert flag[admin_email] is True and flag[guest_email] is False
        assert all("email_verified_at" not in u for u in items)

        # 손님이 이틀 뒤 화면을 쓴 기록만 있어도(새 로그인 없이) 다시 온 사람
        returned0 = {x["key"]: x["count"] for x in after["funnel"]}["returned"]
        with connect() as db:
            uid = db.execute("SELECT id FROM users WHERE email = ?", (guest_email,)).fetchone()[0]
            db.execute("INSERT INTO user_activity(user_id, at, kind, route, label) VALUES (?, strftime('%Y-%m-%dT%H:%M:%SZ','now','+2 days'), 'page', '#/', '')", (uid,))
            db.commit()
        f = {x["key"]: x["count"] for x in adm.get("/api/admin/stats?days=30").json()["funnel"]}
        assert f["returned"] == returned0 + 1
