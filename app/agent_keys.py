"""AI 비서 연결 키: 사장님이 비밀번호를 AI에 넘기지 않고도 AI 비서가 원가다이어리를 읽고(원하면) 입력하게 하는 열쇠.

- 키 원문은 만들 때 한 번만 보여 주고, DB에는 SHA-256 해시만 둡니다(로그인 세션과 같은 방식).
- 키마다 '읽기만' 또는 '읽기와 입력' 권한이 있고, 1년이 지나면 저절로 끝납니다.
- 설정 화면에서 언제든 끊을 수 있고, '모든 기기에서 로그아웃'을 누르면 모든 키도 함께 끊깁니다.
"""
from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from .db import ISO, now_iso

PREFIX = "cdk_"
KEY_DAYS = 365
MAX_ACTIVE = 5


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def looks_like_key(key: str | None) -> bool:
    return bool(key) and key.startswith(PREFIX) and 20 <= len(key) <= 100


def view(r) -> dict:
    return {
        "id": r["id"], "name": r["name"], "hint": r["hint"], "can_write": bool(r["can_write"]),
        "created_at": r["created_at"], "expires_at": r["expires_at"], "last_used_at": r["last_used_at"],
    }


def active(db, uid: int) -> list[dict]:
    rows = db.execute(
        "SELECT * FROM agent_keys WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY id DESC",
        (uid, now_iso()),
    ).fetchall()
    return [view(r) for r in rows]


class TooMany(Exception):
    pass


def create(db, uid: int, name: str, can_write: bool) -> tuple[str, dict]:
    """새 키를 만들고 (키 원문, 화면용 정보)를 돌려줍니다. 원문은 다시 볼 수 없습니다."""
    if len(active(db, uid)) >= MAX_ACTIVE:
        raise TooMany()
    key = PREFIX + secrets.token_urlsafe(32)
    now = now_iso()
    expires = (datetime.now(timezone.utc) + timedelta(days=KEY_DAYS)).strftime(ISO)
    cur = db.execute(
        "INSERT INTO agent_keys(user_id, name, key_hash, hint, can_write, created_at, expires_at) VALUES (?,?,?,?,?,?,?)",
        (uid, name, _hash(key), key[-4:], 1 if can_write else 0, now, expires),
    )
    row = db.execute("SELECT * FROM agent_keys WHERE id = ?", (cur.lastrowid,)).fetchone()
    return key, view(row)


def revoke(db, uid: int, kid: int) -> bool:
    cur = db.execute(
        "UPDATE agent_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL", (now_iso(), kid, uid)
    )
    return cur.rowcount > 0


def revoke_all(db, uid: int) -> None:
    db.execute("UPDATE agent_keys SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", (now_iso(), uid))


def lookup(db, key: str | None) -> tuple[dict, dict] | None:
    """키가 살아 있으면 (키 정보, 사장님 계정), 아니면 None. 쓸 때마다 마지막 사용 시각을 남깁니다."""
    if not looks_like_key(key):
        return None
    row = db.execute(
        "SELECT * FROM agent_keys WHERE key_hash = ? AND revoked_at IS NULL AND expires_at > ?", (_hash(key), now_iso())
    ).fetchone()
    if row is None:
        return None
    user = db.execute("SELECT * FROM users WHERE id = ?", (row["user_id"],)).fetchone()
    if user is None:
        return None
    db.execute("UPDATE agent_keys SET last_used_at = ? WHERE id = ?", (now_iso(), row["id"]))
    return dict(row), dict(user)
