"""쿠팡 파트너스 링크 — 1단계(파트너스 API 승인 전).

운영자가 쿠팡 파트너스에서 직접 만든 링크를 품목 이름(keyword)마다 넣어 두면, 사장님 식자재 이름에 그 품목 이름이
들어 있고 그 식자재 단가가 올랐을 때만 식자재 화면에 "쿠팡에서 가격 보기"가 뜬다.

- 넣어 둔 링크가 없으면 어디에도 아무것도 보이지 않는다.
- 아직 쿠팡 가격을 받아오지 않으므로 "더 싸다" 같은 비교 문구는 쓰지 않는다(API 승인 뒤 2단계).
- 사장님 가게 정보는 쿠팡에 넘기지 않는다. 나가는 길(/go/coupang/<id>)은 링크별 클릭 수만 센다.
"""
from __future__ import annotations

import re
from urllib.parse import urlsplit

# 쿠팡 파트너스에서 만든 링크가 쓰는 주소만 받는다(엉뚱한 사이트로 보내는 열린 리다이렉트를 막기 위해).
ALLOWED_HOSTS = {"link.coupang.com", "coupa.ng", "www.coupang.com", "m.coupang.com"}
DISCLOSURE = "쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다."


def norm(text: str) -> str:
    return re.sub(r"\s+", "", text or "").lower()


def valid_url(url: str) -> bool:
    try:
        u = urlsplit(url.strip())
    except ValueError:
        return False
    return u.scheme == "https" and (u.hostname or "") in ALLOWED_HOSTS and not u.username and not u.password


def _links(db) -> list[dict]:
    rows = db.execute("SELECT id, keyword FROM affiliate_links").fetchall()
    # 긴 이름부터 맞춰 본다: "대파"와 "파"가 둘 다 있으면 "대파"가 이긴다.
    return sorted(({"id": r["id"], "keyword": r["keyword"], "k": norm(r["keyword"])} for r in rows),
                  key=lambda x: -len(x["k"]))


def match(links: list[dict], name: str) -> dict | None:
    n = norm(name)
    for ln in links:
        if ln["k"] and ln["k"] in n:
            return {"id": ln["id"], "keyword": ln["keyword"]}
    return None


def for_item(db, item: dict) -> dict | None:
    """단가가 오른(change_pct > 0) 식자재 하나에 붙일 링크. 없으면 None."""
    if (item.get("change_pct") or 0) <= 0 or item.get("from_prep_id"):
        return None
    links = _links(db)
    return match(links, item["name"]) if links else None


def attach(db, items: list[dict]) -> None:
    """목록의 식자재마다 coupang 칸을 채운다(오른 것만, 맞는 링크가 있을 때만)."""
    links = _links(db)
    for it in items:
        it["coupang"] = (match(links, it["name"]) if links and (it.get("change_pct") or 0) > 0
                         and not it.get("from_prep_id") else None)
