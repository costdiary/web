"""로그인한 사장님의 화면 이동·클릭 기록(운영자 화면 #/admin/activity, 계정 상세).

- 화면(static/js/activity.js)이 본 화면 주소('#/menus/:id'처럼 번호는 지움)와 누른 버튼·링크의 글자(최대 40자)를
  몇 초마다 모아 보냅니다. 입력칸에 적은 값, 금액, 사진은 보내지 않습니다.
- 계정과 이어진 기록이라 개인정보처리방침에 '서비스 이용 기록'으로 적었고, 90일 지나면 지웁니다.
  계정을 지우면 함께 지워집니다(외래 키 ON DELETE CASCADE).
"""
from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone

from . import security
from .db import now_iso, transaction

log = logging.getLogger("wongaenote.activity")
KEEP_DAYS = 90
PER_DAY = 5000  # 한 계정이 하루에 남길 수 있는 기록 수(장난 대비)

ROUTE_RE = re.compile(r"^#?/[a-z0-9/:_-]{0,60}$")


def _route(v) -> str:
    s = str(v or "").split("?")[0].strip()[:60]
    s = re.sub(r"/\d+(?=/|$)", "/:id", s)
    if not s or s == "#":
        s = "#/"
    return s if ROUTE_RE.match(s) else "#/"


def _label(v) -> str:
    s = re.sub(r"[\x00-\x1f<>]", "", str(v or ""))
    s = re.sub(r"\s+", " ", s).strip()
    return s[:40]


def record(db, user_id: int, events) -> int:
    if not isinstance(events, list):
        return 0
    now = now_iso()
    rows = []
    for ev in events[:40]:
        if not isinstance(ev, dict):
            continue
        kind = ev.get("k")
        if kind not in ("page", "click"):
            continue
        route = _route(ev.get("r"))
        if route.startswith("#/admin"):
            continue  # 운영자 화면을 둘러본 기록은 남기지 않는다
        label = _label(ev.get("l")) if kind == "click" else ""
        if kind == "click" and not label:
            continue
        rows.append((user_id, now, kind, route, label))
    if not rows:
        return 0
    if security.hit(f"act:{user_id}", PER_DAY, 86400):
        return 0
    try:
        with transaction(db):
            db.executemany("INSERT INTO user_activity(user_id, at, kind, route, label) VALUES (?,?,?,?,?)", rows)
            # 가끔 오래된 기록을 지운다(매번 하면 느려서 100건 정도마다)
            if rows and db.execute("SELECT last_insert_rowid() % 100").fetchone()[0] < len(rows):
                cutoff = (datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
                db.execute("DELETE FROM user_activity WHERE at < ?", (cutoff,))
    except Exception:
        log.exception("클릭 기록 실패")
        return 0
    return len(rows)


# 화면 주소 → 사람이 읽는 이름(main.js 의 getRoutes 제목과 같게)
SCREENS = {
    "#/": "홈", "#/ingredients": "식자재", "#/menus": "메뉴", "#/menus/photo": "사진으로 메뉴 만들기",
    "#/menus/map": "재료 연결표", "#/menus/ideas": "메뉴 추천", "#/start": "메뉴 하나 원가 내보기",
    "#/menus/new": "새 메뉴", "#/menus/:id": "메뉴 수정", "#/preps": "미리 만든 재료", "#/preps/new": "미리 만든 재료 추가",
    "#/preps/:id": "미리 만든 재료 고치기", "#/invoice": "거래명세서", "#/settings": "설정", "#/import": "가져오기",
    "#/more": "전체 메뉴", "#/help": "사용 설명서", "#/feedback": "개선사항 요청", "#/notifications": "알림",
    "#/breakeven": "손익분기, 목표 매출", "#/labor": "직원 급여", "#/sales": "내 매출", "#/area": "주변 상권",
    "#/delivery": "배달앱 수수료", "#/orders": "주문건 연동", "#/donate": "후원하기",
}


def screen_name(route: str) -> str:
    r = route.rstrip("/") or "#/"
    if r == "#":
        r = "#/"
    if r.startswith("#/help/"):
        return "사용 설명서"
    return SCREENS.get(r, route)


def _ev(r) -> dict:
    d = dict(r)
    d["screen"] = screen_name(d["route"])
    return d


def for_user(db, uid: int, limit: int = 300) -> dict:
    limit = max(1, min(limit, 1000))
    items = [_ev(r) for r in db.execute(
        "SELECT at, kind, route, label FROM user_activity WHERE user_id = ? ORDER BY id DESC LIMIT ?", (uid, limit))]
    total = db.execute("SELECT COUNT(*) FROM user_activity WHERE user_id = ?", (uid,)).fetchone()[0]
    return {"total": total, "items": items}


def summary(db, days: int = 7) -> dict:
    days = max(1, min(days, 90))
    since = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    screens = {}
    for r in db.execute(
            "SELECT route, COUNT(*) AS n, COUNT(DISTINCT user_id) AS users FROM user_activity "
            "WHERE kind = 'page' AND at >= ? GROUP BY route", (since,)):
        name = screen_name(r["route"])
        s = screens.setdefault(name, {"label": name, "count": 0, "users": 0})
        s["count"] += r["n"]
        s["users"] = max(s["users"], r["users"])
    clicks = [{"label": r["label"], "screen": screen_name(r["route"]), "count": r["n"], "users": r["users"]} for r in db.execute(
        "SELECT route, label, COUNT(*) AS n, COUNT(DISTINCT user_id) AS users FROM user_activity "
        "WHERE kind = 'click' AND at >= ? GROUP BY route, label ORDER BY n DESC LIMIT 40", (since,))]
    people = [dict(r) for r in db.execute(
        "SELECT a.user_id, u.store_name, u.email, COUNT(*) AS events, MAX(a.at) AS last_at FROM user_activity a "
        "JOIN users u ON u.id = a.user_id WHERE a.at >= ? GROUP BY a.user_id ORDER BY last_at DESC LIMIT 100", (since,))]
    recent = [_ev(r) for r in db.execute(
        "SELECT a.at, a.kind, a.route, a.label, a.user_id, u.store_name, u.email FROM user_activity a "
        "JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 150")]
    return {
        "days": days,
        "since": db.execute("SELECT MIN(at) FROM user_activity").fetchone()[0],
        "screens": sorted(screens.values(), key=lambda s: -s["count"])[:30],
        "clicks": clicks,
        "people": people,
        "recent": recent,
    }
