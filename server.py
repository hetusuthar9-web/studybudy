"""
StudyBuddy — Engineering Academic Operating System (AOS)
=======================================================
FastAPI Backend Server:
- Zero Streamlit bloat, 100% native modern website performance
- Serves sleek frontend at http://localhost:8000
- REST APIs for Persistent Assignment Workspace (Page 14/50 memory)
- Real-time IST Indian Exam Radar & Countdown
- Focus Studio, Formula Lab, Assignment Generator, and PPT Maker
"""

import os
import io
import re
import time
import json
import sqlite3
import base64
import threading
from datetime import datetime, date, timedelta
from zoneinfo import ZoneInfo
from typing import Optional, List

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Request
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv
from pypdf import PdfReader
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN
from google import genai

# Load environment
ENV_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
load_dotenv(ENV_FILE, override=True)

SERVER_START_TIME = time.time()

app = FastAPI(title="StudyBuddy AOS API")

app.add_middleware(GZipMiddleware, minimum_size=800)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def performance_and_cache_middleware(request: Request, call_next):
    t0 = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    response.headers["X-Response-Time-Ms"] = f"{elapsed_ms:.1f}"

    path = request.url.path
    if path.startswith("/img/") or path == "/manifest.json":
        response.headers.setdefault("Cache-Control", "public, max-age=3600")
    elif path.startswith("/js/") or path == "/" or path == "/index.html":
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    elif path.startswith("/api/") and "/pdf-file/" not in path:
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    elif "/pdf-file/" in path:
        response.headers.setdefault("Cache-Control", "private, max-age=600")
    return response


# Persistent HTTP Connection Pool with Retries (Faster Telegram API + Zero TLS Handshake Overhead)
_http = requests.Session()
_retry_cfg = Retry(total=2, backoff_factor=0.4, status_forcelist=[429, 502, 503, 504], allowed_methods=["GET", "POST"])
_adapter = HTTPAdapter(pool_connections=10, pool_maxsize=20, max_retries=_retry_cfg)
_http.mount("https://", _adapter)
_http.mount("http://", _adapter)

IST = ZoneInfo("Asia/Kolkata")
DB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "database")
DB_PATH = os.path.join(DB_DIR, "studybuddy.db")
OUTPUTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "outputs")
UPLOADS_DIR = os.path.join(DB_DIR, "uploads")
UPLOADS_CACHE_DIR = os.path.join(UPLOADS_DIR, "cache")
os.makedirs(DB_DIR, exist_ok=True)
os.makedirs(OUTPUTS_DIR, exist_ok=True)
os.makedirs(UPLOADS_DIR, exist_ok=True)
os.makedirs(UPLOADS_CACHE_DIR, exist_ok=True)

TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "").strip()


def _tg_creds():
    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip() or TELEGRAM_BOT_TOKEN
    chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip() or TELEGRAM_CHAT_ID
    return token, chat_id


def is_telegram_configured() -> bool:
    token, chat_id = _tg_creds()
    return bool(token and chat_id)


def upload_pdf_to_telegram(file_bytes: bytes, filename: str, caption: str = "") -> Optional[str]:
    token, chat_id = _tg_creds()
    if not token or not chat_id:
        return None
    try:
        url = f"https://api.telegram.org/bot{token}/sendDocument"
        files = {"document": (filename, file_bytes, "application/pdf")}
        data = {
            "chat_id": chat_id,
            "caption": caption[:1024] if caption else f"StudyBuddy Cloud Vault: {filename}",
        }
        resp = requests.post(url, data=data, files=files, timeout=60)
        res_json = resp.json()
        if res_json.get("ok"):
            return res_json.get("result", {}).get("document", {}).get("file_id")
        print("Telegram Upload Error:", res_json)
        return None
    except Exception as e:
        print("Telegram Upload Exception:", e)
        return None


TELEGRAM_CHUNK_SIZE = 12 * 1024 * 1024  # 12 MB (safely below Telegram Bot API 20MB download & 50MB upload limits)


def upload_large_file_in_chunks_to_telegram(file_path: str, filename: str, caption: str = "") -> Optional[str]:
    """Upload a PDF of ANY size (even 200MB+) to Telegram in 12MB parts and return file_id or JSON chunks."""
    if not is_telegram_configured() or not os.path.exists(file_path):
        return None
    file_size = os.path.getsize(file_path)
    if file_size <= TELEGRAM_CHUNK_SIZE:
        with open(file_path, "rb") as f:
            return upload_pdf_to_telegram(f.read(), filename, caption)

    chunk_ids = []
    total_parts = (file_size + TELEGRAM_CHUNK_SIZE - 1) // TELEGRAM_CHUNK_SIZE
    with open(file_path, "rb") as f:
        for idx in range(total_parts):
            chunk_bytes = f.read(TELEGRAM_CHUNK_SIZE)
            part_name = f"{filename}.part{idx + 1}of{total_parts}"
            part_cap = f"{caption} [Part {idx + 1}/{total_parts}]" if caption else part_name
            cid = upload_pdf_to_telegram(chunk_bytes, part_name, part_cap)
            if not cid:
                return None
            chunk_ids.append(cid)
    return json.dumps({"chunks": chunk_ids})


_tg_dl_locks = {}
_tg_dl_locks_guard = threading.Lock()


def _get_dl_lock(key: str) -> threading.Lock:
    with _tg_dl_locks_guard:
        if key not in _tg_dl_locks:
            _tg_dl_locks[key] = threading.Lock()
        return _tg_dl_locks[key]


def _stream_single_tg_file_to_fp(token: str, file_id: str, out_fp) -> bool:
    r1 = _http.get(f"https://api.telegram.org/bot{token}/getFile?file_id={file_id}", timeout=20).json()
    if not r1.get("ok"):
        return False
    tg_path = r1["result"]["file_path"]
    with _http.get(f"https://api.telegram.org/file/bot{token}/{tg_path}", stream=True, timeout=120) as r2:
        if r2.status_code != 200:
            return False
        for buf in r2.iter_content(chunk_size=1024 * 1024):
            if buf:
                out_fp.write(buf)
    return True


def download_telegram_asset_to_disk(tg_file_id_str: str, target_path: str) -> bool:
    """Restore a single or multi-part chunked PDF from Telegram directly to disk (<5MB RAM), thread-safe."""
    token, _ = _tg_creds()
    if not token or not tg_file_id_str:
        return False

    dl_lock = _get_dl_lock(target_path)
    with dl_lock:
        if os.path.exists(target_path) and os.path.getsize(target_path) > 0:
            return True
        os.makedirs(os.path.dirname(target_path), exist_ok=True)
        tmp_path = target_path + ".downloading"

        try:
            chunk_ids = None
            if tg_file_id_str.strip().startswith("{"):
                parsed = json.loads(tg_file_id_str)
                chunk_ids = parsed.get("chunks")

            with open(tmp_path, "wb") as out_fp:
                if chunk_ids and isinstance(chunk_ids, list):
                    for cid in chunk_ids:
                        if not _stream_single_tg_file_to_fp(token, cid, out_fp):
                            return False
                else:
                    if not _stream_single_tg_file_to_fp(token, tg_file_id_str.strip(), out_fp):
                        return False

            if os.path.exists(target_path):
                os.remove(target_path)
            os.replace(tmp_path, target_path)
            return True
        except Exception as e:
            print("Telegram Stream-to-Disk Exception:", e)
            return False
        finally:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except Exception:
                    pass


def download_pdf_from_telegram(file_id: str) -> Optional[bytes]:
    cached_file = os.path.join(UPLOADS_CACHE_DIR, f"{re.sub(r'[^a-zA-Z0-9_-]', '_', file_id[:48])}.pdf")
    if os.path.exists(cached_file):
        with open(cached_file, "rb") as f:
            return f.read()
    if download_telegram_asset_to_disk(file_id, cached_file):
        with open(cached_file, "rb") as f:
            return f.read()
    return None


_db_backup_timer = None
_db_backup_lock = threading.Lock()


def backup_db_to_telegram() -> bool:
    """Create a clean SQLite snapshot and pin it in the Private Telegram Channel."""
    token, chat_id = _tg_creds()
    if not token or not chat_id or not os.path.exists(DB_PATH):
        return False
    tmp_backup = os.path.join(DB_DIR, "studybuddy_cloud_snapshot.db")
    try:
        src = sqlite3.connect(DB_PATH)
        dst = sqlite3.connect(tmp_backup)
        src.backup(dst)
        dst.close()
        src.close()

        with open(tmp_backup, "rb") as f:
            db_bytes = f.read()

        # Remember previous pinned DB backup message so we can keep the channel clean (only 1 snapshot)
        old_pinned_msg_id = None
        try:
            chat_resp = requests.get(f"https://api.telegram.org/bot{token}/getChat?chat_id={chat_id}", timeout=8).json()
            if chat_resp.get("ok"):
                pinned = chat_resp.get("result", {}).get("pinned_message") or {}
                doc = pinned.get("document") or {}
                if doc.get("file_name") == "studybuddy_backup.db":
                    old_pinned_msg_id = pinned.get("message_id")
        except Exception:
            pass

        url = f"https://api.telegram.org/bot{token}/sendDocument"
        files = {"document": ("studybuddy_backup.db", db_bytes, "application/octet-stream")}
        data = {
            "chat_id": chat_id,
            "caption": f"🗄️ StudyBuddy DB Cloud Snapshot • {datetime.now().strftime('%d %b %Y %I:%M %p')}",
            "disable_notification": True,
        }
        resp = requests.post(url, data=data, files=files, timeout=30).json()
        if resp.get("ok"):
            msg_id = resp["result"].get("message_id")
            if msg_id:
                requests.post(
                    f"https://api.telegram.org/bot{token}/pinChatMessage",
                    json={"chat_id": chat_id, "message_id": msg_id, "disable_notification": True},
                    timeout=10,
                )
                if old_pinned_msg_id and old_pinned_msg_id != msg_id:
                    try:
                        requests.post(
                            f"https://api.telegram.org/bot{token}/deleteMessage",
                            json={"chat_id": chat_id, "message_id": old_pinned_msg_id},
                            timeout=8,
                        )
                    except Exception:
                        pass
            return True
        return False
    except Exception as e:
        print("DB Backup to Telegram Exception:", e)
        return False
    finally:
        if os.path.exists(tmp_backup):
            try:
                os.remove(tmp_backup)
            except Exception:
                pass


