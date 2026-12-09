"""첫 화면 속도: JS 미리 받기 목록이 실제 import 와 같은지, 정적 파일은 gzip 으로 가는지, API 는 압축하지 않는지."""
import os
import re
import tempfile

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp())

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

c = TestClient(app)
JS = "static/js/"


def _imports(name):
    src = open(JS + name.split("?")[0], encoding="utf-8").read()
    return re.findall(r"^\s*import\s+(?:[^'\"]*?from\s+)?['\"]\./([^'\"]+)['\"]", src, re.M)


def _graph(entry):
    seen, todo = [], [entry]
    while todo:
        for x in _imports(todo.pop(0)):
            if x not in seen and x.split("?")[0] != "main.js":
                seen.append(x)
                todo.append(x)
    return seen


def test_modulepreload_matches_import_graph():
    html = open("static/index.html", encoding="utf-8").read()
    main = re.search(r'<script type="module" src="/static/js/(main\.js[^"]*)"', html).group(1)
    pre = re.findall(r'<link rel="modulepreload" href="/static/js/([^"]+)">', html)
    assert sorted(pre) == sorted(_graph(main))


def test_static_is_gzipped_but_api_is_not():
    r = c.get("/static/style.css", headers={"Accept-Encoding": "gzip"})
    assert r.status_code == 200 and r.headers.get("content-encoding") == "gzip"
    r = c.get("/", headers={"Accept-Encoding": "gzip"})
    assert r.headers.get("content-encoding") == "gzip"
    r = c.get("/api/public", headers={"Accept-Encoding": "gzip"})
    assert r.status_code == 200 and "content-encoding" not in r.headers
