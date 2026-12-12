"""AI 비서용 공식 연결: 연결 키 관리(설정 화면)와 MCP 서버(/mcp).

메타 뮤즈, Claude, ChatGPT 같은 AI 비서는 '커스텀 커넥터'로 MCP 서버 주소와 키(Authorization: Bearer)를 받아
연결합니다. 이렇게 연결하면 AI가 사장님 비밀번호로 로그인해 화면을 누를 필요가 없습니다.

MCP는 Streamable HTTP 방식 중 가장 단순한 형태만 씁니다: POST /mcp 에 JSON-RPC 한 건을 보내면 JSON 한 건으로
답합니다(세션, 서버 푸시 없음). 도구는 가져오기(routes_import)와 원가 계산(costing)을 그대로 다시 씁니다.
"""
from __future__ import annotations

import json
import logging
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, ValidationError

from . import __version__, agent_keys, auth, costing, importer, security, services, units
from .db import connect, get_db
from .deps import current_user
from .schemas import ImportCommitIn, ImportIngredientIn, ImportLineIn, ImportMenuIn

log = logging.getLogger("wongaenote")

# ------------------------------------------------------------------ 연결 키 관리(로그인한 사장님, 설정 화면)
router = APIRouter()


class AgentKeyIn(BaseModel):
    name: str = Field("AI 비서", min_length=1, max_length=30)
    can_write: bool = True


@router.get("/api/agent-keys")
def list_keys(user: dict = Depends(current_user), db=Depends(get_db)):
    return {"items": agent_keys.active(db, user["id"]), "max": agent_keys.MAX_ACTIVE, "mcp_url": security.site_url() + "/mcp"}


@router.post("/api/agent-keys")
def create_key(body: AgentKeyIn, request: Request, user: dict = Depends(current_user), db=Depends(get_db)):
    wait = security.hit(f"agentkey:{user['id']}", 10, 3600)
    if wait:
        raise HTTPException(429, "연결 키를 너무 자주 만들었습니다. 잠시 뒤에 다시 시도해 주세요.")
    try:
        key, item = agent_keys.create(db, user["id"], body.name.strip() or "AI 비서", body.can_write)
    except agent_keys.TooMany:
        raise HTTPException(400, f"연결 키는 {agent_keys.MAX_ACTIVE}개까지 만들 수 있습니다. 안 쓰는 키를 먼저 끊어 주세요.")
    security.audit("agent_key_created", user_id=user["id"], ip=security.client_ip(request),
                   detail=f"id={item['id']} write={int(body.can_write)}")
    return {"key": key, "item": item, "mcp_url": security.site_url() + "/mcp"}


@router.delete("/api/agent-keys/{kid}")
def delete_key(kid: int, request: Request, user: dict = Depends(current_user), db=Depends(get_db)):
    if not agent_keys.revoke(db, user["id"], kid):
        raise HTTPException(404, "찾을 수 없습니다.")
    security.audit("agent_key_revoked", user_id=user["id"], ip=security.client_ip(request), detail=f"id={kid}")
    return {"ok": True}


# ------------------------------------------------------------------ MCP 서버
PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
MAX_BODY = 512 * 1024
PER_MIN = 60          # 키 하나가 1분에 부를 수 있는 횟수
PER_DAY = 3000        # 키 하나가 하루에 부를 수 있는 횟수
WRITES_PER_DAY = 300  # 키 하나가 하루에 저장할 수 있는 횟수
MAX_ITEMS = 300       # 한 번에 저장할 수 있는 식자재·메뉴 수

INSTRUCTIONS = (
    "원가다이어리(mycostdiary.com)는 한국 식당 사장님의 메뉴 원가율, 배달 후 남는 돈을 계산하는 서비스입니다. "
    "이 연결은 사장님이 직접 만든 키로 사장님 한 사람의 가게 데이터만 다룹니다. "
    "순서: get_store_summary로 가게 상태를 보고, 저장 전에 list_ingredients로 이미 있는 식자재 이름을 확인하세요. "
    "식자재 가격은 산 단위 그대로(예: 양파 15kg 18000원) save_ingredients로, 메뉴는 save_menus로 넣습니다. "
    "메뉴에 재료를 안 적으면 기본 레시피 1인분으로 채웁니다. 처음 넣을 때는 dry_run=true로 먼저 확인하고 "
    "사장님께 결과를 보여 드린 뒤 저장하세요. 숫자는 사장님이 말한 것만 쓰고 지어내지 마세요."
)