def schedule_db_backup_async(delay_seconds: float = 3.0):
    """Debounced background backup of SQLite state to Telegram Channel (Cloud production only)."""
    if os.getenv("RENDER", "").lower() != "true" and os.getenv("STUDYBUDDY_ALLOW_AUTO_CLOUD_BACKUP") != "1":
        return
    if not is_telegram_configured():
        return
    global _db_backup_timer
    with _db_backup_lock:
        if _db_backup_timer is not None:
            _db_backup_timer.cancel()
        _db_backup_timer = threading.Timer(delay_seconds, backup_db_to_telegram)
        _db_backup_timer.daemon = True
        _db_backup_timer.start()


def _download_pinned_db_from_telegram() -> tuple[bool, str]:
    """Download the pinned studybuddy_backup.db from Telegram and atomically replace DB_PATH."""
    token, chat_id = _tg_creds()
    if not token or not chat_id:
        return False, "Telegram credentials not configured"
    try:
        chat_resp = _http.get(f"https://api.telegram.org/bot{token}/getChat?chat_id={chat_id}", timeout=10).json()
        if not chat_resp.get("ok"):
            return False, f"getChat failed: {chat_resp.get('description', 'unknown')}"
        pinned = chat_resp.get("result", {}).get("pinned_message") or {}
        doc = pinned.get("document") or {}
        if doc.get("file_name") != "studybuddy_backup.db" or not doc.get("file_id"):
            return False, "No pinned studybuddy_backup.db snapshot found"
        r1 = _http.get(f"https://api.telegram.org/bot{token}/getFile?file_id={doc['file_id']}", timeout=10).json()
        if not r1.get("ok"):
            return False, "getFile failed for pinned DB"
        dl = _http.get(f"https://api.telegram.org/file/bot{token}/{r1['result']['file_path']}", timeout=30)
        if dl.status_code == 200 and len(dl.content) > 4096:
            tmp_path = DB_PATH + ".incoming"
            with open(tmp_path, "wb") as f:
                f.write(dl.content)
            for sidecar in (DB_PATH + "-wal", DB_PATH + "-shm"):
                if os.path.exists(sidecar):
                    try:
                        os.remove(sidecar)
                    except Exception:
                        pass
            os.replace(tmp_path, DB_PATH)
            return True, f"Restored {len(dl.content)} bytes from Telegram Cloud Vault"
        return False, f"Download status {dl.status_code}"
    except Exception as e:
        return False, str(e)


def restore_db_from_telegram_if_render():
    """On Render ephemeral boots, automatically restore the pinned DB snapshot from Telegram."""
    if os.getenv("RENDER", "").lower() != "true":
        return
    ok, msg = _download_pinned_db_from_telegram()
    print("Render DB restore:", ok, msg)


# -----------------------------------------------------------------------------
# Database Setup
# -----------------------------------------------------------------------------
def _cleanup_stale_temp_uploads(max_age_seconds: int = 7200):
    """Remove abandoned incomplete chunk temp files older than max_age_seconds."""
    now = time.time()
    for folder in (UPLOADS_DIR, UPLOADS_CACHE_DIR):
        if not os.path.exists(folder):
            continue
        for fname in os.listdir(folder):
            if fname.startswith("tmp_") or fname.endswith(".downloading"):
                fpath = os.path.join(folder, fname)
                try:
                    if os.path.isfile(fpath) and (now - os.path.getmtime(fpath)) > max_age_seconds:
                        os.remove(fpath)
                except Exception:
                    pass


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA busy_timeout = 10000;")
    conn.execute("PRAGMA temp_store = MEMORY;")
    conn.execute("PRAGMA cache_size = -16000;")
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


_cleanup_stale_temp_uploads()


def init_all_tables():
    conn = get_db()
    try:
        # Tasks / Deadlines
        conn.execute("""
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                subject TEXT NOT NULL,
                task_type TEXT NOT NULL,
                due_date TEXT NOT NULL,
                priority TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Not Started',
                created_at TEXT NOT NULL,
                notes TEXT
            );
        """)
        # Exams
        conn.execute("""
            CREATE TABLE IF NOT EXISTS exam_schedules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                subject TEXT NOT NULL,
                exam_title TEXT NOT NULL,
                exam_date TEXT NOT NULL,
                exam_time TEXT DEFAULT '10:00 AM',
                syllabus_topics TEXT,
                priority TEXT DEFAULT 'High',
                is_active INTEGER DEFAULT 1
            );
        """)
        # Persistent Assignment Sessions
        conn.execute("""
            CREATE TABLE IF NOT EXISTS assignment_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                subject TEXT NOT NULL,
                source_type TEXT NOT NULL,
                total_pages INTEGER NOT NULL DEFAULT 1,
                current_page INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                last_accessed TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                pdf_file_path TEXT,
                node_id INTEGER
            );
        """)
        # Persistent Assignment Pages
        conn.execute("""
            CREATE TABLE IF NOT EXISTS assignment_pages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER NOT NULL,
                page_number INTEGER NOT NULL,
                content TEXT NOT NULL,
                student_notes TEXT DEFAULT '',
                is_completed INTEGER DEFAULT 0,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES assignment_sessions(id) ON DELETE CASCADE,
                UNIQUE(session_id, page_number)
            );
        """)
        # Academic Hierarchy Tree (Adjacency List)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS academic_nodes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                parent_id INTEGER,
                title TEXT NOT NULL,
                node_type TEXT NOT NULL,
                code TEXT,
                file_path TEXT,
                total_pages INTEGER DEFAULT 0,
                current_page INTEGER DEFAULT 1,
                order_index INTEGER DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (parent_id) REFERENCES academic_nodes(id) ON DELETE CASCADE
            );
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_academic_nodes_parent ON academic_nodes(parent_id);")

        # Focus Studio Sessions
        conn.execute("""
            CREATE TABLE IF NOT EXISTS focus_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_date TEXT NOT NULL,
                duration_mins INTEGER NOT NULL,
                mode TEXT NOT NULL,
                completed_at TEXT NOT NULL
            );
        """)

        # Migration: Ensure columns exist if table was created previously
        cols = [c["name"] for c in conn.execute("PRAGMA table_info(assignment_sessions)").fetchall()]
        if "pdf_file_path" not in cols:
            conn.execute("ALTER TABLE assignment_sessions ADD COLUMN pdf_file_path TEXT;")
        if "node_id" not in cols:
            conn.execute("ALTER TABLE assignment_sessions ADD COLUMN node_id INTEGER;")
        if "telegram_file_id" not in cols:
            conn.execute("ALTER TABLE assignment_sessions ADD COLUMN telegram_file_id TEXT;")

        node_cols = [c["name"] for c in conn.execute("PRAGMA table_info(academic_nodes)").fetchall()]
        if "telegram_file_id" not in node_cols:
            conn.execute("ALTER TABLE academic_nodes ADD COLUMN telegram_file_id TEXT;")

        # Seed Tree if Empty
        tree_count = conn.execute("SELECT COUNT(*) FROM academic_nodes;").fetchone()[0]
        if tree_count == 0:
            now_iso = datetime.now().isoformat()
            cur = conn.execute("""
                INSERT INTO academic_nodes (parent_id, title, node_type, code, order_index, created_at)
                VALUES (NULL, 'SEM 3', 'semester', 'SEM3', 1, ?)
            """, (now_iso,))
            sem_id = cur.lastrowid

            # User's exact 6 Semester 3 subjects: P&S, DS, DF, DBMS, PCE, IC
            subjects = [
                ("P&S", "Probability & Statistics", 1),
                ("DS", "Data Structures", 2),
                ("DF", "Digital Fundamentals", 3),
                ("DBMS", "Database Management Systems", 4),
                ("PCE", "Professional Communication & Ethics", 5),
                ("IC", "Indian Constitution", 6),
            ]

            for code, name, order in subjects:
                cur_sub = conn.execute("""
                    INSERT INTO academic_nodes (parent_id, title, node_type, code, order_index, created_at)
                    VALUES (?, ?, 'subject', ?, ?, ?)
                """, (sem_id, name, code, order, now_iso))
                sub_id = cur_sub.lastrowid

                # 1. Assignments Category
                cur_as = conn.execute("""
                    INSERT INTO academic_nodes (parent_id, title, node_type, code, order_index, created_at)
                    VALUES (?, 'Assignments', 'category', ?, 1, ?)
                """, (sub_id, code, now_iso))
                as_id = cur_as.lastrowid

                conn.execute("""
                    INSERT INTO academic_nodes (parent_id, title, node_type, code, order_index, created_at)
                    VALUES (?, 'Papers (Question Papers)', 'category', ?, 1, ?)
                """, (as_id, code, now_iso))

                cur_sol = conn.execute("""
                    INSERT INTO academic_nodes (parent_id, title, node_type, code, order_index, created_at)
                    VALUES (?, 'Solutions', 'category', ?, 2, ?)
                """, (as_id, code, now_iso))
                sol_id = cur_sol.lastrowid

                # 2. Study Material Category
                cur_sm = conn.execute("""
                    INSERT INTO academic_nodes (parent_id, title, node_type, code, order_index, created_at)
                    VALUES (?, 'Study Material & Notes', 'category', ?, 2, ?)
                """, (sub_id, code, now_iso))
                sm_id = cur_sm.lastrowid

                conn.execute("""
                    INSERT INTO academic_nodes (parent_id, title, node_type, code, order_index, created_at)
                    VALUES (?, 'Lecture Notes', 'category', ?, 1, ?)
                """, (sm_id, code, now_iso))

                conn.execute("""
                    INSERT INTO academic_nodes (parent_id, title, node_type, code, order_index, created_at)
                    VALUES (?, 'Question Bank & PYQs', 'category', ?, 2, ?)
                """, (sm_id, code, now_iso))

                if code == "PCE":
                    pce_pdf_rel = "database/uploads/PCE_Paper_Solutions.pdf"
                    cur_doc = conn.execute("""
                        INSERT INTO academic_nodes (parent_id, title, node_type, code, file_path, total_pages, current_page, order_index, created_at)
                        VALUES (?, 'PCE_Paper Solutions (GTU + Mid)', 'document', 'PCE', ?, 55, 6, 1, ?)
                    """, (sol_id, pce_pdf_rel, now_iso))
                    doc_id = cur_doc.lastrowid

                    conn.execute("""
                        UPDATE assignment_sessions
                        SET pdf_file_path = ?, node_id = ?, total_pages = 55, current_page = 6, is_active = 1
                        WHERE subject = 'PCE'
                    """, (pce_pdf_rel, doc_id))

        conn.commit()
    finally:
        conn.close()


