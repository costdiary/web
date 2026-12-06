"""IndexNow: 글이 새로 생기거나 바뀌면 Bing(ChatGPT 검색, Copilot이 쓰는 색인), 네이버, Yandex 등에 바로 알린다.

계정 등록 없이 동작한다. 사이트가 열쇠 파일(/{KEY}.txt)을 내려주고, 서버가 시작할 때
사이트맵 목록이 지난번에 알린 것과 달라졌으면 한 번만 알린다(배포할 때마다 자동).
열쇠는 원래 공개되는 값이라 저장소에 둬도 된다.
"""
from __future__ import annotations

import hashlib
import json
import logging
import threading
import urllib.request
from urllib.parse import urlparse

from . import config
from .db import data_dir

KEY = "6f7d8d6bb2a85028770c096d51884961"
ENDPOINT = "https://api.indexnow.org/indexnow"
log = logging.getLogger("wongaenote.indexnow")


def _state_file():
    return data_dir() / "indexnow-sent.txt"


def fingerprint(urls: list[tuple[str, str]]) -> str:
    return hashlib.sha256(json.dumps(sorted(urls)).encode()).hexdigest()


def payload(base: str, urls: list[tuple[str, str]]) -> dict:
    return {"host": urlparse(base).hostname, "key": KEY, "keyLocation": f"{base}/{KEY}.txt", "urlList": [u for u, _ in urls]}


def enabled(base: str) -> bool:
    # 운영 서버(APP_BASE_URL 이 https 주소)에서만. 로컬, 테스트에서는 보내지 않는다. INDEXNOW=0 이면 끈다.
    configured = config.env_str("APP_BASE_URL").startswith("https://")
    return config.env_str("INDEXNOW", "1") != "0" and configured and base.startswith("https://") and "localhost" not in base


def _send(base: str, urls: list[tuple[str, str]], fp: str) -> None:
    try:
        req = urllib.request.Request(ENDPOINT, data=json.dumps(payload(base, urls)).encode(), method="POST",
                                     headers={"Content-Type": "application/json; charset=utf-8"})
        with urllib.request.urlopen(req, timeout=10) as r:
            ok = 200 <= r.status < 300
        if ok:
            _state_file().write_text(fp)
            log.info("IndexNow: %d개 주소 알림", len(urls))
    except Exception as e:  # 알림 실패는 사이트 동작과 상관없다. 다음 시작 때 다시 시도.
        log.warning("IndexNow 알림 실패: %s", e)


def notify_if_changed(base: str, urls: list[tuple[str, str]]) -> bool:
    """바뀐 게 있으면 백그라운드로 알리고 True. 서버 시작을 늦추지 않는다."""
    if not enabled(base):
        return False
    fp = fingerprint(urls)
    try:
        if _state_file().read_text().strip() == fp:
            return False
    except OSError:
        pass
    threading.Thread(target=_send, args=(base, urls, fp), daemon=True).start()
    return True