_STR = {"type": "string"}
_NUM = {"type": "number"}
TOOLS = [
    {
        "name": "get_store_summary",
        "title": "가게 원가 한눈에 보기",
        "description": "가게 이름, 목표 원가율, 식자재 수(단가 없는 것 포함), 메뉴 수, 평균 원가율, 목표를 넘는 메뉴와 원가율이 높은 메뉴 5개를 돌려줍니다.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
    },
    {
        "name": "list_ingredients",
        "title": "식자재 목록",
        "description": "사장님이 등록한 식자재와 단가(1kg당, 1L당, 1개당)를 돌려줍니다. 메뉴를 저장하기 전에 이 이름을 그대로 쓰면 단가가 자동으로 연결됩니다.",
        "inputSchema": {"type": "object", "properties": {
            "query": {"type": "string", "description": "이름 일부로 찾기(비우면 전체)"},
            "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 100},
        }, "additionalProperties": False},
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
    },
    {
        "name": "list_menus",
        "title": "메뉴 원가율 목록",
        "description": "메뉴마다 판매가, 원가, 원가율(%), 남는 돈, 상태(good/warn/bad), 단가가 빠진 재료를 돌려줍니다.",
        "inputSchema": {"type": "object", "properties": {
            "query": {"type": "string", "description": "이름 일부로 찾기(비우면 전체)"},
            "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 100},
        }, "additionalProperties": False},
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
    },
    {
        "name": "get_menu",
        "title": "메뉴 하나 자세히",
        "description": "메뉴 이름으로 재료별 사용량, 재료비, 원가 비중, 목표 원가율에 맞춘 추천 판매가, 켜 둔 배달앱별 한 건에 남는 돈을 돌려줍니다.",
        "inputSchema": {"type": "object", "properties": {"name": {"type": "string", "description": "메뉴 이름(정확히 또는 일부)"}},
                        "required": ["name"], "additionalProperties": False},
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
    },
    {
        "name": "save_ingredients",
        "title": "식자재와 구매 가격 저장",
        "description": (
            "식자재를 새로 넣거나 구매 가격을 바꿉니다. 가격은 산 단위 그대로 적습니다: 양파 15kg 한 망 18000원이면 "
            "pack_size=15, pack_unit='kg', pack_price=18000. 단위는 g, kg, ml, L, 개. 가격을 모르면 pack_price를 빼면 '단가 없음'으로 등록됩니다. "
            "같은 이름이 이미 있으면 가격을 새로 고치고(가격 이력이 남음), on_conflict='skip'이면 건드리지 않습니다. dry_run=true면 저장하지 않고 결과만 미리 봅니다."
        ),
        "inputSchema": {"type": "object", "properties": {
            "items": {"type": "array", "minItems": 1, "maxItems": MAX_ITEMS, "items": {"type": "object", "properties": {
                "name": {"type": "string", "maxLength": 60},
                "pack_size": {"type": "number", "exclusiveMinimum": 0, "description": "산 양(숫자)"},
                "pack_unit": {"type": "string", "description": "g, kg, ml, L, 개"},
                "pack_price": {"type": "number", "exclusiveMinimum": 0, "description": "그 양을 산 가격(원)"},
                "supplier": {"type": "string", "maxLength": 60, "description": "거래처"},
                "category": {"type": "string", "maxLength": 30},
                "yield_pct": {"type": "number", "exclusiveMinimum": 0, "maximum": 100, "description": "손질 후 쓰는 비율(%)"},
            }, "required": ["name", "pack_unit"], "additionalProperties": False}},
            "on_conflict": {"type": "string", "enum": ["update", "skip"], "default": "update"},
            "dry_run": {"type": "boolean", "default": False},
        }, "required": ["items"], "additionalProperties": False},
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
    },
    {
        "name": "save_menus",
        "title": "메뉴와 레시피 저장",
        "description": (
            "메뉴를 새로 넣거나 판매가, 레시피를 바꿉니다. ingredients에는 1인분 재료와 사용량(g, kg, ml, L, 개)을 적습니다. "
            "재료 이름이 식자재와 같으면 단가가 연결되고, 없는 재료는 '단가 없음' 식자재로 새로 만듭니다. "
            "새 메뉴에 재료를 안 적으면(fill_basic_recipe=true) 기본 레시피 1인분으로 채웁니다. "
            "이미 있는 메뉴에 재료를 안 적으면 기존 레시피는 그대로 두고 가격만 바꿉니다. dry_run=true면 저장하지 않고 결과만 미리 봅니다."
        ),
        "inputSchema": {"type": "object", "properties": {
            "menus": {"type": "array", "minItems": 1, "maxItems": MAX_ITEMS, "items": {"type": "object", "properties": {
                "name": {"type": "string", "maxLength": 60},
                "price": {"type": "number", "minimum": 0, "description": "매장 판매가(원)"},
                "delivery_price": {"type": "number", "minimum": 0, "description": "배달앱 판매가(매장과 다를 때만)"},
                "category": {"type": "string", "maxLength": 30},
                "other_cost": {"type": "number", "minimum": 0, "description": "포장재 등 재료 말고 드는 돈(원)"},
                "ingredients": {"type": "array", "maxItems": importer.MAX_MENU_LINES, "items": {"type": "object", "properties": {
                    "name": {"type": "string", "maxLength": 60},
                    "qty": {"type": "number", "exclusiveMinimum": 0},
                    "unit": {"type": "string", "description": "g, kg, ml, L, 개"},
                }, "required": ["name", "qty", "unit"], "additionalProperties": False}},
            }, "required": ["name"], "additionalProperties": False}},
            "on_conflict": {"type": "string", "enum": ["update", "skip"], "default": "update"},
            "fill_basic_recipe": {"type": "boolean", "default": True},
            "dry_run": {"type": "boolean", "default": False},
        }, "required": ["menus"], "additionalProperties": False},
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
    },
]
WRITE_TOOLS = {"save_ingredients", "save_menus"}


