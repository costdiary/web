"""사장님 부담 쿠폰과 '할인 뺀 금액에 수수료' 계산."""
from app import costing, channels


def ch(**kw):
    base = {"key": "baemin", "short": "배민", "label": "배민", "kind": "delivery", "fee_pct": 10.0, "pay_pct": 0.0,
            "delivery_fee": 0, "coupon_cost": 0, "pack_cost": 0, "vat_extra": False}
    base.update(kw)
    return base


def test_no_coupon_same_either_way():
    a = costing.channel_result(3000, 10000, ch(fee_after_discount=True), 35, "incl")
    b = costing.channel_result(3000, 10000, ch(fee_after_discount=False), 35, "incl")
    assert a["net"] == b["net"] == 9000
    assert a["fee_after_discount"] is False


def test_coupon_fee_before_discount():
    r = costing.channel_result(3000, 10000, ch(coupon_cost=2000), 35, "incl")
    assert r["net"] == 10000 - 1000 - 2000
    assert r["profit"] == 4000


def test_coupon_fee_after_discount():
    r = costing.channel_result(3000, 10000, ch(coupon_cost=2000, fee_after_discount=True), 35, "incl")
    assert r["net"] == 10000 - 800 - 2000
    assert r["fee_after_discount"] is True
    assert any(i["label"] == "사장님 부담 할인" and i["amount"] == 2000 for i in r["fee_items"])


def test_recommended_price_hits_target_after_discount():
    c = ch(coupon_cost=2000, fee_after_discount=True, delivery_fee=3000, vat_extra=True, pay_pct=3.0)
    r = costing.channel_result(3000, 10000, c, 35, "incl")
    rec = r["recommended_price"]
    r2 = costing.channel_result(3000, rec, c, 35, "incl")
    assert r2["net_ratio"] <= 35.0
    r3 = costing.channel_result(3000, rec - 100, c, 35, "incl")
    assert r3["net_ratio"] > 35.0


def test_defaults_baemin_after_coupang_before():
    assert channels.BY_KEY["baemin"]["defaults"]["fee_after_discount"] is True
    assert channels.BY_KEY["coupang"]["defaults"]["fee_after_discount"] is False


def test_api_saves_fee_after_discount_and_migration_column():
    import os
    import tempfile
    os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())
    os.environ["API_BLOCK_UA"] = "0"
    from fastapi.testclient import TestClient
    from app.main import app
    from app.routes_account import reset_rate_limits

    H = {"X-Requested-With": "fetch"}
    reset_rate_limits()
    with TestClient(app) as c:
        r = c.post("/api/auth/signup", json={"email": "coupon@example.com", "password": "password1234",
                                              "store_name": "쿠폰 식당", "code": ""}, headers=H)
        assert r.status_code == 200, r.text
        items = {i["key"]: i for i in c.get("/api/channels", headers=H).json()["items"]}
        assert items["baemin"]["state"]["fee_after_discount"] is True
        assert items["coupang"]["state"]["fee_after_discount"] is False
        body = {"enabled": True, "tier": "t1", "label": "", "fee_pct": 7.8, "pay_pct": 3, "delivery_fee": 3400,
                "coupon_cost": 1000, "pack_cost": 0, "vat_extra": True, "fee_after_discount": True}
        r = c.put("/api/channels/coupang", json=body, headers=H)
        assert r.status_code == 200, r.text
        items = {i["key"]: i for i in c.get("/api/channels", headers=H).json()["items"]}
        assert items["coupang"]["state"]["fee_after_discount"] is True
        assert items["coupang"]["state"]["coupon_cost"] == 1000