restore_db_from_telegram_if_render()
init_all_tables()


# -----------------------------------------------------------------------------
# Indian Holidays Map
# -----------------------------------------------------------------------------
INDIAN_HOLIDAYS_MAP = {
    "2026-01-26": "Republic Day",
    "2026-02-17": "Maha Shivratri",
    "2026-03-04": "Holi",
    "2026-03-20": "Id-ul-Fitr (Eid)",
    "2026-04-03": "Good Friday",
    "2026-04-14": "Dr. Ambedkar Jayanti",
    "2026-05-01": "Labour / Maharashtra Day",
    "2026-05-27": "Bakrid / Id-ul-Zuha",
    "2026-08-15": "Independence Day",
    "2026-08-28": "Raksha Bandhan",
    "2026-09-04": "Janmashtami",
    "2026-10-02": "Gandhi Jayanti",
    "2026-10-20": "Dussehra",
    "2026-11-08": "Diwali",
    "2026-11-09": "Govardhan Puja",
    "2026-11-15": "Chhath Puja",
    "2026-11-24": "Guru Nanak Jayanti",
    "2026-12-25": "Christmas Day",
    "2027-01-26": "Republic Day",
    "2027-03-23": "Holi",
}


def get_gemini_client():
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None
    try:
        return genai.Client(api_key=api_key)
    except Exception:
        return None


def generate_gemini_content_with_fallback(client, contents, candidate_models=None):
    """
    Robust multi-model fallback cascade. If a 503 (high demand) or 429 spike occurs,
    automatically cascades across alternative fast models so the user never gets blocked.
    """
    if candidate_models is None:
        candidate_models = [
            "gemini-3.1-flash-lite",
            "gemini-3.5-flash-lite"
        ]

    last_err = None
    for model_name in candidate_models:
        try:
            resp = client.models.generate_content(
                model=model_name,
                contents=contents
            )
            return resp
        except Exception as e:
            last_err = e
            err_str = str(e).lower()
            # If temporary server overload / high demand (503) or rate limit (429), try next model
            if any(code in err_str for code in ["503", "unavailable", "high demand", "429", "resource_exhausted", "404", "not_found"]):
                time.sleep(0.3)
                continue
            time.sleep(0.2)
            continue
    raise last_err


# -----------------------------------------------------------------------------
# API Endpoints: System & Config
# -----------------------------------------------------------------------------
@app.get("/api/config")
def get_config():
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    return {
        "has_api_key": bool(api_key),
        "api_key_masked": (api_key[:6] + "..." + api_key[-4:]) if api_key else "",
        "default_model": "gemini-3.5-flash-lite",
    }


@app.post("/api/config")
def set_config(data: dict):
    key = data.get("api_key", "").strip()
    with open(ENV_FILE, "w", encoding="utf-8") as f:
        f.write(f"# Gemini API Key\nGEMINI_API_KEY={key}\n")
    os.environ["GEMINI_API_KEY"] = key
    return {"status": "success", "message": "API key saved to disk"}


# -----------------------------------------------------------------------------
# API Endpoints: Indian Calendar & Exam Radar
# -----------------------------------------------------------------------------
@app.get("/api/exam/active")
def get_active_exam():
    conn = get_db()
    try:
        now_ist = datetime.now(IST)
        now_date_str = now_ist.date().strftime("%Y-%m-%d")

        row = conn.execute(
            "SELECT * FROM exam_schedules WHERE is_active = 1 AND exam_date >= ? ORDER BY exam_date ASC LIMIT 1",
            (now_date_str,),
        ).fetchone()

        if not row:
            row = conn.execute("SELECT * FROM exam_schedules WHERE is_active = 1 ORDER BY exam_date DESC LIMIT 1").fetchone()

        if not row:
            return {"exam": None}

        exam = dict(row)
        exam_date_obj = date.fromisoformat(exam["exam_date"])
        today_ist = now_ist.date()

        total_days = (exam_date_obj - today_ist).days
        holidays_found = []
        sundays_count = 0

        curr = today_ist
        while curr < exam_date_obj:
            d_str = curr.strftime("%Y-%m-%d")
            if d_str in INDIAN_HOLIDAYS_MAP:
                holidays_found.append({"date": d_str, "name": INDIAN_HOLIDAYS_MAP[d_str]})
            elif curr.weekday() == 6:
                sundays_count += 1
            curr += timedelta(days=1)

        effective_days = max(1, total_days - len(holidays_found) - sundays_count) if total_days > 0 else 0

        return {
            "exam": exam,
            "ist_now": now_ist.strftime("%d %b %Y, %I:%M %p"),
            "days_left": total_days,
            "effective_days": effective_days,
            "holidays": holidays_found,
            "sundays": sundays_count,
        }
    finally:
        conn.close()


@app.post("/api/exam/set")
def set_active_exam(data: dict):
    conn = get_db()
    try:
        conn.execute("UPDATE exam_schedules SET is_active = 0")
        conn.execute(
            """
            INSERT INTO exam_schedules (subject, exam_title, exam_date, exam_time, syllabus_topics, priority, is_active)
            VALUES (?, ?, ?, ?, ?, 'High', 1)
            """,
            (
                data["subject"].strip(),
                data.get("exam_title", "Final Exam").strip(),
                data["exam_date"],
                data.get("exam_time", "10:00 AM - 01:00 PM"),
                data.get("syllabus_topics", "").strip(),
            ),
        )
        conn.commit()
        return {"status": "success"}
    finally:
        conn.close()


@app.get("/api/exam/strategy")
def get_exam_strategy():
    active_data = get_active_exam()
    if not active_data or not active_data.get("exam"):
        return {"strategy": "Please configure your target exam date first."}

    exam = active_data["exam"]
    days_left = active_data["days_left"]
    effective_days = active_data["effective_days"]
    topics = exam.get("syllabus_topics", "")

    client = get_gemini_client()
    if not client:
        return {
            "strategy": f"""### ⚠️ High-Intensity Study Plan for {exam['subject']} ({days_left} Days Left)
- **Phase 1**: Review all high-yield derivations and standard university question patterns.
- **Phase 2**: Solve 5 years of Previous Year Questions (PYQs).
- **Phase 3**: Rapid formula flashcard memorization.
- **🚀 TODAY'S 2-HOUR MISSION**: Complete 5 Previous Year Questions on your weakest unit!"""
        }

    try:
        d1 = max(1, round(effective_days * 0.4))
        d2 = max(d1 + 1, round(effective_days * 0.8))

        prompt = f"""You are an elite Indian Engineering Professor.
Analyze exam: {exam['subject']} ({exam['exam_title']})
Days Left (IST): {days_left} days
Effective Study Days: {effective_days} days (adjusted for Indian public holidays and Sundays)
Topics: {topics}

Provide an intense, motivating battle plan in Markdown:
1. 🎯 Reality Check: Can syllabus be conquered in {effective_days} days?
2. ⚡ The 3-Phase Strategy:
   - Phase 1 (Days 1 to {d1}): Core derivations & block diagrams.
   - Phase 2 (Days {d1+1} to {d2}): Previous Year Questions (PYQs) & numericals.
   - Phase 3 (Final 2 Days): Formula sprint.
3. 🚀 TODAY'S 2-HOUR HIGH PRIORITY MISSION: Give ONE concrete 2-hour task the student must complete TODAY."""

        resp = generate_gemini_content_with_fallback(client=client, contents=prompt)
        return {"strategy": resp.text}
    except Exception as e:
        return {"strategy": f"Strategy fallback: Focus on Previous Year Questions (PYQs) and formula sheets. Error: {e}"}