class ToolError(Exception):
    """도구 실행 중 사장님(또는 AI)이 고칠 수 있는 문제. isError 결과로 돌려줍니다."""


def _won(x) -> str:
    return f"{round(x):,}원" if x is not None else "없음"


def _unit_price_text(kind: str, up) -> str | None:
    if up is None:
        return None
    v, u = units.display_price(kind, up)
    return f"{u}당 {v:,.0f}원"


def _like(q: str | None) -> str:
    return services.norm_name(q or "") if q else ""


# ---------------------------------------------------------------- 읽기 도구
def t_summary(db, user: dict, args: dict) -> dict:
    uid = user["id"]
    n_ing = db.execute("SELECT COUNT(*) c FROM ingredients WHERE user_id = ?", (uid,)).fetchone()["c"]
    n_unpriced = db.execute("SELECT COUNT(*) c FROM ingredients WHERE user_id = ? AND unit_price IS NULL", (uid,)).fetchone()["c"]
    menus = [mv for mv, _ in costing.load_menus(db, user)]
    rated = [m for m in menus if m["cost_ratio"] is not None]
    target = user["target_cost_ratio"]
    top = sorted(rated, key=lambda m: -m["cost_ratio"])[:5]
    return {
        "store_name": user.get("store_name") or "",
        "target_cost_ratio": target,
        "vat_mode": "판매가에 부가세 포함" if user["vat_mode"] == "incl" else "판매가에 부가세 별도",
        "ingredients": n_ing, "ingredients_without_price": n_unpriced,
        "menus": len(menus),
        "avg_cost_ratio": round(sum(m["cost_ratio"] for m in rated) / len(rated), 1) if rated else None,
        "menus_over_target": sum(1 for m in rated if m["cost_ratio"] > target),
        "highest_cost_ratio": [{"name": m["name"], "cost_ratio": m["cost_ratio"], "price": m["price"], "cost": m["cost"],
                                "missing_prices": m["missing"]} for m in top],
        "app_url": security.site_url() + "/#/menus",
    }


