"""가입 전 이탈 추적(운영자 화면 #/admin/journey). 가입하지 않은 방문자가 어디까지 보고 어디서 나갔는지 세션 단위로 남깁니다.

- 세션 = 브라우저 탭 하나에서 이어지는 한 번의 방문. 화면(static/js/journey.js)이 무작위 번호를 만들어
  그 탭의 sessionStorage 에만 둡니다(쿠키 아님, 탭을 닫거나 30분 동안 아무것도 안 하면 새 번호).
- 서버에 남기는 것: 그 무작위 번호, 들어온 페이지(/, /guide/...), 처음 들어온 경로(사이트 이름·utm 값),
  휴대폰/PC 구분, 어디까지 내려 봤는지(%), 그리고 단계 이름(첫 화면 열림, 가격 부분 봄, 가입 창 열림, 인증번호 받음 …).
  IP, 브라우저 정보 원문, 이메일, 입력한 값은 남기지 않습니다. 가입해도 계정과 잇지 않습니다(가입했다는 표시만).
- 90일 지나면 지웁니다.
- 로그인한 사장님은 세지 않습니다(새 세션을 만들지 않음). 다만 가입·로그인을 막 마친 요청은 그 세션의 마지막 단계로 받습니다.
"""
from __future__ import annotations

import logging
import re
import secrets
from contextlib import closing
from datetime import datetime, timedelta, timezone

from fastapi import Request

from . import auth, security, visits
from .db import connect, now_iso, transaction

log = logging.getLogger("wongaenote.journey")
KEEP_DAYS = 90
MAX_EVENTS = 120  # 한 세션에 받는 단계 수 상한(같은 단계는 한 번만 저장하므로 보통 20개 안쪽)
NEW_PER_IP_HOUR = 60  # 한 IP 가 한 시간에 만들 수 있는 새 세션 수(장난 요청 대비)

SID_RE = re.compile(r"^[a-f0-9]{16,32}$")
ENTRY_RE = re.compile(r"^/(?:guide(?:/[a-z0-9-]{1,40})?|about)?$")

# 첫 화면 구역(위에서 아래 순서). 화면 id 는 landing.js 의 섹션과 맞춘다.
SECTIONS = (
    ("hero", "맨 위(첫 화면)"),
    ("features", "계산해 보기"),
    ("ai", "AI 비서 사용 예시"),
    ("pain", "이런 고민"),
    ("start", "이렇게 시작해요"),
    ("scope", "하는 일, 안 하는 일"),
    ("price", "가격"),
    ("faq", "자주 묻는 질문"),
    ("final", "맨 아래 시작 권유"),
    ("foot", "바닥글"),
)
SEC_ORDER = {k: i for i, (k, _) in enumerate(SECTIONS)}
SEC_LABEL = dict(SECTIONS)

# 단계 이름 → (사람이 읽는 말, 퍼널 단계 번호). 퍼널 번호가 0 이면 퍼널을 올리지 않는 기록.
STEPS = {
    "view": ("페이지 열림", 1),
    "tour": ("실제 화면 둘러보기 봄", 2),
    "demo": ("계산해 보기 만짐", 2),
    "nav": ("위쪽 메뉴 누름", 2),
    "faq": ("자주 묻는 질문 펼침", 2),
    "steps_tab": ("시작 방법 바꿔 봄", 2),
    "guide_calc": ("안내 글 계산기 씀", 2),
    "guide_cta": ("안내 글에서 시작하기 누름", 2),
    "guide_try": ("안내 글에서 가입 없이 계산해 보기 누름", 2),
    "guide_ai": ("안내 글에서 AI 비서에게 맡기기 누름", 2),
    "ai_copy": ("AI 비서에게 보낼 말 복사", 2),
    "ai_guide": ("AI 비서용 안내 열기", 2),
    "ai_view": ("AI 사용 예시 보기 바꿈", 2),
    "feedback_open": ("개선사항 요청 펼침", 2),
    "login_open": ("로그인 창 열림", 0),
    "login_done": ("로그인함(기존 사장님)", 0),
    "signup_open": ("가입 창 열림", 3),
    "form_start": ("이메일 적기 시작", 4),
    "social": ("소셜 가입 누름", 4),
    "code_sent": ("인증번호 받음", 5),
    "submit": ("가입 버튼 누름", 6),
    "error": ("가입 오류", 0),
    "signup_close": ("가입 창 닫음", 0),
    "done": ("가입 완료", 7),
}
for _k, _label in SECTIONS:
    STEPS[f"sec:{_k}"] = (f"'{_label}' 봄", 2 if _k != "hero" else 1)

