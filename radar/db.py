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
    rows = _req("GET", "settings?id=eq.1&select=config,min_alert_score")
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