def t_ingredients(db, user: dict, args: dict) -> dict:
    q = _like(args.get("query"))
    limit = int(args.get("limit") or 100)
    used = services.used_counts(db, user["id"])
    rows = db.execute("SELECT * FROM ingredients WHERE user_id = ? ORDER BY name", (user["id"],)).fetchall()
    out = []
    for r in rows:
        if q and q not in services.norm_name(r["name"]):
            continue
        out.append({
            "name": r["name"], "unit_price": _unit_price_text(r["unit_kind"], r["unit_price"]) or "단가 없음",
            "unit_kind": {"g": "무게(g, kg)", "ml": "부피(ml, L)", "ea": "개수(개)"}[r["unit_kind"]],
            "last_purchase": (f"{r['pack_size']:g}{r['pack_unit']} {_won(r['pack_price'])}" if r["pack_price"] else None),
            "supplier": r["supplier"] or None, "category": r["category"] or None, "used_in_menus": used.get(r["id"], 0),
        })
    return {"total": len(out), "items": out[:limit], "truncated": len(out) > limit}


def _menu_brief(m: dict) -> dict:
    return {
        "name": m["name"], "price": m["price"], "delivery_price": m["delivery_price"], "cost": m["cost"],
        "cost_ratio": m["cost_ratio"], "margin": m["margin"], "status": m["status"],
        "recommended_price": m["recommended_price"], "missing_prices": m["missing"], "category": m["category"] or None,
    }


def t_menus(db, user: dict, args: dict) -> dict:
    q = _like(args.get("query"))
    limit = int(args.get("limit") or 100)
    menus = [mv for mv, _ in costing.load_menus(db, user)]
    if q:
        menus = [m for m in menus if q in services.norm_name(m["name"])]
    return {"total": len(menus), "target_cost_ratio": user["target_cost_ratio"],
            "items": [_menu_brief(m) for m in menus[:limit]], "truncated": len(menus) > limit}


def t_menu(db, user: dict, args: dict) -> dict:
    name = str(args.get("name") or "").strip()
    if not name:
        raise ToolError("메뉴 이름(name)을 적어 주세요.")
    rows = db.execute("SELECT id, name FROM menus WHERE user_id = ? ORDER BY name", (user["id"],)).fetchall()
    exact = [r for r in rows if r["name"] == name]
    key = services.norm_name(name)
    part = exact or [r for r in rows if key and key in services.norm_name(r["name"])]
    if not part:
        raise ToolError(f"'{name}' 메뉴가 없습니다. list_menus로 이름을 확인해 주세요.")
    if len(part) > 1 and not exact:
        return {"found": len(part), "candidates": [r["name"] for r in part[:20]], "note": "여러 메뉴가 맞습니다. 정확한 이름으로 다시 불러 주세요."}
    m = costing.load_menus(db, user, part[0]["id"])[0][0]
    out = _menu_brief(m)
    out["other_cost"] = m["other_cost"]
    out["ingredients"] = [{"name": ln["name"], "qty": ln["qty"], "unit": ln["unit"], "cost": ln["cost"],
                           "share_pct": ln["share_pct"], "unit_price": _unit_price_text(ln["kind"], ln["unit_cost"]) or "단가 없음"}
                          for ln in m["lines"]]
    if m.get("delivery"):
        out["delivery"] = [{"channel": c["label"], "sale_price": c["sale_price"], "fees": c["charges"], "profit": c["profit"],
                            "status": c["status"]}
                           for c in m["delivery"]["channels"]]
    return out


# ---------------------------------------------------------------- 쓰기 도구
def _validate(model, data: dict, label: str):
    try:
        return model(**data)
    except ValidationError as e:
        err = e.errors()[0]
        where = ".".join(str(x) for x in err.get("loc", []))
        raise ToolError(f"{label}: '{where}' 값을 확인해 주세요({err.get('msg', '')}).")


