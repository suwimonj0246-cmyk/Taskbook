"""TaskBook - personal / team task tracker.

FastAPI + SQLite. Projects are the top level, tasks live inside projects.
Run:  uvicorn app.main:app --host 0.0.0.0 --port 8000
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

DB_PATH = os.environ.get("TASKBOOK_DB", str(Path(__file__).resolve().parent.parent / "data" / "taskbook.db"))
APP_PASSWORD = os.environ.get("APP_PASSWORD", "")
SECRET = os.environ.get("APP_SECRET", "change-me")
TEAM = [n.strip() for n in os.environ.get("TEAM", "").split(",") if n.strip()]
STATIC_DIR = Path(__file__).resolve().parent / "static"

STATUSES = ("todo", "doing", "waiting", "done", "cancelled")
OPEN = ("todo", "doing", "waiting")

SCHEMA = """
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT DEFAULT '',
  end_date TEXT DEFAULT '',
  color TEXT DEFAULT '#2f6f62',
  hidden INTEGER DEFAULT 0,
  sort INTEGER DEFAULT 0,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT DEFAULT '',
  owner TEXT DEFAULT 'me',
  waiting_on TEXT DEFAULT '',
  status TEXT DEFAULT 'todo',
  due TEXT DEFAULT '',
  tags TEXT DEFAULT '',
  hidden INTEGER DEFAULT 0,
  sort INTEGER DEFAULT 0,
  created_at TEXT,
  done_at TEXT DEFAULT ''
);
"""


# ---------------------------------------------------------------- database
def init_db() -> None:
    Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    with db() as con:
        con.executescript(SCHEMA)
        if TEAM and con.execute("SELECT COUNT(*) FROM people").fetchone()[0] == 0:
            con.executemany("INSERT OR IGNORE INTO people(name) VALUES (?)", [(n,) for n in TEAM])


@contextmanager
def db():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    try:
        yield con
        con.commit()
    finally:
        con.close()


def rows(cur) -> list[dict]:
    return [dict(r) for r in cur.fetchall()]


def now() -> str:
    return datetime.now().isoformat(timespec="seconds")


# ---------------------------------------------------------------- auth
def _token() -> str:
    return hmac.new(SECRET.encode(), APP_PASSWORD.encode(), hashlib.sha256).hexdigest()


def require_auth(request: Request) -> None:
    if not APP_PASSWORD:
        return
    if not hmac.compare_digest(request.cookies.get("tb_session", ""), _token()):
        raise HTTPException(401, "login required")


# ---------------------------------------------------------------- quick add parser
def parse_due(token: str, today: Optional[date] = None) -> str:
    """!today !tomorrow !+3 !fri !2026-12-20 !20/12 -> ISO date ('' if unknown)."""
    today = today or date.today()
    t = token.lower()
    if t in ("today", "td"):
        return today.isoformat()
    if t in ("tomorrow", "tmr"):
        return (today + timedelta(days=1)).isoformat()
    if re.fullmatch(r"\+\d+", t):
        return (today + timedelta(days=int(t[1:]))).isoformat()
    days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    if t[:3] in days:
        delta = (days.index(t[:3]) - today.weekday()) % 7 or 7
        return (today + timedelta(days=delta)).isoformat()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", t):
        return t
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?", t)
    if m:
        d, mo, y = int(m[1]), int(m[2]), m[3]
        year = today.year if not y else (int(y) + 2000 if len(y) == 2 else int(y))
        if year > 2400:  # Buddhist year
            year -= 543
        try:
            out = date(year, mo, d)
        except ValueError:
            return ""
        if not y and out < today - timedelta(days=60):
            out = date(year + 1, mo, d)
        return out.isoformat()
    return ""


def parse_line(line: str, projects: list[dict], people: list[str], today: Optional[date] = None) -> dict:
    """Parse one quick-add line.

    Title words, plus optional tokens anywhere:
      +CODE or +name   project (code or name prefix)
      @name            owner (default me)
      >name            waiting on name (status = waiting)
      #tag             tag (many)
      !date            due date (see parse_due)
      *                in progress
    """
    out = {"title": "", "owner": "me", "waiting_on": "", "status": "todo", "due": "", "tags": [], "project_id": None}
    words = []
    lower_people = {p.lower(): p for p in people}

    def person(name: str) -> str:
        if name.lower() in ("me", "ฉัน"):
            return "me"
        return lower_people.get(name.lower(), name)

    for w in line.split():
        if len(w) > 1 and w[0] == "+":
            key = w[1:].lower()
            match = next((p for p in projects if (p.get("code") or "").lower() == key), None) or next(
                (p for p in projects if p["name"].lower().replace(" ", "").startswith(key)), None
            )
            if match:
                out["project_id"] = match["id"]
                continue
        if len(w) > 1 and w[0] == "@":
            out["owner"] = person(w[1:])
            continue
        if len(w) > 1 and w[0] == ">":
            out["waiting_on"] = person(w[1:])
            out["status"] = "waiting"
            continue
        if len(w) > 1 and w[0] == "#":
            out["tags"].append(w[1:])
            continue
        if len(w) > 1 and w[0] == "!":
            d = parse_due(w[1:], today)
            if d:
                out["due"] = d
                continue
        if w == "*":
            if out["status"] == "todo":
                out["status"] = "doing"
            continue
        words.append(w)
    out["title"] = " ".join(words).strip()
    out["tags"] = ",".join(out["tags"])
    return out


# ---------------------------------------------------------------- models
class Login(BaseModel):
    password: str


class ProjectIn(BaseModel):
    name: Optional[str] = None
    code: Optional[str] = None
    end_date: Optional[str] = None
    color: Optional[str] = None
    hidden: Optional[int] = None
    sort: Optional[int] = None


class TaskIn(BaseModel):
    project_id: Optional[int] = None
    title: Optional[str] = None
    notes: Optional[str] = None
    owner: Optional[str] = None
    waiting_on: Optional[str] = None
    status: Optional[str] = None
    due: Optional[str] = None
    tags: Optional[str] = None
    hidden: Optional[int] = None
    sort: Optional[int] = None


class BulkIn(BaseModel):
    text: str
    project_id: Optional[int] = None


class PersonIn(BaseModel):
    name: str


class Reorder(BaseModel):
    ids: list[int]


# ---------------------------------------------------------------- app
app = FastAPI(title="TaskBook")
init_db()
auth = [Depends(require_auth)]


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/me")
def me(request: Request):
    needs = bool(APP_PASSWORD)
    ok = (not needs) or hmac.compare_digest(request.cookies.get("tb_session", ""), _token())
    return {"auth_required": needs, "logged_in": ok}


@app.post("/api/login")
def login(body: Login, response: Response):
    if not APP_PASSWORD or not hmac.compare_digest(body.password, APP_PASSWORD):
        raise HTTPException(401, "wrong password")
    response.set_cookie("tb_session", _token(), httponly=True, samesite="lax", max_age=60 * 60 * 24 * 90)
    return {"ok": True}


@app.post("/api/logout")
def logout(response: Response):
    response.delete_cookie("tb_session")
    return {"ok": True}


@app.get("/api/state", dependencies=auth)
def state():
    with db() as con:
        return {
            "projects": rows(con.execute("SELECT * FROM projects ORDER BY sort, id")),
            "people": [r["name"] for r in con.execute("SELECT name FROM people ORDER BY id")],
            "tasks": rows(con.execute("SELECT * FROM tasks ORDER BY sort, id")),
            "today": date.today().isoformat(),
        }


# projects
@app.post("/api/projects", dependencies=auth)
def create_project(p: ProjectIn):
    if not (p.name or "").strip():
        raise HTTPException(400, "name required")
    with db() as con:
        sort = con.execute("SELECT COALESCE(MAX(sort),0)+1 FROM projects").fetchone()[0]
        cur = con.execute(
            "INSERT INTO projects(name, code, end_date, color, hidden, sort, created_at) VALUES (?,?,?,?,?,?,?)",
            (p.name.strip(), p.code or "", p.end_date or "", p.color or "#2f6f62", p.hidden or 0, sort, now()),
        )
        return dict(con.execute("SELECT * FROM projects WHERE id=?", (cur.lastrowid,)).fetchone())


@app.patch("/api/projects/{pid}", dependencies=auth)
def update_project(pid: int, p: ProjectIn):
    data = p.model_dump(exclude_none=True)
    with db() as con:
        if data:
            con.execute(
                f"UPDATE projects SET {', '.join(k + '=?' for k in data)} WHERE id=?", (*data.values(), pid)
            )
        r = con.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
        if not r:
            raise HTTPException(404)
        return dict(r)


@app.delete("/api/projects/{pid}", dependencies=auth)
def delete_project(pid: int):
    with db() as con:
        con.execute("DELETE FROM projects WHERE id=?", (pid,))
    return {"ok": True}


@app.post("/api/projects/reorder", dependencies=auth)
def reorder_projects(body: Reorder):
    with db() as con:
        con.executemany("UPDATE projects SET sort=? WHERE id=?", [(i, pid) for i, pid in enumerate(body.ids)])
    return {"ok": True}


# tasks
def _clean_task(data: dict) -> dict:
    if "status" in data and data["status"] not in STATUSES:
        raise HTTPException(400, f"status must be one of {STATUSES}")
    if "status" in data:
        data["done_at"] = now() if data["status"] == "done" else ""
    return data


@app.post("/api/tasks", dependencies=auth)
def create_task(t: TaskIn):
    if not (t.title or "").strip():
        raise HTTPException(400, "title required")
    data = _clean_task(t.model_dump(exclude_none=True))
    data["title"] = data["title"].strip()
    data.setdefault("created_at", now())
    with db() as con:
        data.setdefault("sort", con.execute("SELECT COALESCE(MAX(sort),0)+1 FROM tasks").fetchone()[0])
        cur = con.execute(
            f"INSERT INTO tasks({', '.join(data)}) VALUES ({', '.join('?' * len(data))})", tuple(data.values())
        )
        return dict(con.execute("SELECT * FROM tasks WHERE id=?", (cur.lastrowid,)).fetchone())


@app.post("/api/tasks/bulk", dependencies=auth)
def bulk_tasks(body: BulkIn):
    """Quick add: one task per line. A line that is only '+CODE' switches project for the lines below."""
    with db() as con:
        projects = rows(con.execute("SELECT id, name, code FROM projects"))
        people = [r["name"] for r in con.execute("SELECT name FROM people")]
    current = body.project_id
    created = []
    for raw in body.text.splitlines():
        line = raw.strip().lstrip("-•").strip()
        if not line:
            continue
        parsed = parse_line(line, projects, people)
        if not parsed["title"]:
            if parsed["project_id"]:
                current = parsed["project_id"]
            continue
        parsed["project_id"] = parsed["project_id"] or current
        created.append(create_task(TaskIn(**parsed)))
    return {"created": created}


@app.patch("/api/tasks/{tid}", dependencies=auth)
def update_task(tid: int, t: TaskIn):
    data = _clean_task(t.model_dump(exclude_unset=True))
    data = {k: ("" if v is None and k != "project_id" else v) for k, v in data.items()}
    with db() as con:
        if data:
            con.execute(f"UPDATE tasks SET {', '.join(k + '=?' for k in data)} WHERE id=?", (*data.values(), tid))
        r = con.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
        if not r:
            raise HTTPException(404)
        return dict(r)


@app.delete("/api/tasks/{tid}", dependencies=auth)
def delete_task(tid: int):
    with db() as con:
        con.execute("DELETE FROM tasks WHERE id=?", (tid,))
    return {"ok": True}


# people
@app.post("/api/people", dependencies=auth)
def add_person(p: PersonIn):
    name = p.name.strip().lstrip("@")
    if not name or name.lower() == "me":
        raise HTTPException(400, "invalid name")
    with db() as con:
        con.execute("INSERT OR IGNORE INTO people(name) VALUES (?)", (name,))
    return {"ok": True}


@app.delete("/api/people/{name}", dependencies=auth)
def remove_person(name: str):
    with db() as con:
        con.execute("DELETE FROM people WHERE name=?", (name,))
    return {"ok": True}


# backup
@app.get("/api/export", dependencies=auth)
def export():
    data = state()
    return JSONResponse(data, headers={"Content-Disposition": f"attachment; filename=taskbook-{date.today()}.json"})


@app.post("/api/import", dependencies=auth)
async def import_data(request: Request):
    data = json.loads(await request.body())
    with db() as con:
        con.execute("DELETE FROM tasks")
        con.execute("DELETE FROM projects")
        con.execute("DELETE FROM people")
        for p in data.get("projects", []):
            con.execute(
                "INSERT INTO projects(id,name,code,end_date,color,hidden,sort,created_at) VALUES (?,?,?,?,?,?,?,?)",
                tuple(p.get(k) for k in ("id", "name", "code", "end_date", "color", "hidden", "sort", "created_at")),
            )
        for n in data.get("people", []):
            con.execute("INSERT OR IGNORE INTO people(name) VALUES (?)", (n,))
        cols = ("id", "project_id", "title", "notes", "owner", "waiting_on", "status", "due", "tags", "hidden",
                "sort", "created_at", "done_at")
        for t in data.get("tasks", []):
            con.execute(f"INSERT INTO tasks({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                        tuple(t.get(k) for k in cols))
    return {"ok": True}


# frontend
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")
