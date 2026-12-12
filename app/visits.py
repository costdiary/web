"""방문자 수 세기(운영자용). 외부 분석 도구·쿠키 없이 서버가 직접 셉니다.

- 첫 화면('/')을 브라우저가 불러올 때마다 "조회 1"을 더합니다.
- 같은 날 같은 사람(IP + 브라우저 정보)은 "방문자 1명"으로 한 번만 셉니다. 그 판단에 쓰는 값은
  IP를 그대로 두지 않고, 그날만 쓰는 무작위 소금(salt)과 섞어 되돌릴 수 없는 해시로만 남깁니다.
  소금과 해시는 이틀 뒤 지우므로, 지난 날의 방문 기록으로 누가 왔는지 거꾸로 알아낼 수 없습니다.
- 여러 날에 걸쳐 같은 사람인지(30일 실제 방문자, 다시 온 사람)는 IP+브라우저 정보를 서버만 아는 비밀 키와 섞은
  되돌릴 수 없는 값(visit_ids)으로 봅니다. IP 원문은 어디에도 남기지 않고, 이 값도 31일 뒤 지웁니다.
  같은 휴대폰이라도 와이파이↔LTE처럼 IP가 바뀌면 다른 사람으로 잡히니 '대략'인 숫자입니다.
- 남는 것은 날짜별 숫자(조회·방문자·로그인한 사장님 수)와 "어디서 왔는지"(검색·SNS 주소의 도메인,
  utm_source)뿐입니다.
- 검색엔진·AI 크롤러·수집 도구는 사람이 아니므로 세지 않습니다.

날짜는 한국 시간(KST) 기준입니다. 세다가 문제가 생겨도 화면은 그대로 열려야 하므로, 오류는 기록만 하고 넘깁니다.
"""
from __future__ import annotations

import hashlib
import hmac
import re
import logging
import secrets
from contextlib import closing
import os
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from fastapi import Request

from . import security
from .db import connect, transaction

log = logging.getLogger("wongaenote.visits")
KST = timezone(timedelta(hours=9))

# security.blocked_agent 가 막는 AI 크롤러·수집 도구에 더해, 검색엔진 봇처럼 화면은 열어도 사람이 아닌 것들
BOT_TOKENS = ("bot", "spider", "crawl", "slurp", "facebookexternalhit", "embedly", "preview", "lighthouse",
              "pingdom", "uptime", "monitor", "headless", "kakaotalk-scrap", "yeti", "daum")


def today_kst() -> str:
    return datetime.now(KST).strftime("%Y-%m-%d")


def is_bot(ua: str) -> bool:
    u = (ua or "").strip().lower()
    if not u:
        return True
    if security.blocked_agent(ua):
        return True
    return any(t in u for t in BOT_TOKENS)


def _source(request: Request) -> str:
    """어디서 왔는지: utm_source 가 있으면 그것, 없으면 다른 사이트에서 넘어온 경우 그 도메인. 직접 들어오면 ''."""
    utm = (request.query_params.get("utm_source") or "").strip().lower()[:40]
    if utm:
        return utm
    ref = request.headers.get("referer") or ""
    if not ref:
        return ""
    try:
        host = (urlsplit(ref).hostname or "").lower()
    except ValueError:
        return ""
    own = (request.headers.get("host") or "").rsplit(":", 1)[0].lower()
    if not host or host == own:
        return ""
    if host.startswith("www."):
        host = host[4:]
    if host.startswith("m."):
        host = host[2:]
    return host[:60]


_SRC_OK = re.compile(r"[^a-z0-9._-]")


def clean_source(raw: str | None) -> str:
    """화면이 보낸 '처음 들어온 경로'를 저장해도 되는 모양으로. 사이트 이름·utm 값만 남기고, 없으면 'direct'."""
    s = _SRC_OK.sub("", (raw or "").strip().lower())[:60]
    if s.startswith("www."):
        s = s[4:]
    return s or "direct"


# 가입 경로를 사람이 읽는 이름으로 묶는다. 앞에서부터 처음 맞는 것(gemini.google.com 은 구글보다 먼저).
_SRC_GROUPS = (
    ("AI 검색", ("chatgpt", "openai", "perplexity", "claude.ai", "gemini", "copilot", "wrtn")),
    ("쓰레드", ("threads",)),
    ("인스타그램", ("instagram",)),
    ("페이스북", ("facebook", "fb.")),
    ("유튜브", ("youtube", "youtu.be")),
    ("네이버", ("naver",)),
    ("다음", ("daum",)),
    ("카카오톡", ("kakao",)),
    ("구글", ("google",)),
    ("빙", ("bing",)),
)