def t_save_ingredients(db, user: dict, args: dict) -> dict:
    from .routes_import import _commit_ingredients, _existing_ingredients

    items = args.get("items") or []
    if not isinstance(items, list) or not items:
        raise ToolError("items에 식자재를 하나 이상 넣어 주세요.")
    if len(items) > MAX_ITEMS:
        raise ToolError(f"한 번에 {MAX_ITEMS}개까지 저장할 수 있습니다. 나눠서 보내 주세요.")
    recs = []
    for i, it in enumerate(items):
        if not isinstance(it, dict):
            raise ToolError(f"items[{i}]가 올바르지 않습니다.")
        rec = _validate(ImportIngredientIn, it, f"{i + 1}번째 식자재")
        if units.canon_unit(rec.pack_unit) is None:
            raise ToolError(f"'{rec.name}'의 단위 '{rec.pack_unit}'를 알 수 없습니다. g, kg, ml, L, 개 중 하나로 적어 주세요.")
        if rec.pack_price is not None and rec.pack_size is None:
            raise ToolError(f"'{rec.name}'은(는) 가격이 있어 산 양(pack_size)도 필요합니다.")
        recs.append(rec)
    on_conflict = args.get("on_conflict") or "update"
    if on_conflict not in ("update", "skip"):
        raise ToolError("on_conflict는 update 또는 skip입니다.")
    if args.get("dry_run"):
        existing = _existing_ingredients(db, user["id"])
        out = []
        for rec in recs:
            unit = units.canon_unit(rec.pack_unit)
            new = None
            if rec.pack_price is not None:
                kind, base = units.to_base(rec.pack_size, unit)
                new = _unit_price_text(kind, rec.pack_price / base)
            ex = existing.get(rec.name)
            action = "create" if ex is None else ("skip" if on_conflict == "skip" else "update")
            row = {"name": rec.name, "action": action, "new_unit_price": new or "단가 없음"}
            if ex is not None:
                row["current_unit_price"] = f"{ex['display_unit']}당 {ex['display_price']:,.0f}원" if ex["display_price"] is not None else "단가 없음"
                if ex["recent_at"]:
                    row["note"] = f"{ex['recent_at'][:10]}에 명세서나 직접 입력으로 바꾼 단가가 있습니다. 덮어써도 되는지 사장님께 확인하세요."
            out.append(row)
        return {"dry_run": True, "items": out, "note": "아직 저장하지 않았습니다. 같은 내용으로 dry_run=false를 보내면 저장합니다."}
    body = ImportCommitIn(kind="ingredients", on_conflict=on_conflict, ingredients=recs)
    res = _commit_ingredients(db, user["id"], body)
    res["app_url"] = security.site_url() + "/#/ingredients"
    return res


def _menu_rows(menus: list[dict]) -> list[list]:
    """도구 입력을 가져오기 표 모양(메뉴, 판매가, 배달가, 분류, 기타 비용, 재료, 사용량, 단위)으로 바꿔 같은 검사를 거치게 합니다."""
    rows = []
    for m in menus:
        head = [m.get("name"), m.get("price"), m.get("delivery_price"), m.get("category"), m.get("other_cost")]
        ings = m.get("ingredients") or []
        if not ings:
            rows.append(head + [None, None, None])
        for j, ln in enumerate(ings):
            rows.append((head if j == 0 else [None] * 5) + [ln.get("name"), ln.get("qty"), ln.get("unit")])
    return rows


MENU_MAP = {"menu_name": 0, "price": 1, "delivery_price": 2, "category": 3, "other_cost": 4, "ing_name": 5, "qty": 6, "unit": 7}


