import importlib
import os
from datetime import date

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TASKBOOK_DB", str(tmp_path / "t.db"))
    monkeypatch.setenv("TEAM", "Koyky,Korn")
    monkeypatch.delenv("APP_PASSWORD", raising=False)
    import app.main as m
    importlib.reload(m)
    return TestClient(m.app)


def test_parse_due():
    from app.main import parse_due
    today = date(2026, 12, 11)  # Friday
    assert parse_due("today", today) == "2026-12-11"
    assert parse_due("tomorrow", today) == "2026-12-12"
    assert parse_due("+3", today) == "2026-12-14"
    assert parse_due("fri", today) == "2026-12-18"  # next Friday, not today
    assert parse_due("mon", today) == "2026-12-14"
    assert parse_due("20/12", today) == "2026-12-20"
    assert parse_due("5/1", today) == "2027-01-05"  # rolls to next year
    assert parse_due("1/2/2570", today) == "2027-02-01"  # Buddhist year
    assert parse_due("31/2", today) == ""
    assert parse_due("2026-12-25", today) == "2026-12-25"


def test_parse_line():
    from app.main import parse_line
    projects = [{"id": 1, "name": "Line 3 OEE", "code": "PRJ-1"}, {"id": 2, "name": "Boiler PM", "code": ""}]
    r = parse_line("Calibrate sensor +line3 @korn !+1 #pm #safety *", projects, ["Korn"], date(2026, 12, 11))
    assert r == {"title": "Calibrate sensor", "owner": "Korn", "waiting_on": "", "status": "doing",
                 "due": "2026-12-12", "tags": "pm,safety", "project_id": 1}
    r = parse_line("Quote from vendor >Boss +prj-1", projects, [], date(2026, 12, 11))
    assert r["status"] == "waiting" and r["waiting_on"] == "Boss" and r["project_id"] == 1
    # unknown +token stays in title, email-like text untouched
    assert parse_line("Fix 1+1 issue +nope", projects, [])["title"] == "Fix 1+1 issue +nope"


def test_flow(client):
    s = client.get("/api/state").json()
    assert s["people"] == ["Koyky", "Korn"]
    p = client.post("/api/projects", json={"name": "Network Switch project", "code": "PRJ-2026-044"}).json()
    r = client.post("/api/tasks/bulk", json={"text": "Core switch template @Korn !+2\n- Buy cables *\n\n+PRJ-2026-044\nOrphan check"}).json()
    assert len(r["created"]) == 3
    assert r["created"][0]["owner"] == "Korn" and r["created"][0]["project_id"] is None
    assert r["created"][1]["status"] == "doing" and r["created"][1]["title"] == "Buy cables"
    assert r["created"][2]["project_id"] == p["id"]
    tid = r["created"][1]["id"]
    t = client.patch(f"/api/tasks/{tid}", json={"status": "done", "project_id": p["id"]}).json()
    assert t["status"] == "done" and t["done_at"]
    t = client.patch(f"/api/tasks/{tid}", json={"due": None}).json()
    assert t["due"] == ""
    assert client.patch(f"/api/tasks/{tid}", json={"status": "bogus"}).status_code == 400
    # reorder + hide
    p2 = client.post("/api/projects", json={"name": "B"}).json()
    client.post("/api/projects/reorder", json={"ids": [p2["id"], p["id"]]})
    assert [x["id"] for x in client.get("/api/state").json()["projects"]] == [p2["id"], p["id"]]
    assert client.patch(f"/api/projects/{p2['id']}", json={"hidden": 1}).json()["hidden"] == 1
    # export / import round trip
    dump = client.get("/api/export").json()
    client.delete(f"/api/projects/{p['id']}")
    assert len(client.get("/api/state").json()["tasks"]) == 1  # cascade
    client.post("/api/import", json=dump)
    after = client.get("/api/state").json()
    assert len(after["tasks"]) == 3 and len(after["projects"]) == 2
    assert client.get("/").status_code == 200


def test_auth(tmp_path, monkeypatch):
    monkeypatch.setenv("TASKBOOK_DB", str(tmp_path / "a.db"))
    monkeypatch.setenv("APP_PASSWORD", "s3cret")
    import app.main as m
    importlib.reload(m)
    c = TestClient(m.app)
    assert c.get("/api/state").status_code == 401
    assert c.get("/api/me").json() == {"auth_required": True, "logged_in": False}
    assert c.post("/api/login", json={"password": "nope"}).status_code == 401
    assert c.post("/api/login", json={"password": "s3cret"}).status_code == 200
    assert c.get("/api/state").status_code == 200
    assert c.get("/api/health").status_code == 200