# -----------------------------------------------------------------------------
# API Endpoints: Persistent Assignment Workspace (Page 14/50 Memory)
# -----------------------------------------------------------------------------
@app.get("/api/workspace/active")
def get_active_workspace(page: Optional[int] = None):
    conn = get_db()
    try:
        session_row = conn.execute(
            "SELECT * FROM assignment_sessions WHERE is_active = 1 ORDER BY last_accessed DESC LIMIT 1"
        ).fetchone()

        if not session_row:
            return {"session": None}

        session = dict(session_row)
        pdf_path = session.get("pdf_file_path")
        tg_file_id = session.get("telegram_file_id")
        has_pdf = False
        pdf_url = None
        if pdf_path:
            full_pdf_path = pdf_path if os.path.isabs(pdf_path) else os.path.join(os.path.dirname(os.path.abspath(__file__)), pdf_path)
            if os.path.exists(full_pdf_path) or tg_file_id:
                has_pdf = True
                pdf_url = f"/api/workspace/pdf-file/{session['id']}"
        elif tg_file_id:
            has_pdf = True
            pdf_url = f"/api/workspace/pdf-file/{session['id']}"

        target_page = page if (page and 1 <= page <= session["total_pages"]) else session["current_page"]

        page_row = conn.execute(
            "SELECT * FROM assignment_pages WHERE session_id = ? AND page_number = ?",
            (session["id"], target_page),
        ).fetchone()

        page_data = dict(page_row) if page_row else {
            "page_number": target_page,
            "content": "[Page content not available]",
            "student_notes": "",
            "is_completed": 0,
            "updated_at": datetime.now().isoformat(),
        }

        session["has_pdf"] = has_pdf
        session["pdf_url"] = pdf_url

        return {
            "session": session,
            "page": page_data,
        }
    finally:
        conn.close()