def source_label(src: str | None) -> str:
    if src is None:
        return "기록 전 가입"
    if src == "direct":
        return "직접 입력, 즐겨찾기"
    for label, keys in _SRC_GROUPS:
        if any(k in src for k in keys):
            return label
    return src


def _salt(db, day: str) -> str:
    row = db.execute("SELECT salt FROM visit_salts WHERE day = ?", (day,)).fetchone()
    if row:
        return row["salt"]
    salt = secrets.token_hex(16)
    db.execute("INSERT OR IGNORE INTO visit_salts(day, salt) VALUES (?, ?)", (day, salt))
    # 다른 요청이 먼저 넣었을 수 있으니 저장된 값을 다시 읽는다
    return db.execute("SELECT salt FROM visit_salts WHERE day = ?", (day,)).fetchone()["salt"]


ID_KEEP_DAYS = 31  # visit_ids 를 남기는 날 수. '최근 30일 실제 방문자'에 필요한 만큼만.


def _key(db) -> str:
    row = db.execute("SELECT secret FROM visit_key WHERE id = 1").fetchone()
    if row:
        return row["secret"]
    db.execute("INSERT OR IGNORE INTO visit_key(id, secret, since) VALUES (1, ?, ?)", (secrets.token_hex(32), today_kst()))
    return db.execute("SELECT secret FROM visit_key WHERE id = 1").fetchone()["secret"]


def _vid(key: str, ip: str, ua: str) -> str:
    return hmac.new(key.encode(), f"{ip}|{ua}".encode(), hashlib.sha256).hexdigest()[:32]


def record(request: Request) -> None:
    """첫 화면을 한 번 열었다고 기록한다. 실패해도 예외를 밖으로 내보내지 않는다."""
    try:
        ua = request.headers.get("user-agent") or ""
        if is_bot(ua):
            return
        # 브라우저가 미리 불러오기(prefetch)만 한 경우는 세지 않는다
        purpose = (request.headers.get("sec-purpose") or request.headers.get("purpose") or "").lower()
        if "prefetch" in purpose:
            return
        day = today_kst()
        member = 1 if request.cookies.get("sid") else 0
        src = _source(request)
        with closing(connect()) as db, transaction(db):
            salt = _salt(db, day)
            vhash = hashlib.sha256(f"{salt}|{security.client_ip(request)}|{ua}".encode()).hexdigest()[:32]
            db.execute("INSERT OR IGNORE INTO visit_daily(day) VALUES (?)", (day,))
            db.execute("UPDATE visit_daily SET views = views + 1 WHERE day = ?", (day,))
            seen = db.execute("SELECT member FROM visit_seen WHERE day = ? AND vhash = ?", (day, vhash)).fetchone()
            if not seen:
                db.execute("INSERT INTO visit_seen(day, vhash, member) VALUES (?, ?, ?)", (day, vhash, member))
                db.execute("UPDATE visit_daily SET visitors = visitors + 1, member_visitors = member_visitors + ? WHERE day = ?",
                           (member, day))
                db.execute("INSERT OR IGNORE INTO visit_sources(day, source) VALUES (?, ?)", (day, src))
                db.execute("UPDATE visit_sources SET visitors = visitors + 1 WHERE day = ? AND source = ?", (day, src))
            elif member and not seen["member"]:
                # 같은 날 처음엔 둘러보다가 나중에 로그인한 사람: 로그인한 사장님으로도 한 번 센다
                db.execute("UPDATE visit_seen SET member = 1 WHERE day = ? AND vhash = ?", (day, vhash))
                db.execute("UPDATE visit_daily SET member_visitors = member_visitors + 1 WHERE day = ?", (day,))
            # 여러 날 비교용: 비밀 키로 섞은 값. 같은 날 같은 사람은 한 줄.
            vid = _vid(_key(db), security.client_ip(request), ua)
            db.execute("INSERT OR IGNORE INTO visit_ids(day, vhash, member) VALUES (?, ?, ?)", (day, vid, member))
            if member:
                db.execute("UPDATE visit_ids SET member = 1 WHERE day = ? AND vhash = ?", (day, vid))
            id_cutoff = (datetime.now(KST) - timedelta(days=ID_KEEP_DAYS)).strftime("%Y-%m-%d")
            db.execute("DELETE FROM visit_ids WHERE day < ?", (id_cutoff,))
            # 이틀 지난 소금·해시는 지운다(숫자만 남김)
            cutoff = (datetime.now(KST) - timedelta(days=2)).strftime("%Y-%m-%d")
            db.execute("DELETE FROM visit_seen WHERE day < ?", (cutoff,))
            db.execute("DELETE FROM visit_salts WHERE day < ?", (cutoff,))
    except Exception:
        log.exception("방문 기록 실패")