FUNNEL = (
    (1, "들어옴"),
    (2, "둘러봄(아래로 내리거나 계산해 보기 등)"),
    (3, "가입 창 열기"),
    (4, "입력 시작(이메일 또는 소셜)"),
    (5, "인증번호 받기"),
    (6, "가입 버튼 누르기"),
    (7, "가입 완료"),
)
# 소셜 가입은 인증번호 없이 바로 완료로 가므로, 단계 5를 건너뛴다(완료하면 그 전 단계는 모두 지난 것으로 본다).

# 반복해서 받아도 되는 단계(시간 순서를 보려고 매번 남김). 나머지는 세션마다 한 번만.
REPEATABLE = {"signup_open", "signup_close", "error", "login_open"}


def _device(ua: str) -> str:
    u = (ua or "").lower()
    if "ipad" in u or "tablet" in u:
        return "tablet"
    if any(t in u for t in ("mobi", "android", "iphone")):
        return "mobile"
    return "pc"


def _clean_detail(v) -> str:
    s = re.sub(r"[\x00-\x1f<>]", "", str(v or ""))
    return s.strip()[:80]


def record(request: Request, payload: dict) -> int:
    """화면이 보낸 단계들을 저장한다. 저장한 개수를 돌려준다. 이상한 값은 조용히 버린다."""
    ua = request.headers.get("user-agent") or ""
    if visits.is_bot(ua):
        return 0
    sid = str(payload.get("sid") or "").lower()
    if not SID_RE.match(sid):
        return 0
    events = payload.get("events")
    if not isinstance(events, list):
        return 0
    events = events[:30]
    now = now_iso()
    saved = 0
    try:
        with closing(connect()) as db:
            # 쿠키가 남아 있어도 만료된 로그인이면 로그인 안 한 방문자로 본다
            token = request.cookies.get(auth.COOKIE_NAME)
            logged_in = bool(token) and auth.user_for_token(db, token) is not None
        with closing(connect()) as db, transaction(db):
            row = db.execute("SELECT * FROM journeys WHERE sid = ?", (sid,)).fetchone()
            if not row:
                # 로그인한 사장님은 새로 세지 않는다. 장난으로 세션을 마구 만드는 것도 막는다.
                if logged_in:
                    return 0
                if security.hit(f"jr:{security.client_ip(request)}", NEW_PER_IP_HOUR, 3600):
                    return 0
                entry = str(payload.get("entry") or "/")[:60]
                if not ENTRY_RE.match(entry):
                    entry = "/"
                src = visits.clean_source(payload.get("src"))
                db.execute(
                    "INSERT INTO journeys(sid, day, started_at, last_at, entry, source, device) VALUES (?,?,?,?,?,?,?)",
                    (sid, visits.today_kst(), now, now, entry, src, _device(ua)))
                cutoff = (datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
                old = [r[0] for r in db.execute("SELECT sid FROM journeys WHERE started_at < ? LIMIT 500", (cutoff,))]
                if old:
                    marks = ",".join("?" * len(old))
                    db.execute(f"DELETE FROM journey_steps WHERE sid IN ({marks})", old)  # nosec B608 (물음표만)
                    db.execute(f"DELETE FROM journeys WHERE sid IN ({marks})", old)  # nosec B608
                row = db.execute("SELECT * FROM journeys WHERE sid = ?", (sid,)).fetchone()
            count = db.execute("SELECT COUNT(*) FROM journey_steps WHERE sid = ?", (sid,)).fetchone()[0]
            stage = row["stage"]
            have = {r[0] for r in db.execute("SELECT step FROM journey_steps WHERE sid = ?", (sid,))}
            scroll = row["scroll"]
            signed = row["signed_up"]
            login = row["logged_in"]
            for ev in events:
                if not isinstance(ev, dict):
                    continue
                step = str(ev.get("s") or "")
                if step == "scroll":
                    try:
                        scroll = max(scroll, min(100, int(float(ev.get("d") or 0))))
                    except (TypeError, ValueError):
                        pass
                    continue
                if step not in STEPS:
                    continue
                # 로그인한 요청(가입·로그인 직후)은 마무리 단계만 받는다
                if logged_in and step not in ("done", "login_done"):
                    continue
                if step not in REPEATABLE and step in have:
                    continue
                if count >= MAX_EVENTS:
                    break
                db.execute("INSERT INTO journey_steps(sid, step, detail, at) VALUES (?,?,?,?)",
                           (sid, step, _clean_detail(ev.get("d")), now))
                have.add(step)
                count += 1
                saved += 1
                stage = max(stage, STEPS[step][1])
                if step == "done":
                    signed = 1
                if step == "login_done":
                    login = 1
            db.execute("UPDATE journeys SET last_at = ?, stage = ?, scroll = ?, signed_up = ?, logged_in = ? WHERE sid = ?",
                       (now, stage, scroll, signed, login, sid))
    except Exception:
        log.exception("이탈 추적 기록 실패")
        return 0
    return saved


# ---------------------------------------------------------------- 운영자 화면용 집계

def _entry_label(entry: str) -> str:
    if entry == "/":
        return "첫 화면"
    if entry == "/about":
        return "서비스 소개"
    if entry == "/guide":
        return "안내 글 목록"
    return f"안내 글 {entry.rsplit('/', 1)[-1]}"


def exit_point(j: dict, steps: list[dict]) -> str:
    """이 세션이 어디서 멈췄는지 한 줄로."""
    if j["signed_up"]:
        return "가입 완료"
    if j["logged_in"]:
        return "기존 사장님 로그인"
    names = [s["step"] for s in steps]
    signup_steps = [n for n in names if n in ("signup_open", "form_start", "social", "code_sent", "submit", "error", "signup_close")]
    if signup_steps:
        last = signup_steps[-1]
        if last == "signup_close":
            # 닫기 전에 어디까지 했는지
            before = [n for n in signup_steps if n != "signup_close"]
            prev = before[-1] if before else "signup_open"
            if prev == "error":
                err = next((s["detail"] for s in reversed(steps) if s["step"] == "error"), "")
                return f"가입 오류 뒤 창 닫음: {err}" if err else "가입 오류 뒤 창 닫음"
            return {
                "signup_open": "가입 창 열고 아무것도 안 적고 닫음",
                "form_start": "이메일 적다가 창 닫음",
                "social": "소셜 가입 누르고 돌아와 창 닫음",
                "code_sent": "인증번호 받고 창 닫음",
                "submit": "가입 버튼 누른 뒤 창 닫음",
            }.get(prev, "가입 창 닫음")
        if last == "error":
            err = next((s["detail"] for s in reversed(steps) if s["step"] == "error"), "")
            return f"가입 오류 보고 멈춤: {err}" if err else "가입 오류 보고 멈춤"
        return {
            "signup_open": "가입 창 열어 두고 나감",
            "form_start": "이메일 적다가 나감",
            "social": "소셜 가입 화면으로 가서 안 돌아옴",
            "code_sent": "인증번호 받고 안 넣음",
            "submit": "가입 버튼 누른 뒤 멈춤",
        }[last]
    secs = [n[4:] for n in names if n.startswith("sec:")]
    if j["entry"] != "/" and not secs:
        if "guide_cta" in names:
            return "안내 글에서 시작하기 누르고 첫 화면 못 봄"
        return f"{_entry_label(j['entry'])}만 읽고 나감"
    deepest = max(secs, key=lambda k: SEC_ORDER.get(k, -1)) if secs else "hero"
    if deepest == "hero":
        return "맨 위만 보고 나감(아래로 안 내림)"
    return f"'{SEC_LABEL.get(deepest, deepest)}'까지 보고 나감"


def summary(db, days: int = 7, only: str = "dropped", limit: int = 100) -> dict:
    days = max(1, min(days, 90))
    start_day = (datetime.now(visits.KST) - timedelta(days=days - 1)).strftime("%Y-%m-%d")
    js = [dict(r) for r in db.execute("SELECT * FROM journeys WHERE day >= ? ORDER BY started_at DESC", (start_day,))]
    steps_of: dict[str, list[dict]] = {}
    for r in db.execute(
            "SELECT s.sid, s.step, s.detail, s.at FROM journey_steps s JOIN journeys j ON j.sid = s.sid "
            "WHERE j.day >= ? ORDER BY s.id", (start_day,)):
        steps_of.setdefault(r["sid"], []).append(dict(r))

    prospects = [j for j in js if not j["logged_in"]]  # 기존 사장님 로그인은 퍼널에서 뺀다
    funnel = []
    for n, label in FUNNEL:
        funnel.append({"stage": n, "label": label, "count": sum(1 for j in prospects if j["stage"] >= n)})

    exits: dict[str, int] = {}
    sec_reach = {k: 0 for k, _ in SECTIONS}
    demo = guide_calc = 0
    landing_sessions = 0
    by_device: dict[str, dict] = {}
    by_entry: dict[str, dict] = {}
    by_source: dict[str, dict] = {}
    errors: dict[str, int] = {}
    for j in prospects:
        st = steps_of.get(j["sid"], [])
        names = {s["step"] for s in st}
        j["exit"] = exit_point(j, st)
        if not j["signed_up"]:
            exits[j["exit"]] = exits.get(j["exit"], 0) + 1
        if "sec:hero" in names or j["entry"] == "/":
            landing_sessions += 1
        for k in sec_reach:
            if f"sec:{k}" in names:
                sec_reach[k] += 1
        demo += 1 if "demo" in names else 0
        guide_calc += 1 if "guide_calc" in names else 0
        for s in st:
            if s["step"] == "error":
                key = s["detail"] or "(내용 없음)"
                errors[key] = errors.get(key, 0) + 1
        for bucket, key in ((by_device, j["device"]), (by_entry, _entry_label(j["entry"])), (by_source, visits.source_label(j["source"]))):
            b = bucket.setdefault(key, {"label": key, "sessions": 0, "signup_open": 0, "signups": 0})
            b["sessions"] += 1
            b["signup_open"] += 1 if j["stage"] >= 3 else 0
            b["signups"] += 1 if j["signed_up"] else 0

    def ranked(d: dict) -> list[dict]:
        return sorted(d.values(), key=lambda r: (-r["sessions"], r["label"]))

    pick = {
        "dropped": [j for j in prospects if not j["signed_up"]],
        "signup_open": [j for j in prospects if not j["signed_up"] and j["stage"] >= 3],
        "done": [j for j in prospects if j["signed_up"]],
        "all": js,
    }.get(only, prospects)
    sessions = []
    for j in pick[: max(1, min(limit, 300))]:
        st = steps_of.get(j["sid"], [])
        t0 = visits_parse(j["started_at"])
        sessions.append({
            "id": j["sid"][:6],
            "started_at": j["started_at"],
            "device": j["device"],
            "entry": _entry_label(j["entry"]),
            "source": visits.source_label(j["source"]),
            "stage": j["stage"],
            "scroll": j["scroll"],
            "signed_up": bool(j["signed_up"]),
            "logged_in": bool(j["logged_in"]),
            "exit": j.get("exit") or exit_point(j, st),
            "seconds": max(0, int((visits_parse(j["last_at"]) - t0).total_seconds())) if t0 else 0,
            "steps": [{"step": s["step"], "label": label_of(s["step"]), "detail": s["detail"],
                       "sec": max(0, int((visits_parse(s["at"]) - t0).total_seconds())) if t0 else 0} for s in st],
        })

    first = db.execute("SELECT MIN(day) FROM journeys").fetchone()[0]
    return {
        "days": days,
        "since": first,
        "total": len(js),
        "existing": len(js) - len(prospects),
        "funnel": funnel,
        "exits": sorted(({"label": k, "count": v} for k, v in exits.items()), key=lambda r: (-r["count"], r["label"]))[:20],
        "sections": [{"key": k, "label": SEC_LABEL[k], "count": sec_reach[k]} for k, _ in SECTIONS],
        "landing_sessions": landing_sessions,
        "demo": demo,
        "guide_calc": guide_calc,
        "errors": sorted(({"label": k, "count": v} for k, v in errors.items()), key=lambda r: -r["count"])[:10],
        "by_device": ranked(by_device),
        "by_entry": ranked(by_entry),
        "by_source": ranked(by_source)[:12],
        "only": only,
        "sessions": sessions,
    }


def label_of(step: str) -> str:
    return STEPS.get(step, (step, 0))[0]


def visits_parse(iso: str | None):
    try:
        return datetime.strptime(iso or "", "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def new_sid() -> str:  # 시험용
    return secrets.token_hex(12)