def t_save_menus(db, user: dict, args: dict) -> dict:
    from .routes_import import _commit_menus, _fill_from_basic

    menus = args.get("menus") or []
    if not isinstance(menus, list) or not menus:
        raise ToolError("menus에 메뉴를 하나 이상 넣어 주세요.")
    if len(menus) > MAX_ITEMS:
        raise ToolError(f"한 번에 {MAX_ITEMS}개까지 저장할 수 있습니다. 나눠서 보내 주세요.")
    for i, m in enumerate(menus):
        if not isinstance(m, dict) or not str(m.get("name") or "").strip():
            raise ToolError(f"{i + 1}번째 메뉴에 이름(name)이 없습니다.")
        for k in ("price", "delivery_price", "other_cost"):
            v = m.get(k)
            if v is not None and (isinstance(v, bool) or not isinstance(v, (int, float)) or v < 0 or v > 100_000_000):
                raise ToolError(f"'{m['name']}'의 {k} 값을 확인해 주세요.")
        ings = m.get("ingredients") or []
        if not isinstance(ings, list) or len(ings) > importer.MAX_MENU_LINES:
            raise ToolError(f"'{m['name']}'의 재료는 {importer.MAX_MENU_LINES}줄까지입니다.")
        for ln in ings:
            if not isinstance(ln, dict) or not str(ln.get("name") or "").strip():
                raise ToolError(f"'{m['name']}'의 재료 줄에 이름(name)이 없습니다.")
            if units.canon_unit(ln.get("unit")) is None:
                raise ToolError(f"'{m['name']}'의 재료 '{ln.get('name')}' 단위를 g, kg, ml, L, 개 중 하나로 적어 주세요.")
    on_conflict = args.get("on_conflict") or "update"
    if on_conflict not in ("update", "skip"):
        raise ToolError("on_conflict는 update 또는 skip입니다.")
    uid = user["id"]
    ings = db.execute("SELECT id, name, unit_kind FROM ingredients WHERE user_id = ?", (uid,)).fetchall()
    existing = {r["name"]: r["id"] for r in db.execute("SELECT MIN(id) AS id, name FROM menus WHERE user_id = ? GROUP BY name", (uid,))}
    aliases = services.load_aliases(db, uid)
    recs = importer.menu_records(_menu_rows(menus), MENU_MAP, 1, ings, aliases, existing)
    if args.get("fill_basic_recipe", True):
        _fill_from_basic(db, uid, recs, ings, aliases)

    report, commit, failed = [], [], []
    for g in recs:
        if not g["ok"]:
            failed.append({"name": g["name"], "reason": g["error"]})
            continue
        action = "skip" if (g["action"] == "update" and on_conflict == "skip") else g["action"]
        row = {"name": g["name"], "action": action, "price": g["price"], "warnings": g["warn"]}
        if g.get("filled_from"):
            row["filled_from"] = g["filled_from"]
        lines = []
        for ln in g["lines"]:
            d = {"name": ln["name"], "qty": ln["qty"], "unit": ln["unit"],
                 "linked_to": ln["match"]["name"] if ln["match"] else None, "new_ingredient": not ln["ingredient_id"]}
            if ln["suggest"] and not ln["ingredient_id"]:
                d["similar_existing"] = ln["suggest"]["name"]
                d["hint"] = f"같은 재료라면 이름을 '{ln['suggest']['name']}'로 바꿔 다시 보내면 그 단가가 연결됩니다."
            lines.append(d)
        row["ingredients"] = lines
        report.append(row)
        if action != "skip":
            commit.append(ImportMenuIn(
                name=g["name"], price=g["price"], delivery_price=g["delivery_price"], category=g["category"] or "",
                other_cost=g["other_cost"],
                lines=[ImportLineIn(name=ln["name"], ingredient_id=ln["ingredient_id"], qty=ln["qty"], unit=ln["unit"]) for ln in g["lines"]],
            ))
    if args.get("dry_run"):
        return {"dry_run": True, "menus": report, "failed": failed,
                "note": "아직 저장하지 않았습니다. 확인한 뒤 같은 내용으로 dry_run=false를 보내면 저장합니다."}
    res = {"kind": "menus", "created": 0, "updated": 0, "skipped": 0, "failed": [], "created_ingredients": 0}
    if commit:
        res = _commit_menus(db, uid, ImportCommitIn(kind="menus", on_conflict=on_conflict, menus=commit))
    res["skipped"] = res.get("skipped", 0) + sum(1 for r in report if r["action"] == "skip")
    res["failed"] = failed + res["failed"]
    names = {m.name for m in commit}
    saved = [mv for mv, _ in costing.load_menus(db, user) if mv["name"] in names]
    res["menus"] = [_menu_brief(m) for m in saved]
    res["details"] = report
    res["app_url"] = security.site_url() + "/#/menus"
    return res


