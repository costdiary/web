"""AI 비서 연결(MCP): 키 만들기·끊기, 키 없이는 못 들어옴, 읽기 전용 키는 저장 못 함, 저장 도구가 가져오기와 같은 규칙을 따름."""
import os
import tempfile

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())
os.environ["API_BLOCK_UA"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app import routes_account, security  # noqa: E402
from app.main import app  # noqa: E402

H = {"X-Requested-With": "fetch"}


def _client():
    routes_account.reset_rate_limits()
    security.reset()
    c = TestClient(app)
    c.__enter__()
    r = c.post("/api/auth/signup", json={"email": f"m{os.urandom(4).hex()}@example.com", "password": "password1234",
                                         "store_name": "연결 식당", "code": ""}, headers=H)
    assert r.status_code == 200, r.text
    return c


def _key(c, can_write=True):
    r = c.post("/api/agent-keys", json={"name": "메타 뮤즈", "can_write": can_write}, headers=H)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["key"].startswith("cdk_") and d["mcp_url"].endswith("/mcp")
    return d["key"], d["item"]["id"]


class Mcp:
    """쿠키 없이(다른 서버에서 부르듯) Bearer 키로만 부릅니다."""

    def __init__(self, key):
        self.c = TestClient(app)
        self.h = {"Authorization": f"Bearer {key}", "Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
        self.n = 0

    def raw(self, method, params=None, headers=None):
        self.n += 1
        return self.c.post("/mcp", json={"jsonrpc": "2.0", "id": self.n, "method": method, "params": params or {}},
                           headers={**self.h, **(headers or {})})

    def call(self, tool, **args):
        r = self.raw("tools/call", {"name": tool, "arguments": args})
        assert r.status_code == 200, r.text
        return r.json()["result"]


def test_handshake_and_auth():
    c = _client()
    key, _ = _key(c)
    m = Mcp(key)
    r = m.raw("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
    assert r.status_code == 200
    res = r.json()["result"]
    assert res["protocolVersion"] == "2025-06-18" and "tools" in res["capabilities"]
    assert res["serverInfo"]["name"] == "costdiary"
    # 알림에는 202, 본문 없음
    r = m.c.post("/mcp", json={"jsonrpc": "2.0", "method": "notifications/initialized"}, headers=m.h)
    assert r.status_code == 202
    names = {t["name"] for t in m.raw("tools/list").json()["result"]["tools"]}
    assert {"get_store_summary", "list_menus", "save_ingredients", "save_menus"} <= names

    # 키가 없거나 틀리면 401 + WWW-Authenticate
    bad = TestClient(app).post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert bad.status_code == 401 and "Bearer" in bad.headers["www-authenticate"]
    bad = Mcp("cdk_" + "x" * 43).raw("tools/list")
    assert bad.status_code == 401
    # 로그인 쿠키만으로는 MCP를 쓸 수 없습니다(키가 꼭 있어야 함).
    assert c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).status_code == 401
    # 다른 사이트의 브라우저에서 부르면 막습니다.
    assert m.raw("tools/list", headers={"Origin": "https://evil.example"}).status_code == 403
    assert m.c.get("/mcp").status_code == 405


def test_save_and_read_back_with_basic_recipe():
    c = _client()
    key, _ = _key(c)
    m = Mcp(key)
    res = m.call("save_ingredients", items=[
        {"name": "양파", "pack_size": 15, "pack_unit": "kg", "pack_price": 18000, "supplier": "한우리유통"},
        {"name": "돼지고기 앞다리", "pack_size": 1, "pack_unit": "kg", "pack_price": 9800},
    ], dry_run=True)
    assert res["isError"] is False
    d = res["structuredContent"]
    assert d["dry_run"] and d["items"][0]["action"] == "create" and d["items"][0]["new_unit_price"] == "kg당 1,200원"
    assert c.get("/api/ingredients").json()["items"] == []  # 미리 보기는 저장하지 않음

    d = m.call("save_ingredients", items=[
        {"name": "양파", "pack_size": 15, "pack_unit": "kg", "pack_price": 18000, "supplier": "한우리유통"},
        {"name": "돼지고기 앞다리", "pack_size": 1, "pack_unit": "kg", "pack_price": 9800},
    ])["structuredContent"]
    assert d["created"] == 2

    d = m.call("save_menus", menus=[
        {"name": "제육볶음", "price": 9000, "ingredients": [
            {"name": "돼지고기 앞다리", "qty": 200, "unit": "g"}, {"name": "양파", "qty": 60, "unit": "g"},
            {"name": "고추장", "qty": 30, "unit": "g"}]},
        {"name": "김치찌개", "price": 9000},
    ])["structuredContent"]
    assert d["created"] == 2, d
    by = {x["name"]: x for x in d["menus"]}
    # 200g × 9.8원 + 60g × 1.2원 = 1960 + 72 (고추장은 단가 없음)
    assert by["제육볶음"]["cost"] == 2032 and "고추장" in by["제육볶음"]["missing_prices"]
    kimchi = next(x for x in d["details"] if x["name"] == "김치찌개")
    assert kimchi.get("filled_from") and kimchi["ingredients"], kimchi  # 재료를 안 적어 기본 레시피로 채움

    menu = m.call("get_menu", name="제육")["structuredContent"]
    assert menu["name"] == "제육볶음" and len(menu["ingredients"]) == 3
    lst = m.call("list_menus")["structuredContent"]
    assert lst["total"] == 2
    s = m.call("get_store_summary")["structuredContent"]
    assert s["store_name"] == "연결 식당" and s["menus"] == 2 and s["ingredients"] >= 3
    ings = m.call("list_ingredients", query="양파")["structuredContent"]
    assert ings["items"][0]["unit_price"] == "kg당 1,200원"

    # 가격만 다시 보내면 값이 바뀌고(이력 남음), 기존 레시피는 그대로
    d = m.call("save_menus", menus=[{"name": "제육볶음", "price": 10000}])["structuredContent"]
    assert d["updated"] == 1 and d["menus"][0]["price"] == 10000 and d["menus"][0]["cost"] == 2032

    # 앱 화면에서도 같은 데이터가 보임
    assert {x["name"] for x in c.get("/api/menus").json()["items"]} == {"제육볶음", "김치찌개"}


def test_bad_input_is_tool_error_not_crash():
    c = _client()
    m = Mcp(_key(c)[0])
    r = m.call("save_ingredients", items=[{"name": "양파", "pack_size": 1, "pack_unit": "봉지", "pack_price": 100}])
    assert r["isError"] is True and "단위" in r["content"][0]["text"]
    r = m.call("save_menus", menus=[{"name": "라면", "ingredients": [{"name": "면", "qty": 1, "unit": "그릇"}]}])
    assert r["isError"] is True
    r = m.call("get_menu", name="없는메뉴")
    assert r["isError"] is True
    r = m.raw("tools/call", {"name": "drop_everything", "arguments": {}}).json()
    assert r["error"]["code"] == -32602


def test_read_only_key_and_revoke_and_isolation():
    c = _client()
    ro, ro_id = _key(c, can_write=False)
    m = Mcp(ro)
    names = {t["name"] for t in m.raw("tools/list").json()["result"]["tools"]}
    assert "save_menus" not in names and "list_menus" in names
    r = m.call("save_ingredients", items=[{"name": "양파", "pack_size": 1, "pack_unit": "kg", "pack_price": 1000}])
    assert r["isError"] is True and "읽기 전용" in r["content"][0]["text"]
    assert c.get("/api/ingredients").json()["items"] == []

    # 다른 사장님의 키로는 이 가게 데이터가 보이지 않음
    other = _client()
    rw, _ = _key(other)
    Mcp(rw).call("save_ingredients", items=[{"name": "비밀 재료", "pack_size": 1, "pack_unit": "kg", "pack_price": 1000}])
    assert m.call("list_ingredients")["structuredContent"]["total"] == 0

    # 목록에는 키 원문이 다시 나오지 않음
    lst = c.get("/api/agent-keys").json()
    assert lst["items"][0]["hint"] == ro[-4:] and ro not in str(lst)

    # 끊으면 바로 못 씀
    assert c.delete(f"/api/agent-keys/{ro_id}", headers=H).status_code == 200
    assert m.raw("tools/list").status_code == 401
    # 남의 키는 못 끊음
    assert c.delete(f"/api/agent-keys/{ro_id + 1}", headers=H).status_code == 404


def test_logout_all_revokes_keys_and_limit():
    c = _client()
    keys = [_key(c)[0] for _ in range(5)]
    r = c.post("/api/agent-keys", json={"name": "여섯째"}, headers=H)
    assert r.status_code == 400
    assert c.post("/api/auth/logout-all", headers=H).status_code == 200
    assert Mcp(keys[0]).raw("tools/list").status_code == 401


def test_robots_hides_mcp():
    c = TestClient(app)
    assert "Disallow: /mcp" in c.get("/robots.txt").text