@app.get("/api/workspace/pdf-file/{session_id}")
def stream_workspace_pdf(session_id: int):
    conn = get_db()
    try:
        row = conn.execute("SELECT pdf_file_path, telegram_file_id, node_id FROM assignment_sessions WHERE id = ?", (session_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Session not found")

        file_path = row["pdf_file_path"]
        tg_file_id = row["telegram_file_id"]
        if not tg_file_id and row["node_id"]:
            n_row = conn.execute("SELECT telegram_file_id FROM academic_nodes WHERE id = ?", (row["node_id"],)).fetchone()
            if n_row:
                tg_file_id = n_row["telegram_file_id"]

        if file_path:
            abs_path = file_path if os.path.isabs(file_path) else os.path.join(os.path.dirname(os.path.abspath(__file__)), file_path)
            if os.path.exists(abs_path):
                return FileResponse(abs_path, media_type="application/pdf", headers={"Accept-Ranges": "bytes"})

        if tg_file_id:
            target_disk = (
                file_path if (file_path and os.path.isabs(file_path))
                else os.path.join(os.path.dirname(os.path.abspath(__file__)), file_path) if file_path
                else os.path.join(UPLOADS_CACHE_DIR, f"session_{session_id}.pdf")
            )
            if download_telegram_asset_to_disk(tg_file_id, target_disk):
                return FileResponse(target_disk, media_type="application/pdf", headers={"Accept-Ranges": "bytes"})

        raise HTTPException(status_code=404, detail="PDF file not found on disk or Telegram Cloud Vault")
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# API Endpoints: Hierarchical Academic Tree (SEM 3 -> 6 Subjects -> Categories)
# -----------------------------------------------------------------------------
@app.get("/api/tree")
def get_academic_tree():
    conn = get_db()
    try:
        rows = conn.execute("""
            SELECT id, parent_id, title, node_type, code, file_path, total_pages, current_page, order_index
            FROM academic_nodes
            ORDER BY order_index ASC, id ASC
        """).fetchall()

        nodes_by_id = {}
        for r in rows:
            nodes_by_id[r["id"]] = {
                "id": r["id"],
                "parent_id": r["parent_id"],
                "title": r["title"],
                "node_type": r["node_type"],
                "code": r["code"],
                "file_path": r["file_path"],
                "total_pages": r["total_pages"],
                "current_page": r["current_page"],
                "order_index": r["order_index"],
                "children": []
            }

        tree = []
        for r in rows:
            node = nodes_by_id[r["id"]]
            if r["parent_id"] is None:
                tree.append(node)
            else:
                parent = nodes_by_id.get(r["parent_id"])
                if parent:
                    parent["children"].append(node)

        return {"tree": tree}
    finally:
        conn.close()


@app.post("/api/tree/node")
def create_tree_node(data: dict):
    parent_id = data.get("parent_id")
    title = data.get("title", "").strip()
    node_type = data.get("node_type", "category")
    code = data.get("code", "")
    order_index = data.get("order_index", 0)
    if not title:
        raise HTTPException(status_code=400, detail="Title is required")

    conn = get_db()
    now_iso = datetime.now().isoformat()
    try:
        if not code and parent_id:
            parent = conn.execute("SELECT code FROM academic_nodes WHERE id = ?", (parent_id,)).fetchone()
            if parent:
                code = parent["code"] or ""

        cur = conn.execute("""
            INSERT INTO academic_nodes (parent_id, title, node_type, code, order_index, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (parent_id, title, node_type, code, order_index, now_iso))
        conn.commit()
        schedule_db_backup_async(2.0)
        return {"status": "created", "node_id": cur.lastrowid}
    finally:
        conn.close()


@app.post("/api/tree/node/rename")
def rename_tree_node(data: dict):
    node_id = data.get("node_id")
    new_title = data.get("title", "").strip()
    if not node_id or not new_title:
        raise HTTPException(status_code=400, detail="node_id and title are required")

    conn = get_db()
    try:
        cur = conn.execute("UPDATE academic_nodes SET title = ? WHERE id = ?", (new_title, node_id))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Node not found")

        # Also update linked assignment session title if any
        conn.execute("UPDATE assignment_sessions SET title = ? WHERE node_id = ?", (new_title, node_id))
        conn.commit()
        schedule_db_backup_async(2.0)
        return {"status": "renamed", "node_id": node_id, "title": new_title}
    finally:
        conn.close()


@app.delete("/api/tree/node/{node_id}")
def delete_tree_node(node_id: int):
    conn = get_db()
    try:
        conn.execute("DELETE FROM academic_nodes WHERE id = ?", (node_id,))
        conn.commit()
        schedule_db_backup_async(2.0)
        return {"status": "deleted", "node_id": node_id}
    finally:
        conn.close()


@app.get("/api/tree/pdf-file/{node_id}")
def stream_tree_node_pdf(node_id: int):
    """Serve any Course Tree PDF directly by node_id (used by Reading Only Drive mode)."""
    conn = get_db()
    try:
        node = conn.execute("SELECT file_path, telegram_file_id FROM academic_nodes WHERE id = ? AND node_type = 'document'", (node_id,)).fetchone()
        if not node:
            raise HTTPException(status_code=404, detail="Document not found")

        file_path = node["file_path"]
        tg_file_id = node["telegram_file_id"]
        if file_path:
            abs_path = file_path if os.path.isabs(file_path) else os.path.join(os.path.dirname(os.path.abspath(__file__)), file_path)
            if os.path.exists(abs_path):
                return FileResponse(abs_path, media_type="application/pdf", headers={"Accept-Ranges": "bytes"})

        if tg_file_id:
            target_disk = (
                file_path if (file_path and os.path.isabs(file_path))
                else os.path.join(os.path.dirname(os.path.abspath(__file__)), file_path) if file_path
                else os.path.join(UPLOADS_CACHE_DIR, f"node_{node_id}.pdf")
            )
            if download_telegram_asset_to_disk(tg_file_id, target_disk):
                return FileResponse(target_disk, media_type="application/pdf", headers={"Accept-Ranges": "bytes"})

        raise HTTPException(status_code=404, detail="PDF not found on disk or Telegram Cloud Vault")
    finally:
        conn.close()


@app.post("/api/tree/select/{node_id}")
def select_tree_document(node_id: int):
    conn = get_db()
    now_iso = datetime.now().isoformat()
    try:
        node = conn.execute("SELECT * FROM academic_nodes WHERE id = ?", (node_id,)).fetchone()
        if not node:
            raise HTTPException(status_code=404, detail="Node not found")
        if node["node_type"] != "document":
            return {"status": "folder_only", "node": dict(node)}

        # Find existing session or create
        session = conn.execute("""
            SELECT * FROM assignment_sessions WHERE node_id = ? OR title = ? ORDER BY id DESC LIMIT 1
        """, (node_id, node["title"])).fetchone()

        conn.execute("UPDATE assignment_sessions SET is_active = 0")

        if session:
            conn.execute("""
                UPDATE assignment_sessions 
                SET is_active = 1, last_accessed = ?, pdf_file_path = COALESCE(pdf_file_path, ?), telegram_file_id = COALESCE(telegram_file_id, ?), current_page = ?
                WHERE id = ?
            """, (now_iso, node["file_path"], node["telegram_file_id"], node["current_page"] or 1, session["id"]))
            session_id = session["id"]
        else:
            cur = conn.execute("""
                INSERT INTO assignment_sessions (title, subject, source_type, total_pages, current_page, created_at, last_accessed, is_active, pdf_file_path, node_id, telegram_file_id)
                VALUES (?, ?, 'pdf_document', ?, ?, ?, ?, 1, ?, ?, ?)
            """, (node["title"], node["code"] or "ACADEMIC", node["total_pages"], node["current_page"], now_iso, now_iso, node["file_path"], node_id, node["telegram_file_id"]))
            session_id = cur.lastrowid

            for p in range(1, (node["total_pages"] or 1) + 1):
                conn.execute("""
                    INSERT OR IGNORE INTO assignment_pages (session_id, page_number, content, student_notes, is_completed, updated_at)
                    VALUES (?, ?, ?, '', 0, ?)
                """, (session_id, p, f"[Page {p}]", now_iso))

        conn.commit()
        return {"status": "selected", "session_id": session_id, "current_page": node["current_page"]}
    finally:
        conn.close()


class PageSaveRequest(BaseModel):
    session_id: int
    page_number: int
    student_notes: str
    is_completed: int


@app.post("/api/workspace/page/save")
def save_workspace_page(data: PageSaveRequest):
    conn = get_db()
    now_iso = datetime.now().isoformat()
    try:
        conn.execute(
            """
            UPDATE assignment_pages 
            SET student_notes = ?, is_completed = ?, updated_at = ?
            WHERE session_id = ? AND page_number = ?
            """,
            (data.student_notes, data.is_completed, now_iso, data.session_id, data.page_number),
        )
        conn.execute(
            """
            UPDATE assignment_sessions 
            SET current_page = ?, last_accessed = ?
            WHERE id = ?
            """,
            (data.page_number, now_iso, data.session_id),
        )

        sess = conn.execute("SELECT node_id FROM assignment_sessions WHERE id = ?", (data.session_id,)).fetchone()
        if sess and sess["node_id"]:
            conn.execute("UPDATE academic_nodes SET current_page = ? WHERE id = ?", (data.page_number, sess["node_id"]))

        conn.commit()
        schedule_db_backup_async(12.0)
        return {"status": "saved", "timestamp": now_iso[:19].replace("T", " ")}
    finally:
        conn.close()


def _register_pdf_on_disk(
    file_disk_path: str,
    title: str,
    subject: str,
    category: Optional[str],
    parent_node_id: Optional[int],
    tg_file_id: Optional[str],
):
    """Register a saved PDF (even 200MB+) using disk-backed streaming PdfReader & fast batch inserts."""
    with open(file_disk_path, "rb") as f_stream:
        reader = PdfReader(f_stream)
        total_pages = len(reader.pages)
        if total_pages == 0:
            raise HTTPException(status_code=400, detail="PDF has 0 pages")

        # Extract text fast for first 20 pages; avoid timeout/OOM on huge 500+ page textbooks
        page_rows_data = []
        now_iso = datetime.now().isoformat()
        for idx in range(1, total_pages + 1):
            if idx <= 20:
                try:
                    txt = reader.pages[idx - 1].extract_text() or f"[Page {idx} — Visual PDF Ready]"
                except Exception:
                    txt = f"[Page {idx} — Visual PDF Ready]"
            else:
                txt = f"[Page {idx} — Visual PDF Ready]"
            page_rows_data.append((idx, txt.strip(), now_iso))

    rel_file_path = os.path.relpath(file_disk_path, os.path.dirname(os.path.abspath(__file__)))
    conn = get_db()
    try:
        node_id = None
        if parent_node_id:
            cur = conn.execute("""
                INSERT INTO academic_nodes (parent_id, title, node_type, code, file_path, total_pages, current_page, order_index, created_at, telegram_file_id)
                VALUES (?, ?, 'document', ?, ?, ?, 1, 0, ?, ?)
            """, (parent_node_id, title.strip(), subject.strip(), rel_file_path, total_pages, now_iso, tg_file_id))
            node_id = cur.lastrowid
        else:
            sub_row = conn.execute("SELECT id FROM academic_nodes WHERE code = ? AND node_type = 'subject'", (subject.strip(),)).fetchone()
            if sub_row:
                cat_choice = category.strip() if category else "Solutions"
                target_row = None
                if cat_choice == "Papers":
                    target_row = conn.execute("SELECT id FROM academic_nodes WHERE parent_id IN (SELECT id FROM academic_nodes WHERE parent_id = ? AND title = 'Assignments') AND title LIKE '%Papers%'", (sub_row["id"],)).fetchone()
                elif cat_choice == "Notes":
                    target_row = conn.execute("SELECT id FROM academic_nodes WHERE parent_id IN (SELECT id FROM academic_nodes WHERE parent_id = ? AND title LIKE '%Study Material%') AND title LIKE '%Lecture Notes%'", (sub_row["id"],)).fetchone()
                elif cat_choice == "PYQs":
                    target_row = conn.execute("SELECT id FROM academic_nodes WHERE parent_id IN (SELECT id FROM academic_nodes WHERE parent_id = ? AND title LIKE '%Study Material%') AND title LIKE '%Question Bank%'", (sub_row["id"],)).fetchone()
                else:
                    target_row = conn.execute("SELECT id FROM academic_nodes WHERE parent_id IN (SELECT id FROM academic_nodes WHERE parent_id = ? AND title = 'Assignments') AND title = 'Solutions'", (sub_row["id"],)).fetchone()

                target_parent = target_row["id"] if target_row else sub_row["id"]
                cur = conn.execute("""
                    INSERT INTO academic_nodes (parent_id, title, node_type, code, file_path, total_pages, current_page, order_index, created_at, telegram_file_id)
                    VALUES (?, ?, 'document', ?, ?, ?, 1, 0, ?, ?)
                """, (target_parent, title.strip(), subject.strip(), rel_file_path, total_pages, now_iso, tg_file_id))
                node_id = cur.lastrowid

        conn.execute("UPDATE assignment_sessions SET is_active = 0")
        cur = conn.execute(
            """
            INSERT INTO assignment_sessions (title, subject, source_type, total_pages, current_page, created_at, last_accessed, is_active, pdf_file_path, node_id, telegram_file_id)
            VALUES (?, ?, 'pdf_upload', ?, 1, ?, ?, 1, ?, ?, ?)
            """,
            (title.strip(), subject.strip(), total_pages, now_iso, now_iso, rel_file_path, node_id, tg_file_id),
        )
        session_id = cur.lastrowid

        conn.executemany(
            """
            INSERT INTO assignment_pages (session_id, page_number, content, student_notes, is_completed, updated_at)
            VALUES (?, ?, ?, '', 0, ?)
            """,
            [(session_id, idx, txt, ts) for idx, txt, ts in page_rows_data],
        )
        conn.commit()
        db_backed_up = False
        if os.getenv("RENDER", "").lower() == "true" and is_telegram_configured():
            db_backed_up = backup_db_to_telegram()
        if not db_backed_up:
            schedule_db_backup_async(2.0)
        return {
            "session_id": session_id,
            "node_id": node_id,
            "total_pages": total_pages,
            "telegram_synced": bool(tg_file_id),
            "db_cloud_backed_up": db_backed_up,
        }
    finally:
        conn.close()


@app.post("/api/workspace/upload-pdf")
async def upload_assignment_pdf(
    title: str = Form(...),
    subject: str = Form(...),
    category: Optional[str] = Form("Solutions"),
    parent_node_id: Optional[int] = Form(None),
    file: UploadFile = File(...),
):
    safe_filename = re.sub(r'[^a-zA-Z0-9_\-\.]', '_', file.filename or "uploaded.pdf")
    timestamp_prefix = datetime.now().strftime("%Y%m%d_%H%M%S")
    stored_filename = f"{timestamp_prefix}_{safe_filename}"
    file_disk_path = os.path.join(UPLOADS_DIR, stored_filename)

    # Stream directly to disk in 1MB buffers (prevents 512MB RAM OOM on large files)
    with open(file_disk_path, "wb") as f:
        while True:
            buf = await file.read(1024 * 1024)
            if not buf:
                break
            f.write(buf)

    tg_file_id = upload_large_file_in_chunks_to_telegram(
        file_disk_path,
        safe_filename,
        caption=f"📘 StudyBuddy Cloud Vault\n📄 {title.strip()} ({subject.strip()})",
    )
    if is_telegram_configured() and not tg_file_id:
        tg_file_id = upload_large_file_in_chunks_to_telegram(
            file_disk_path,
            safe_filename,
            caption=f"📘 StudyBuddy Cloud Vault\n📄 {title.strip()} ({subject.strip()})",
        )
    return _register_pdf_on_disk(file_disk_path, title, subject, category, parent_node_id, tg_file_id)


@app.post("/api/workspace/upload-chunk")
async def upload_pdf_chunk_api(
    upload_id: str = Form(...),
    chunk_index: int = Form(...),
    total_chunks: int = Form(...),
    filename: str = Form(...),
    title: str = Form(""),
    subject: str = Form("ACADEMIC"),
    chunk: UploadFile = File(...),
):
    safe_id = re.sub(r'[^a-zA-Z0-9_\-]', '', upload_id)
    if not safe_id or chunk_index < 0 or total_chunks <= 0 or chunk_index >= total_chunks:
        raise HTTPException(status_code=400, detail="Invalid chunk parameters")
    part_path = os.path.join(UPLOADS_DIR, f"tmp_{safe_id}_{chunk_index}.part")

    chunk_bytes = await chunk.read()
    # Write each chunk to its own file so mobile retries are 100% idempotent (never corrupts/duplicates bytes)
    with open(part_path, "wb") as f:
        f.write(chunk_bytes)

    safe_name = re.sub(r'[^a-zA-Z0-9_\-\.]', '_', filename or "uploaded.pdf")
    part_name = f"{safe_name}.part{chunk_index + 1}of{total_chunks}"
    cap = f"📘 StudyBuddy Vault: {title or safe_name} ({subject}) [Part {chunk_index + 1}/{total_chunks}]"
    chunk_tg_id = None
    if is_telegram_configured():
        chunk_tg_id = upload_pdf_to_telegram(chunk_bytes, part_name, cap)
        if not chunk_tg_id:
            chunk_tg_id = upload_pdf_to_telegram(chunk_bytes, part_name, cap)
        if not chunk_tg_id:
            raise HTTPException(status_code=502, detail=f"Telegram cloud upload failed on chunk {chunk_index + 1}; please retry")
    return {"status": "ok", "chunk_index": chunk_index, "telegram_chunk_id": chunk_tg_id}


@app.post("/api/workspace/upload-finalize")
def finalize_chunked_pdf_upload_api(data: dict):
    upload_id = re.sub(r'[^a-zA-Z0-9_\-]', '', str(data.get("upload_id", "")))
    if not upload_id:
        raise HTTPException(status_code=400, detail="Invalid upload_id")

    total_chunks = data.get("total_chunks")
    if isinstance(total_chunks, int) and total_chunks > 0:
        part_indices = list(range(total_chunks))
    else:
        # Backward compatibility if total_chunks omitted
        part_indices = []
        idx = 0
        while os.path.exists(os.path.join(UPLOADS_DIR, f"tmp_{upload_id}_{idx}.part")):
            part_indices.append(idx)
            idx += 1

    if not part_indices:
        legacy_tmp = os.path.join(UPLOADS_DIR, f"tmp_{upload_id}.pdf")
        if not os.path.exists(legacy_tmp):
            raise HTTPException(status_code=404, detail="Uploaded chunks not found")

    filename = data.get("filename", "uploaded.pdf")
    safe_filename = re.sub(r'[^a-zA-Z0-9_\-\.]', '_', filename)
    timestamp_prefix = datetime.now().strftime("%Y%m%d_%H%M%S")
    final_path = os.path.join(UPLOADS_DIR, f"{timestamp_prefix}_{safe_filename}")

    if part_indices:
        missing = [i for i in part_indices if not os.path.exists(os.path.join(UPLOADS_DIR, f"tmp_{upload_id}_{i}.part"))]
        if missing:
            raise HTTPException(status_code=400, detail=f"Missing uploaded chunk(s): {missing}")
        with open(final_path, "wb") as out_fp:
            for i in part_indices:
                p_path = os.path.join(UPLOADS_DIR, f"tmp_{upload_id}_{i}.part")
                with open(p_path, "rb") as in_fp:
                    while True:
                        buf = in_fp.read(1024 * 1024)
                        if not buf:
                            break
                        out_fp.write(buf)
                try:
                    os.remove(p_path)
                except Exception:
                    pass
    else:
        os.replace(os.path.join(UPLOADS_DIR, f"tmp_{upload_id}.pdf"), final_path)

    chunk_tg_ids = [cid for cid in (data.get("chunk_tg_ids") or []) if cid]
    tg_file_id_str = None
    if len(chunk_tg_ids) == 1:
        tg_file_id_str = chunk_tg_ids[0]
    elif len(chunk_tg_ids) > 1:
        tg_file_id_str = json.dumps({"chunks": chunk_tg_ids})

    title = (data.get("title") or safe_filename.rsplit(".", 1)[0]).strip()
    subject = (data.get("subject") or "PCE").strip()
    category = data.get("category", "Solutions")
    parent_node_id = data.get("parent_node_id")
    if parent_node_id is not None and str(parent_node_id).isdigit():
        parent_node_id = int(parent_node_id)
    else:
        parent_node_id = None

    return _register_pdf_on_disk(final_path, title, subject, category, parent_node_id, tg_file_id_str)


@app.post("/api/workspace/create-text")
def create_assignment_text(data: dict):
    title = data["title"].strip()
    subject = data["subject"].strip()
    raw_text = data["text"]
    now_iso = datetime.now().isoformat()

    chunks = [c.strip() for c in re.split(r'<!--\s*pagebreak\s*-->|\\newpage|(?:\r?\n){3,}', raw_text) if c.strip()]
    if not chunks:
        # 400 word chunks
        paragraphs = raw_text.split("\n\n")
        chunks, cur_chunk, cur_words = [], [], 0
        for p in paragraphs:
            pw = len(p.split())
            if cur_words + pw > 400 and cur_chunk:
                chunks.append("\n\n".join(cur_chunk))
                cur_chunk, cur_words = [p], pw
            else:
                cur_chunk.append(p)
                cur_words += pw
        if cur_chunk:
            chunks.append("\n\n".join(cur_chunk))

    if not chunks:
        chunks = [raw_text or "[Blank Assignment Page]"]

    total_pages = len(chunks)
    conn = get_db()
    try:
        conn.execute("UPDATE assignment_sessions SET is_active = 0")
        cur = conn.execute(
            """
            INSERT INTO assignment_sessions (title, subject, source_type, total_pages, current_page, created_at, last_accessed, is_active)
            VALUES (?, ?, 'text_chunked', ?, 1, ?, ?, 1)
            """,
            (title, subject, total_pages, now_iso, now_iso),
        )
        session_id = cur.lastrowid
        for idx, c in enumerate(chunks, start=1):
            conn.execute(
                """
                INSERT INTO assignment_pages (session_id, page_number, content, student_notes, is_completed, updated_at)
                VALUES (?, ?, ?, '', 0, ?)
                """,
                (session_id, idx, c, now_iso),
            )
        conn.commit()
        return {"session_id": session_id, "total_pages": total_pages}
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# API Endpoints: Focus Studio & Study Minutes
# -----------------------------------------------------------------------------
@app.get("/api/focus/stats")
def get_focus_stats_api():
    conn = get_db()
    try:
        today_str = date.today().isoformat()
        row_today = conn.execute(
            "SELECT SUM(duration_mins) as total FROM focus_sessions WHERE session_date = ?",
            (today_str,),
        ).fetchone()
        today_mins = row_today["total"] if row_today and row_today["total"] else 0

        rows_days = conn.execute("SELECT DISTINCT session_date FROM focus_sessions ORDER BY session_date DESC").fetchall()
        streak = len(rows_days)
        return {"today_mins": today_mins, "streak": max(1, streak)}
    finally:
        conn.close()


@app.post("/api/focus/log")
def log_focus_api(data: dict):
    conn = get_db()
    try:
        now_iso = datetime.now().isoformat()
        today_str = date.today().isoformat()
        conn.execute(
            "INSERT INTO focus_sessions (session_date, duration_mins, mode, completed_at) VALUES (?, ?, ?, ?)",
            (today_str, data["duration_mins"], data.get("mode", "Deep Work"), now_iso),
        )
        conn.commit()
        return {"status": "logged"}
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# API Endpoints: Gemini AI Screenshot Doubt Solver (Hinglish Engineering Tutor)
# -----------------------------------------------------------------------------
@app.post("/api/ai/solve-screenshot")
def solve_screenshot_api(data: dict):
    image_data = data.get("image_base64", "").strip()
    user_prompt = data.get("prompt", "").strip()
    subject = data.get("subject", "").strip()

    if not image_data:
        raise HTTPException(status_code=400, detail="No screenshot image provided")

    client = get_gemini_client()
    if not client:
        raise HTTPException(status_code=400, detail="Gemini API Key missing. Please set your key in Settings.")

    try:
        # Strip data URL prefix if present (e.g. data:image/png;base64,...)
        if "," in image_data:
            image_data = image_data.split(",", 1)[1]

        raw_bytes = base64.b64decode(image_data)

        # Detect mime type from magic bytes
        mime_type = "image/png"
        if raw_bytes.startswith(b'\xff\xd8\xff'):
            mime_type = "image/jpeg"
        elif raw_bytes.startswith(b'GIF8'):
            mime_type = "image/gif"
        elif raw_bytes.startswith(b'RIFF') and b'WEBP' in raw_bytes[:12]:
            mime_type = "image/webp"

        from google.genai import types
        img_part = types.Part.from_bytes(data=raw_bytes, mime_type=mime_type)

        system_instruction = f"""
You are an expert Indian engineering professor and personal study buddy for university engineering students (GTU / Indian engineering curriculum).
The student has captured a screenshot from their exam question paper, textbook, assignment, or notes.
Subject: {subject if subject else "Engineering Studies"}.

CRITICAL SYSTEM INSTRUCTIONS (MUST COMPLY):
1. PRIMARY LANGUAGE - 100% HINGLISH:
   - You MUST write the entire explanation in natural, friendly, conversational **HINGLISH** (Hindi in Roman English script, mixed with standard English technical terms).
   - Examples of proper tone:
     * "Dekho bhai, is question me sabse main concept yeh hai ki..."
     * "Step 1 me aapko pehle formula likhna hoga taki examiner full marks de..."
     * "Is derivation me dhyaan rakhna ki yahan aksar students galti karte hain..."
   - Do NOT write in pure Hindi Devanagari script.
   - Do NOT write in formal textbook dry English. Keep it lively, motivating, and easy to understand.

2. COMPREHENSIVE STEP-BY-STEP BREAKDOWN:
   - 📌 **Question / Problem Summary**: 2 sentences me batao sawal kya puch raha hai.
   - 🔍 **Detailed Step-by-Step Solution / Derivation**: Har ek step ko calculate karke aur formula derive karke dikhao. Agar theory hai, to bullet points me point-to-point answer do.
   - 💡 **Simple Real-World Intuition**: 'Kyu aur kaise' samajhao aasan bhasha me.
   - 🏆 **GTU / Exam Scoring Tips**: Marks distribution aur exam me presentation kaise karni hai wo batao.

3. RICH FORMATTING:
   - Use clear markdown headers (###), bold text for key terms, bullet points, and code blocks for code.
   - For mathematical equations, use standard LaTeX ($...$ or $$...$$).
"""

        query_text = user_prompt if user_prompt else "Is screenshot ke sawal ko step-by-step detail me solve karo aur Hinglish me achhe se explain karo."
        full_content = f"{system_instruction}\n\nStudent Doubt / Description:\n{query_text}"

        resp = generate_gemini_content_with_fallback(
            client=client,
            contents=[img_part, full_content]
        )
        return {
            "status": "success",
            "answer": resp.text
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Gemini AI processing error: {str(e)}")


# -----------------------------------------------------------------------------
# API Endpoints: 4K AI Page Enhancer (Super-Resolution & Gemini Document Cleaner)
# -----------------------------------------------------------------------------
@app.post("/api/pdf/enhance-page")
def enhance_pdf_page_api(data: dict):
    image_data = data.get("image_base64", "").strip()
    page_number = int(data.get("page_number", 1))
    subject = data.get("subject", "").strip()

    if not image_data:
        raise HTTPException(status_code=400, detail="No page image provided")

    try:
        # Strip data URL prefix if present
        if "," in image_data:
            image_data = image_data.split(",", 1)[1]

        raw_bytes = base64.b64decode(image_data)

        # 1. High-Performance Pillow 4K Enhancement
        import io
        from PIL import Image, ImageEnhance, ImageFilter
        pil_img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
        w, h = pil_img.size

        # High-quality Lanczos upscale to 4K resolution (max dimension ~3200-3840px)
        max_dim = max(w, h)
        if max_dim < 3000:
            scale = 3200 / max_dim
            pil_img = pil_img.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
            w, h = pil_img.size

        # Document de-haze, background whitening and tone expansion
        corners = [
            pil_img.getpixel((10, 10)),
            pil_img.getpixel((w - 10, 10)),
            pil_img.getpixel((10, h - 10)),
            pil_img.getpixel((w - 10, h - 10))
        ]
        avg_corner_lum = sum((r * 0.299 + g * 0.587 + b * 0.114) for r, g, b in corners) / len(corners)

        lut = []
        if avg_corner_lum > 120:
            # Standard light/scanned paper document: whiten gray paper & darken faded ink
            for i in range(256):
                if i > 210:
                    lut.append(255) # Clean paper white
                elif i < 75:
                    lut.append(max(0, int(i * 0.70))) # Deep rich ink
                else:
                    lut.append(int(255 * ((i - 75) / (210 - 75))))
        else:
            # Dark / inverted document: deepen dark background & brighten white text
            for i in range(256):
                if i < 45:
                    lut.append(0)
                elif i > 180:
                    lut.append(255)
                else:
                    lut.append(int(255 * ((i - 45) / (180 - 45))))

        r, g, b = pil_img.split()
        r = r.point(lut)
        g = g.point(lut)
        b = b.point(lut)
        cleaned = Image.merge("RGB", (r, g, b))

        # Sharpness & unsharp mask for razor-sharp stroke contours
        sharp = ImageEnhance.Sharpness(cleaned).enhance(1.8)
        unsharp = sharp.filter(ImageFilter.UnsharpMask(radius=2, percent=160, threshold=2))

        # Save to outputs cache
        os.makedirs("outputs/enhanced_pages", exist_ok=True)
        cached_path = f"outputs/enhanced_pages/page_{page_number}.jpg"
        unsharp.save(cached_path, format="JPEG", quality=92, optimize=True)

        buf = io.BytesIO()
        unsharp.save(buf, format="JPEG", quality=92, optimize=True)
        enhanced_bytes = buf.getvalue()
        enhanced_b64 = "data:image/jpeg;base64," + base64.b64encode(enhanced_bytes).decode("ascii")

        # 2. Intelligent Gemini Vision AI Document Transcription & Clarification
        gemini_transcription = ""
        client = get_gemini_client()
        if client:
            try:
                from google.genai import types
                # Optimize image dimension for Gemini Vision (<4s response time, 75% fewer tokens)
                gw, gh = unsharp.size
                gscale = min(1.0, 1400 / max(gw, gh))
                gemini_thumb = unsharp.resize((int(gw * gscale), int(gh * gscale)), Image.Resampling.LANCZOS)
                gbuf = io.BytesIO()
                gemini_thumb.save(gbuf, format="JPEG", quality=88)
                img_part = types.Part.from_bytes(data=gbuf.getvalue(), mime_type="image/jpeg")

                prompt = f"""You are an expert academic document transcriber and cleaner for university engineering students (GTU / Indian engineering curriculum).
Subject: {subject if subject else 'Engineering Studies'}. Page Number: {page_number}.

The student has uploaded a scanned page from their engineering textbook, assignment, or question paper that was poorly scanned, blurry, or low contrast.
TASK:
1. Provide a 100% clean, exact, structured transcription of this page in Markdown.
2. Format every section, question number, marks (e.g. [3 Marks], [7 Marks]), and bullet point cleanly.
3. For ALL mathematical equations, derivations, and formulas, format them in standard LaTeX ($...$ or $$...$$).
4. If any text, diagram label, or handwriting was faint or smudged in the scan, reconstruct the mathematically/technically correct text so the student can copy and write their hard-copy assignment with zero doubts.
5. End with a 2-line "📌 Key Formulas / Concepts on this Page" summary."""

                resp = generate_gemini_content_with_fallback(
                    client=client,
                    contents=[img_part, prompt]
                )
                gemini_transcription = resp.text
            except Exception as e:
                gemini_transcription = f"*(Gemini transcription note: {str(e)[:100]}. Enhanced 4K visual document is ready.)*"

        return {
            "status": "success",
            "page_number": page_number,
            "enhanced_image_base64": enhanced_b64,
            "transcription": gemini_transcription,
            "resolution": f"{unsharp.width}x{unsharp.height}"
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Page enhancement error: {str(e)}")


# -----------------------------------------------------------------------------
# API Endpoints: Formula Lab (KaTeX)
# -----------------------------------------------------------------------------
@app.post("/api/formula/explain")
def explain_formula_api(data: dict):
    latex_code = data.get("latex", "")
    client = get_gemini_client()
    if not client:
        return {"explanation": "Gemini API key is required to explain mathematical formulas."}
    try:
        prompt = f"""You are an engineering mathematics professor.
Analyze this formula:
{latex_code}

Break it down in clean Markdown:
1. **Physical Law / Behavior**: What does it calculate?
2. **Variable Definitions & Units**: Bullet list of each symbol and its SI unit.
3. **Engineering Use Case**: Where is it tested in university exams?"""
        resp = generate_gemini_content_with_fallback(client=client, contents=prompt)
        return {"explanation": resp.text}
    except Exception as e:
        return {"explanation": f"Failed to generate explanation: {e}"}


# -----------------------------------------------------------------------------
# API Endpoints: Assignment Generator & PPT Maker
# -----------------------------------------------------------------------------
@app.post("/api/assignment/generate")
def generate_assignment_api(data: dict):
    topic = data.get("topic", "")
    tone = data.get("tone", "Formal Academic")
    word_count = data.get("word_count", "1000 words")
    lang = data.get("language", "English")

    client = get_gemini_client()
    if not client:
        raise HTTPException(status_code=400, detail="Gemini API Key missing")

    prompt = f"""You are an academic writer. Write a comprehensive university assignment on: {topic}
Tone: {tone}
Length: ~{word_count}
Language: {lang}

Format with Title, Introduction, Detailed Body sections with headings/subheadings, Conclusion, and Academic References."""

    resp = generate_gemini_content_with_fallback(client=client, contents=prompt)
    return {"content": resp.text}


@app.post("/api/presentation/generate")
def generate_presentation_api(data: dict):
    topic = data.get("topic", "")
    num_slides = int(data.get("num_slides", 6))
    client = get_gemini_client()
    if not client:
        raise HTTPException(status_code=400, detail="Gemini API Key missing")

    prompt = f"""Generate a presentation outline on: {topic}
Number of slides: {num_slides}
Respond ONLY in valid JSON:
{{
  "title": "{topic}",
  "slides": [
    {{"title": "Slide Title", "bullet_points": ["Point 1", "Point 2", "Point 3"], "speaker_notes": "Note text"}}
  ]
}}"""
    resp = generate_gemini_content_with_fallback(client=client, contents=prompt)
    raw = resp.text.strip()
    match = re.search(r'\{.*\}', raw, re.DOTALL)
    if not match:
        raise HTTPException(status_code=500, detail="Failed to parse slide structure")

    slide_data = json.loads(match.group(0))

    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)

    # Title slide
    title_slide = prs.slides.add_slide(prs.slide_layouts[6])
    tb = title_slide.shapes.add_textbox(Inches(1), Inches(2.5), Inches(11.333), Inches(2))
    p = tb.text_frame.paragraphs[0]
    p.text = slide_data.get("title", topic)
    p.font.size = Pt(40)
    p.font.bold = True
    p.font.color.rgb = RGBColor(0x1E, 0x88, 0xE5)
    p.alignment = PP_ALIGN.CENTER

    # Content slides
    for s in slide_data.get("slides", []):
        slide = prs.slides.add_slide(prs.slide_layouts[6])
        # Title
        t_box = slide.shapes.add_textbox(Inches(1), Inches(0.8), Inches(11.333), Inches(1))
        tp = t_box.text_frame.paragraphs[0]
        tp.text = s.get("title", "")
        tp.font.size = Pt(28)
        tp.font.bold = True
        tp.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)

        # Content
        c_box = slide.shapes.add_textbox(Inches(1), Inches(2.2), Inches(11.333), Inches(4.5))
        tf = c_box.text_frame
        for pt in s.get("bullet_points", []):
            bp = tf.add_paragraph()
            bp.text = f"• {pt}"
            bp.font.size = Pt(18)
            bp.space_before = Pt(12)

    filename = f"presentation_{datetime.now().strftime('%Y%m%d_%H%M%S')}.pptx"
    out_path = os.path.join(OUTPUTS_DIR, filename)
    prs.save(out_path)

    return {"download_url": f"/api/download/{filename}", "filename": filename}


@app.get("/api/download/{filename}")
def download_file(filename: str):
    path = os.path.join(OUTPUTS_DIR, filename)
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(path, filename=filename)


# -----------------------------------------------------------------------------
# API Endpoints: Deadlines & Tasks
# -----------------------------------------------------------------------------
@app.get("/api/tasks")
def get_tasks_api():
    conn = get_db()
    try:
        rows = conn.execute("SELECT * FROM tasks ORDER BY due_date ASC").fetchall()
        return {"tasks": [dict(r) for r in rows]}
    finally:
        conn.close()


@app.post("/api/tasks")
def add_task_api(data: dict):
    conn = get_db()
    try:
        conn.execute(
            """
            INSERT INTO tasks (title, subject, task_type, due_date, priority, status, created_at, notes)
            VALUES (?, ?, ?, ?, ?, 'Not Started', ?, ?)
            """,
            (
                data["title"].strip(),
                data["subject"].strip(),
                data.get("task_type", "Assignment"),
                data["due_date"],
                data.get("priority", "Medium"),
                datetime.now().isoformat(),
                data.get("notes", ""),
            ),
        )
        conn.commit()
        return {"status": "created"}
    finally:
        conn.close()


@app.post("/api/tasks/{task_id}/status")
def update_task_status_api(task_id: int, data: dict):
    conn = get_db()
    try:
        conn.execute("UPDATE tasks SET status = ? WHERE id = ?", (data["status"], task_id))
        conn.commit()
        return {"status": "updated"}
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# API Endpoints: Telegram Unlimited Cloud Storage Vault
# -----------------------------------------------------------------------------
_cached_bot_info = {}


@app.get("/api/telegram/status")
def get_telegram_status_api():
    token, chat_id = _tg_creds()
    configured = bool(token and chat_id)
    bot_info = _cached_bot_info.get(token) if token else None
    if token and bot_info is None:
        try:
            r = _http.get(f"https://api.telegram.org/bot{token}/getMe", timeout=5).json()
            if r.get("ok"):
                bot_info = {
                    "username": r["result"].get("username"),
                    "first_name": r["result"].get("first_name"),
                }
                _cached_bot_info[token] = bot_info
        except Exception:
            pass

    conn = get_db()
    try:
        total_synced = conn.execute("SELECT COUNT(*) FROM academic_nodes WHERE telegram_file_id IS NOT NULL AND telegram_file_id != '';").fetchone()[0]
        total_docs = conn.execute("SELECT COUNT(*) FROM academic_nodes WHERE node_type = 'document' AND file_path IS NOT NULL AND file_path != '';").fetchone()[0]
    finally:
        conn.close()

    return {
        "configured": configured,
        "bot_info": bot_info,
        "chat_id_masked": f"...{chat_id[-5:]}" if len(chat_id) > 5 else chat_id,
        "total_synced": total_synced,
        "total_docs": total_docs,
    }


@app.post("/api/telegram/detect-channel")
def detect_telegram_channel_api(data: dict):
    bot_token = data.get("bot_token", "").strip()
    if not bot_token:
        raise HTTPException(status_code=400, detail="Please paste your Bot Token first.")
    try:
        resp = requests.get(f"https://api.telegram.org/bot{bot_token}/getUpdates?limit=25", timeout=8).json()
        if not resp.get("ok"):
            raise HTTPException(status_code=400, detail=f"Invalid Bot Token: {resp.get('description', 'Error')}")

        found_chats = {}
        for upd in resp.get("result", []):
            for key in ("channel_post", "edited_channel_post", "my_chat_member", "message"):
                obj = upd.get(key)
                if obj and obj.get("chat"):
                    c = obj["chat"]
                    cid = str(c["id"])
                    if cid not in found_chats:
                        found_chats[cid] = {
                            "chat_id": cid,
                            "title": c.get("title") or c.get("username") or c.get("first_name") or "Channel",
                            "type": c.get("type", "channel"),
                        }
        return {"channels": list(found_chats.values())}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to query Telegram updates: {str(e)}")


@app.post("/api/telegram/configure")
def configure_telegram_api(data: dict):
    global TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
    bot_token = data.get("bot_token", "").strip()
    chat_id = data.get("chat_id", "").strip()

    if not bot_token or not chat_id:
        raise HTTPException(status_code=400, detail="Bot Token and Channel Chat ID are both required.")

    try:
        r = requests.get(f"https://api.telegram.org/bot{bot_token}/getMe", timeout=6).json()
        if not r.get("ok"):
            raise HTTPException(status_code=400, detail=f"Invalid Bot Token: {r.get('description', 'Unauthorized')}")
        bot_username = r["result"].get("username", "StudyBuddyBot")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to verify Bot Token: {str(e)}")

    try:
        t_msg = requests.post(
            f"https://api.telegram.org/bot{bot_token}/sendMessage",
            json={
                "chat_id": chat_id,
                "text": f"🚀 StudyBuddy Unlimited Cloud Vault Connected!\n🤖 Bot: @{bot_username}\n☁️ All your PDFs & Study Material will be safely backed up here.",
            },
            timeout=8,
        ).json()
        if not t_msg.get("ok"):
            raise HTTPException(
                status_code=400,
                detail=f"Cannot send to Chat ID ({t_msg.get('description', 'Access denied')}). Ensure the Bot is added as an Administrator in your channel!",
            )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to send test message to channel: {str(e)}")

    TELEGRAM_BOT_TOKEN = bot_token
    TELEGRAM_CHAT_ID = chat_id
    os.environ["TELEGRAM_BOT_TOKEN"] = bot_token
    os.environ["TELEGRAM_CHAT_ID"] = chat_id

    try:
        env_lines = []
        if os.path.exists(ENV_FILE):
            with open(ENV_FILE, "r", encoding="utf-8") as f:
                env_lines = f.readlines()

        updated_token = False
        updated_chat = False
        new_lines = []
        for line in env_lines:
            if line.startswith("TELEGRAM_BOT_TOKEN="):
                new_lines.append(f"TELEGRAM_BOT_TOKEN={bot_token}\n")
                updated_token = True
            elif line.startswith("TELEGRAM_CHAT_ID="):
                new_lines.append(f"TELEGRAM_CHAT_ID={chat_id}\n")
                updated_chat = True
            else:
                new_lines.append(line)
        if not updated_token:
            new_lines.append(f"\nTELEGRAM_BOT_TOKEN={bot_token}\n")
        if not updated_chat:
            new_lines.append(f"TELEGRAM_CHAT_ID={chat_id}\n")

        with open(ENV_FILE, "w", encoding="utf-8") as f:
            f.writelines(new_lines)
    except Exception as err:
        print("Warning: could not write Telegram creds to .env:", err)

    return {
        "status": "success",
        "bot_username": bot_username,
        "message": f"Connected to @{bot_username} and Channel {chat_id}!",
    }


@app.post("/api/telegram/sync-all")
def sync_all_pdfs_to_telegram_api():
    if not is_telegram_configured():
        raise HTTPException(status_code=400, detail="Telegram Cloud Vault is not configured yet.")

    conn = get_db()
    synced_count = 0
    try:
        nodes = conn.execute("SELECT id, title, code, file_path, telegram_file_id FROM academic_nodes WHERE node_type = 'document';").fetchall()
        for node in nodes:
            if node["telegram_file_id"]:
                continue
            file_path = node["file_path"]
            if not file_path:
                continue
            full_path = file_path if os.path.isabs(file_path) else os.path.join(os.path.dirname(os.path.abspath(__file__)), file_path)
            if not os.path.exists(full_path):
                continue
            filename = os.path.basename(full_path)
            caption = f"📘 StudyBuddy Auto-Backup\n📄 {node['title']} ({node['code'] or 'Academic'})"
            tg_id = upload_large_file_in_chunks_to_telegram(full_path, filename, caption)
            if tg_id:
                conn.execute("UPDATE academic_nodes SET telegram_file_id = ? WHERE id = ?", (tg_id, node["id"]))
                conn.execute("UPDATE assignment_sessions SET telegram_file_id = ? WHERE node_id = ?", (tg_id, node["id"]))
                synced_count += 1
        conn.commit()
        schedule_db_backup_async(2.0)
    finally:
        conn.close()

    return {"status": "success", "synced_count": synced_count}


@app.post("/api/telegram/backup-db")
def manual_backup_db_to_telegram_api():
    if not is_telegram_configured():
        raise HTTPException(status_code=400, detail="Telegram Cloud Vault is not configured.")
    ok = backup_db_to_telegram()
    if not ok:
        raise HTTPException(status_code=500, detail="Failed to pin database snapshot to Telegram channel.")
    return {"status": "success", "message": "Database snapshot pinned to your Telegram channel!"}


@app.post("/api/telegram/restore-db")
def manual_restore_db_from_telegram_api():
    if not is_telegram_configured():
        raise HTTPException(status_code=400, detail="Telegram Cloud Vault is not configured.")
    ok, msg = _download_pinned_db_from_telegram()
    if not ok:
        raise HTTPException(status_code=500, detail=f"Cloud restore failed: {msg}")
    return {"status": "success", "message": msg}


@app.get("/health")
@app.get("/ping")
def health_check():
    db_ok = True
    doc_count = 0
    ps_doc_count = 0
    try:
        conn = get_db()
        conn.execute("SELECT 1;").fetchone()
        doc_count = conn.execute("SELECT COUNT(*) FROM academic_nodes WHERE node_type = 'document';").fetchone()[0]
        ps_doc_count = conn.execute("SELECT COUNT(*) FROM academic_nodes WHERE node_type = 'document' AND code = 'P&S';").fetchone()[0]
        conn.close()
    except Exception:
        db_ok = False
    return {
        "status": "awake",
        "service": "StudyBuddy AOS",
        "db_ok": db_ok,
        "doc_count": doc_count,
        "ps_doc_count": ps_doc_count,
        "telegram_vault": is_telegram_configured(),
        "uptime_seconds": int(time.time() - SERVER_START_TIME),
        "time": datetime.now(IST).isoformat(),
    }


# Mount Static Frontend
STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
os.makedirs(STATIC_DIR, exist_ok=True)
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run("server:app", host="0.0.0.0", port=port, reload=False)