HANDLERS = {
    "get_store_summary": t_summary, "list_ingredients": t_ingredients, "list_menus": t_menus, "get_menu": t_menu,
    "save_ingredients": t_save_ingredients, "save_menus": t_save_menus,
}


# ---------------------------------------------------------------- JSON-RPC
def _rpc_result(rid, result) -> dict:
    return {"jsonrpc": "2.0", "id": rid, "result": result}


def _rpc_error(rid, code: int, msg: str) -> dict:
    return {"jsonrpc": "2.0", "id": rid, "error": {"code": code, "message": msg}}


def _tool_text(payload: dict, is_error: bool = False) -> dict:
    out = {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}], "isError": is_error}
    if not is_error:
        out["structuredContent"] = payload
    return out


def _call_tool(db, key: dict, user: dict, params: dict) -> dict:
    name = params.get("name")
    args = params.get("arguments") or {}
    if name not in HANDLERS:
        raise LookupError(name)
    if not isinstance(args, dict):
        return _tool_text({"error": "arguments는 객체여야 합니다."}, True)
    if name in WRITE_TOOLS:
        if not key["can_write"]:
            return _tool_text({"error": "이 연결 키는 읽기 전용입니다. 원가다이어리 설정 > AI 비서 연결에서 '읽기와 입력' 키를 새로 만들어 주세요."}, True)
        if not auth.plan_status(user)["writable"]:
            return _tool_text({"error": "지금은 저장할 수 없는 계정 상태입니다."}, True)
        if not args.get("dry_run") and security.hit(f"mcpw:{key['id']}", WRITES_PER_DAY, 86400):
            return _tool_text({"error": "오늘 저장 횟수를 다 썼습니다. 내일 다시 시도해 주세요."}, True)
    try:
        payload = HANDLERS[name](db, user, args)
    except ToolError as e:
        return _tool_text({"error": str(e)}, True)
    except HTTPException as e:
        return _tool_text({"error": str(e.detail)}, True)
    if name in WRITE_TOOLS and not args.get("dry_run"):
        log.info("mcp write uid=%s key=%s tool=%s", user["id"], key["id"], name)
    return _tool_text(payload)


def _handle(db, key: dict, user: dict, msg: dict) -> dict | None:
    rid = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}
    if not isinstance(params, dict):
        return _rpc_error(rid, -32602, "params는 객체여야 합니다.")
    if rid is None:  # 알림(notifications/initialized 등)에는 답하지 않습니다.
        return None
    if method == "initialize":
        want = params.get("protocolVersion")
        return _rpc_result(rid, {
            "protocolVersion": want if want in PROTOCOLS else PROTOCOLS[0],
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "costdiary", "title": "원가다이어리", "version": __version__},
            "instructions": INSTRUCTIONS,
        })
    if method == "ping":
        return _rpc_result(rid, {})
    if method == "tools/list":
        tools = TOOLS if key["can_write"] else [t for t in TOOLS if t["name"] not in WRITE_TOOLS]
        return _rpc_result(rid, {"tools": tools})
    if method == "tools/call":
        try:
            return _rpc_result(rid, _call_tool(db, key, user, params))
        except LookupError:
            return _rpc_error(rid, -32602, f"없는 도구입니다: {params.get('name')}")
    if method in ("resources/list", "prompts/list"):
        return _rpc_result(rid, {method.split("/")[0]: []})
    return _rpc_error(rid, -32601, f"지원하지 않는 요청입니다: {method}")


def _json(body, status: int = 200, headers: dict | None = None) -> Response:
    h = {"Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow"}
    h.update(headers or {})
    if body is None:
        return Response(status_code=status, headers=h)
    return JSONResponse(body, status_code=status, headers=h)