# ---------------------------------------------------------------- 운영자 화면용 집계

def is_internal(user: dict) -> bool:
    """운영자 계정이거나 우리 도메인 주소(시험 계정)면 True. 도메인은 INTERNAL_EMAIL_DOMAINS(쉼표)로 바꿀 수 있다."""
    from . import auth  # auth 가 visits 를 부르므로 여기서 가져온다
    domains = [d.strip().lower().lstrip("@") for d in (os.getenv("INTERNAL_EMAIL_DOMAINS") or "mycostdiary.com").split(",") if d.strip()]
    email = (user.get("email") or "").strip().lower()
    return auth.is_admin_user(user) or any(email.endswith("@" + d) for d in domains)


def _days(n: int) -> list[str]:
    now = datetime.now(KST)
    return [(now - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(n - 1, -1, -1)]


def _kst_day(utc_iso: str) -> str:
    try:
        return datetime.strptime(utc_iso, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).astimezone(KST).strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        return (utc_iso or "")[:10]


def summary(db, days: int = 30) -> dict:
    days = max(7, min(days, 365))
    span = _days(days)
    start, today = span[0], span[-1]
    week_start = span[-7]

    # 가입자(사장님 계정). created_at 은 UTC 라 한국 날짜로 바꿔서 센다.
    all_users = db.execute("SELECT id, email, email_verified_at, created_at, signup_source FROM users").fetchall()
    # 운영자 계정과 우리 도메인(@mycostdiary.com) 시험 계정은 가입자 수·퍼널에서 뺀다.
    # 안 빼면 화면 숫자가 실제 손님 가입 기록보다 많아 보인다(2026-12-12 확인: 9명 중 3명이 운영자·시험 계정).
    internal = {u["id"] for u in all_users if is_internal(dict(u))}
    users = [u for u in all_users if u["id"] not in internal]
    skip = f" AND u.id NOT IN ({','.join(str(int(i)) for i in internal)})" if internal else ""
    social = {r["user_id"]: r["provider"] for r in db.execute("SELECT user_id, MIN(provider) AS provider FROM oauth_accounts GROUP BY user_id")}
    signup_by_day: dict[str, int] = {}
    method: dict[str, int] = {}
    for u in users:
        d = _kst_day(u["created_at"])
        signup_by_day[d] = signup_by_day.get(d, 0) + 1
        if d >= start:
            m = social.get(u["id"], "email")
            method[m] = method.get(m, 0) + 1

    def signups_between(a: str, b: str) -> int:
        return sum(v for d, v in signup_by_day.items() if a <= d <= b)

    visit_rows = {r["day"]: dict(r) for r in db.execute(
        "SELECT day, views, visitors, member_visitors FROM visit_daily WHERE day >= ?", (start,))}

    def visits_between(a: str, b: str, key: str) -> int:
        return sum(r[key] for d, r in visit_rows.items() if a <= d <= b)

    first = db.execute("SELECT MIN(day) FROM visit_daily").fetchone()[0]
    sources = [dict(r) for r in db.execute(
        "SELECT source, SUM(visitors) AS visitors FROM visit_sources WHERE day >= ? GROUP BY source ORDER BY visitors DESC LIMIT 12",
        (start,))]

    # 퍼널: 이 기간에 가입한 사장님 중 몇 명이 실제로 써 봤는지(실제 계정 기준이라 GA4보다 정확).
    # 예시 데이터(demo/seed)로 만든 식자재·메뉴도 섞일 수 있어, 명세서 반영은 따로 본다.
    def users_with(table: str) -> int:
        # table 은 아래 고정 문자열만 넘깁니다.
        return db.execute(
            f"SELECT COUNT(DISTINCT u.id) FROM users u JOIN {table} t ON t.user_id = u.id WHERE u.created_at >= ?{skip}",
            (start_utc,)).fetchone()[0]
    start_utc = (datetime.strptime(start, "%Y-%m-%d").replace(tzinfo=KST).astimezone(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")
    new_users = sum(1 for u in users if (u["created_at"] or "") >= start_utc)
    # 다시 온 사람: 다음 날 이후 새로 로그인했거나, 로그인해 둔 채로 다음 날 이후 화면을 쓴 기록(user_activity)이 있는 계정.
    # 로그인은 오래 유지돼서, 새 로그인만 세면 매일 쓰는 사장님도 '안 돌아옴'으로 잡혔다.
    returned = len({r[0] for r in db.execute(
        "SELECT u.id FROM users u JOIN sessions s ON s.user_id = u.id "
        f"WHERE u.created_at >= ?{skip} AND julianday(s.created_at) - julianday(u.created_at) >= 1 "
        "UNION SELECT u.id FROM users u JOIN user_activity a ON a.user_id = u.id "
        f"WHERE u.created_at >= ?{skip} AND julianday(a.at) - julianday(u.created_at) >= 1",
        (start_utc, start_utc))})
    # 가입 경로: 이 기간에 가입한 사장님을 경로별로 묶고, 그중 식자재를 1개 이상 넣은(실제로 써 본) 사람도 센다.
    used = {r[0] for r in db.execute(
        f"SELECT DISTINCT u.id FROM users u JOIN ingredients t ON t.user_id = u.id WHERE u.created_at >= ?{skip}", (start_utc,))}
    by_src: dict[str, dict] = {}
    for u in users:
        if (u["created_at"] or "") < start_utc:
            continue
        label = source_label(u["signup_source"])
        row = by_src.setdefault(label, {"label": label, "signups": 0, "used": 0})
        row["signups"] += 1
        row["used"] += 1 if u["id"] in used else 0
    signup_sources = sorted(by_src.values(), key=lambda r: (-r["signups"], r["label"]))

    funnel = [
        {"key": "visitors", "label": "방문자", "count": sum(r["visitors"] for r in visit_rows.values())},
        {"key": "signup", "label": "가입", "count": new_users},
        {"key": "ingredient", "label": "식자재 1개 이상 등록", "count": users_with("ingredients")},
        {"key": "menu", "label": "메뉴 1개 이상 등록", "count": users_with("menus")},
        {"key": "invoice", "label": "명세서 1장 이상 반영", "count": users_with("invoices")},
        {"key": "returned", "label": "다음 날 이후 다시 로그인", "count": returned},
    ]

    # 여러 날에 걸친 같은 사람(visit_ids, 최근 31일만 있음)
    key_row = db.execute("SELECT since FROM visit_key WHERE id = 1").fetchone()
    ids_since = key_row["since"] if key_row else None
    days_of: dict[str, set[str]] = {}
    for r in db.execute("SELECT day, vhash AS vid FROM visit_ids"):
        days_of.setdefault(r["vid"], set()).add(r["day"])

    def unique(n: int) -> dict:
        a = span[-n] if n <= len(span) else _days(n)[0]
        seen = [ds for ds in days_of.values() if any(d >= a for d in ds)]
        return {"days": n, "people": len(seen),
                "returning": sum(1 for ds in seen if sum(1 for d in ds if d >= a) >= 2)}

    kept_days = {d for ds in days_of.values() for d in ds}
    returning_by_day: dict[str, int] = {}
    for ds in days_of.values():
        for d in ds:
            # 그날 온 사람 중, 그 전 30일 안에 한 번이라도 왔던 사람
            lo = (datetime.strptime(d, "%Y-%m-%d") - timedelta(days=30)).strftime("%Y-%m-%d")
            if any(lo <= x < d for x in ds):
                returning_by_day[d] = returning_by_day.get(d, 0) + 1

    def returning_on(d: str):
        # 기록이 남아 있는 날만 숫자를 준다(그 밖은 None → 화면에 '–').
        # 지워진 날 이전 방문은 알 수 없으니, 오래된 날일수록 조금 적게 잡힐 수 있다.
        if not ids_since or d < ids_since or d not in kept_days:
            return None
        return returning_by_day.get(d, 0)

    series = []
    for d in span:
        v = visit_rows.get(d, {})
        series.append({"day": d, "signups": signup_by_day.get(d, 0), "visitors": v.get("visitors", 0),
                       "views": v.get("views", 0), "member_visitors": v.get("member_visitors", 0),
                       "returning": returning_on(d)})

    return {
        "days": days,
        "today": today,
        "signups": {
            "total": len(users),
            "today": signup_by_day.get(today, 0),
            "week": signups_between(week_start, today),
            "period": signups_between(start, today),
            "by_method": method,
            "internal": len(internal),  # 위 숫자에서 뺀 운영자·시험 계정 수
        },
        "visits": {
            "tracking_since": first,
            "today": visit_rows.get(today, {}).get("visitors", 0),
            "today_views": visit_rows.get(today, {}).get("views", 0),
            "week": visits_between(week_start, today, "visitors"),
            "period": visits_between(start, today, "visitors"),
            "period_views": visits_between(start, today, "views"),
            "period_members": visits_between(start, today, "member_visitors"),
            "period30": visits_between(_days(30)[0], today, "visitors"),  # days < 30 이면 기간 밖이라 일부만
            "people_since": ids_since,
            "people_7": unique(7),
            "people_30": unique(30),
        },
        "sources": sources,
        "signup_sources": signup_sources,
        "funnel": funnel,
        "series": series,
    }
