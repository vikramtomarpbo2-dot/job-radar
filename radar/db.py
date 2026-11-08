"""Supabase storage for the pipeline (REST API, service key). Inactive when env vars are missing."""
import logging
import os

import requests

log = logging.getLogger("radar")
TIMEOUT = 30


def enabled() -> bool:
    return bool(os.getenv("SUPABASE_URL") and os.getenv("SUPABASE_SERVICE_KEY"))


def _headers(extra=None):
    key = os.getenv("SUPABASE_SERVICE_KEY", "")
    h = {"apikey": key, "Content-Type": "application/json"}
    if key.startswith("eyJ"):  # legacy JWT service_role key
        h["Authorization"] = f"Bearer {key}"
    if extra:
        h.update(extra)
    return h


def _url(path):
    return os.getenv("SUPABASE_URL", "").rstrip("/") + "/rest/v1/" + path


def _req(method, path, **kw):
    try:
        r = requests.request(method, _url(path), headers=_headers(kw.pop("headers", None)), timeout=TIMEOUT, **kw)
    except requests.RequestException as ex:
        raise RuntimeError(f"Supabase network error ({type(ex).__name__})") from None
    if r.status_code >= 300:
        raise RuntimeError(f"Supabase {method} {path.split('?')[0]} failed: HTTP {r.status_code} {r.text[:200]}")
    return r.json() if r.text else None


def get_settings():
    rows = _req("GET", "settings?id=eq.1&select=config,min_alert_score,apply_mode")
    return rows[0] if rows else None


def get_profile() -> dict:
    rows = _req("GET", "profile?id=eq.1&select=full_name,headline,location,summary,skills,experience_years,cv_text")
    return rows[0] if rows else {}


def existing_keys(keys) -> set:
    found = set()
    keys = list(keys)
    for i in range(0, len(keys), 150):
        chunk = ",".join(keys[i:i + 150])
        for row in _req("GET", f"jobs?select=key&key=in.({chunk})") or []:
            found.add(row["key"])
    return found


def insert_jobs(rows):
    for i in range(0, len(rows), 200):
        _req("POST", "jobs?on_conflict=key", json=rows[i:i + 200],
             headers={"Prefer": "return=minimal,resolution=ignore-duplicates"})


def log_run(row):
    try:
        _req("POST", "runs", json=row, headers={"Prefer": "return=minimal"})
    except RuntimeError as ex:
        log.warning("Could not log run: %s", ex)


def rpc(name, args):
    return _req("POST", f"rpc/{name}", json=args)


def iso(dt_obj):
    return dt_obj.strftime("%Y-%m-%dT%H:%M:%SZ")


def get_watchlist():
    return _req("GET", "watchlist?select=id,company,ats,slug") or []


def update_watchlist(wid, fields):
    try:
        _req("PATCH", f"watchlist?id=eq.{wid}", json=fields, headers={"Prefer": "return=minimal"})
    except RuntimeError as ex:
        log.warning("Watchlist update failed: %s", ex)


def hide_stale(before_iso):
    """Hides postings nobody acted on once they're older than the cutoff."""
    rows = _req("PATCH", f"jobs?status=eq.new&found_at=lt.{before_iso}&select=id",
                json={"status": "hidden"}, headers={"Prefer": "return=representation"}) or []
    return len(rows)


def due_followups(before_iso):
    return _req("GET", f"jobs?select=id,title,company,applied_at,emails&status=eq.applied"
                       f"&applied_at=lt.{before_iso}&reminded_at=is.null&order=applied_at.asc&limit=10") or []


def mark_reminded(ids, now_iso):
    if ids:
        _req("PATCH", f"jobs?id=in.({','.join(ids)})", json={"reminded_at": now_iso}, headers={"Prefer": "return=minimal"})


def interviews_between(start_iso, end_iso):
    return _req("GET", f"jobs?select=id,title,company,interview_at,interview_note"
                       f"&interview_at=gte.{start_iso}&interview_at=lt.{end_iso}&order=interview_at.asc") or []


def count(query):
    """Exact row count for a jobs filter, e.g. 'found_at=gte.2026-01-01'."""
    try:
        r = requests.get(_url(f"jobs?select=id&{query}"), timeout=TIMEOUT,
                         headers=_headers({"Prefer": "count=exact", "Range": "0-0"}))
        return int(r.headers.get("content-range", "*/0").split("/")[-1] or 0)
    except (requests.RequestException, ValueError):
        return 0


def rows(query):
    return _req("GET", query) or []


def post(path, body, prefer="return=minimal"):
    return _req("POST", path, json=body, headers={"Prefer": prefer})


def patch(path, body):
    return _req("PATCH", path, json=body, headers={"Prefer": "return=minimal"})


def download(bucket, path):
    """File bytes from Supabase Storage (service key), or None."""
    from urllib.parse import quote
    url = os.getenv("SUPABASE_URL", "").rstrip("/") + f"/storage/v1/object/{bucket}/{quote(path)}"
    try:
        r = requests.get(url, headers=_headers(), timeout=60)
    except requests.RequestException:
        return None
    return r.content if r.status_code == 200 else None