def _origin_ok(origin: str | None) -> bool:
    """브라우저에서 다른 사이트가 이 주소를 부르는 것(DNS 리바인딩 등)을 막습니다. 서버끼리 부를 때는 Origin이 없습니다."""
    if not origin or origin == "null":
        return not origin
    host = urlparse(origin).hostname or ""
    return host == (urlparse(security.site_url()).hostname or "") or host in ("localhost", "127.0.0.1")


UNAUTH = {"WWW-Authenticate": 'Bearer realm="costdiary", error="invalid_token"'}


@router.get("/mcp", include_in_schema=False)
def mcp_get():
    # 서버가 먼저 보내는 알림(SSE)은 쓰지 않습니다.
    return _json({"detail": "POST로 보내 주세요."}, 405, {"Allow": "POST"})


@router.delete("/mcp", include_in_schema=False)
def mcp_delete():
    return _json({"detail": "세션을 쓰지 않습니다."}, 405, {"Allow": "POST"})


@router.post("/mcp", include_in_schema=False)
async def mcp(request: Request):
    ip = security.client_ip(request)
    if not _origin_ok(request.headers.get("origin")):
        return _json({"detail": "허용되지 않는 출처입니다."}, 403)
    # AI 비서 회사 서버 한 곳(같은 주소)에서 여러 사장님 요청이 올 수 있어 넉넉히 둡니다. 키마다 한도는 따로 있습니다.
    if security.hit(f"mcpip:{ip}", 1200, 60):
        return _json({"detail": "요청이 너무 많습니다."}, 429, {"Retry-After": "60"})
    authz = request.headers.get("authorization") or ""
    token = authz[7:].strip() if authz[:7].lower() == "bearer " else ""
    raw = await request.body()
    if len(raw) > MAX_BODY:
        return _json(_rpc_error(None, -32600, "요청이 너무 큽니다."), 413)
    return await run_in_threadpool(_serve, raw, token, ip)


def _serve(raw: bytes, token: str, ip: str) -> Response:
    db = connect()
    try:
        found = agent_keys.lookup(db, token)
        if not found:
            # 틀린 키를 계속 보내는 곳은 잠시 막습니다(키는 추측할 수 없을 만큼 길지만, 기록과 부하를 줄이려고).
            if security.hit(f"mcpbad:{ip}", 20, 600):
                return _json({"detail": "잠시 뒤에 다시 시도해 주세요."}, 429, {"Retry-After": "600"})
            if token:
                security.audit("agent_key_invalid", ip=ip, once=f"mcpbad:{ip}")
            return _json({"detail": "원가다이어리 설정 > AI 비서 연결에서 만든 키를 Authorization: Bearer 로 보내 주세요."}, 401, UNAUTH)
        key, user = found
        for k, limit, window in ((f"mcpk:{key['id']}", PER_MIN, 60), (f"mcpkd:{key['id']}", PER_DAY, 86400)):
            wait = security.hit(k, limit, window)
            if wait:
                return _json({"detail": "요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요."}, 429, {"Retry-After": str(int(wait) + 1)})
        try:
            msg = json.loads(raw or b"null")
        except ValueError:
            return _json(_rpc_error(None, -32700, "JSON을 읽을 수 없습니다."), 400)
        if isinstance(msg, list):  # 예전 방식(여러 건 한꺼번에)도 받아 줍니다.
            if not msg or len(msg) > 20:
                return _json(_rpc_error(None, -32600, "요청이 올바르지 않습니다."), 400)
            out = [r for r in (_handle(db, key, user, m) if isinstance(m, dict) else _rpc_error(None, -32600, "요청이 올바르지 않습니다.") for m in msg) if r]
            return _json(out or None, 200 if out else 202)
        if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
            return _json(_rpc_error(None, -32600, "JSON-RPC 2.0 요청이 아닙니다."), 400)
        res = _handle(db, key, user, msg)
        return _json(res, 200) if res is not None else _json(None, 202)
    finally:
        db.close()
