"""The app's database for the pipeline. Two backends, picked by environment:

- Amplify (AWS): AMPLIFY_BACKEND_URL. Requests to its Data API (PostgREST-compatible) are signed with the task's AWS
  credentials (SigV4, signing name "amplifygen3"), which makes them service_role. CV files come from S3 (CV_BUCKET).
- Supabase: SUPABASE_URL + SUPABASE_SERVICE_KEY (the old setup).

Inactive when neither is set.
"""
import json
import logging
import os
import re
import time
from urllib.parse import quote

import requests

log = logging.getLogger("radar")
TIMEOUT = 30
MAX_BODY = 400_000  # signed Data API bodies must stay under 1 MiB; smaller batches also avoid 503s under load
MAX_QUERY = 1700  # AWS's managed firewall in front of Amplify refuses query strings over 2 KB (HTTP 403)
_IN_LIST = re.compile(r"(?:^|(?<=&))([^=&]+)=in\.\(((?:[^()\"]|\"[^\"]*\")*)\)")


def _amplify() -> str:
    return os.getenv("AMPLIFY_BACKEND_URL", "").rstrip("/")


def enabled() -> bool:
    return bool(_amplify() or (os.getenv("SUPABASE_URL") and os.getenv("SUPABASE_SERVICE_KEY")))


def backend_name() -> str:
    return "Amplify" if _amplify() else "Supabase"


def _headers(extra=None):
    h = {"Content-Type": "application/json"}
    if not _amplify():
        key = os.getenv("SUPABASE_SERVICE_KEY", "")
        h["apikey"] = key
        if key.startswith("eyJ"):  # legacy JWT service_role key
            h["Authorization"] = f"Bearer {key}"
    if extra:
        h.update(extra)
    return h


_AMP, _HASH = "\ue000", "\ue001"  # stand-ins for & and # inside a value, put there by lit()


def lit(value) -> str:
    """A value that comes from outside (a Message-ID, an address, a device's endpoint), safe to put in a filter:
    f"replies?id=eq.{lit(mid)}". Without it an & in the value would start a second filter. Don't quote() it as well."""
    return re.sub(r"[\x00-\x1f\x7f]", "", str(value)).replace("&", _AMP).replace("#", _HASH)


def _encode_query(query: str) -> str:
    """PostgREST filters percent-encoded the way SigV4 expects (everything but unreserved characters)."""
    if not query:
        return ""
    parts = []
    for pair in re.split(r'&(?=(?:[^"]*"[^"]*")*[^"]*$)', query):  # an & inside "quotes" belongs to the value (a web address)
        k, sep, v = pair.partition("=")
        parts.append(quote(k, safe="-_.~") + (("=" + quote(v, safe="-_.~")) if sep else ""))
    return "&".join(parts).replace(quote(_AMP), "%26").replace(quote(_HASH), "%23")


def _url(path):
    if _amplify():
        base, _, query = path.partition("?")
        return f"{_amplify()}/rest/{base}" + (f"?{_encode_query(query)}" if query else "")
    return os.getenv("SUPABASE_URL", "").rstrip("/") + "/rest/v1/" + path.replace(_AMP, "%26").replace(_HASH, "%23")


_SESSION = None


def _signed(method, url, headers, body: bytes | None):
    """Adds SigV4 headers (service_role) for the Amplify Data API."""
    global _SESSION
    import boto3
    from botocore.auth import SigV4Auth
    from botocore.awsrequest import AWSRequest
    _SESSION = _SESSION or boto3.Session()
    creds = _SESSION.get_credentials()
    if creds is None:
        raise RuntimeError("Amplify: no AWS credentials to sign database requests")
    region = os.getenv("AWS_REGION") or os.getenv("AWS_DEFAULT_REGION") or "ap-south-1"
    req = AWSRequest(method=method, url=url, data=body or b"", headers=headers)
    SigV4Auth(creds.get_frozen_credentials(), "amplifygen3", region).add_auth(req)
    return dict(req.headers.items())


def _repeatable(method, path) -> bool:
    """Sending it twice ends the same as once: reads, updates, deletes and upserts (not plain inserts or counters)."""
    return method in ("GET", "PATCH", "DELETE") or (method == "POST" and "on_conflict=" in path)


def _send(method, path, headers=None, body=None):
    url = _url(path)
    data = json.dumps(body, separators=(",", ":"), default=str).encode() if body is not None else None
    hdrs = _headers(headers)
    for attempt in range(4):
        h = _signed(method, url, hdrs, data) if _amplify() else hdrs
        try:
            r = requests.request(method, url, headers=h, data=data, timeout=TIMEOUT)
        except requests.RequestException as ex:
            raise RuntimeError(f"{backend_name()} network error ({type(ex).__name__})") from None
        if r.status_code == 503 and attempt < 3:  # busy, or restarting: try again after the wait it asks for
            time.sleep(min(float(r.headers.get("retry-after") or 2 * (attempt + 1)), 15))
            continue
        if r.status_code == 502 and attempt < 3 and _repeatable(method, path):
            # Amplify's gateway drops an idle connection now and then, and doesn't say if the request got through.
            # Giving up here lost a whole scan's jobs, while its alerts still linked to them.
            log.warning("Database connection dropped (%s %s), sending it again", method, path.split("?")[0])
            time.sleep(2 * (attempt + 1))
            continue
        if r.status_code == 401 and _amplify() and attempt < 3:  # a signature refused now and then: sign again
            log.warning("Amplify refused a signature (%s), retrying", r.text[:120])
            time.sleep(3 * (attempt + 1))
            continue
        return r
    return r


def _split_items(text):
    """Items of a PostgREST in.(...) list; double-quoted items may hold commas."""
    return re.findall(r'"[^"]*"|[^,]+', text)


def _too_long_in(path):
    """For a request whose query is too long for the firewall: (before, column, items, after) of its longest in.(...)
    list, so the caller can send it in parts. None when the query is short enough or has no list to split."""
    base, _, query = path.partition("?")
    if len(_encode_query(query)) <= MAX_QUERY:
        return None
    lists = list(_IN_LIST.finditer(query))
    if not lists:
        return None
    m = max(lists, key=lambda x: len(x.group(2)))
    items = _split_items(m.group(2))
    if len(items) < 2:
        return None
    return base + "?" + query[:m.start()], m.group(1), items, query[m.end():]


def _req(method, path, **kw):
    headers, body = kw.pop("headers", None), kw.pop("json", None)
    split = _too_long_in(path) if _amplify() and method in ("GET", "PATCH", "DELETE") else None
    if split:  # one request per part, results joined (GET) or applied in turn (PATCH/DELETE)
        before, col, items, after = split
        bq = before.partition("?")[2]
        fixed = len(_encode_query(f"{bq}{col}=in.(){after}"))
        out, part, size = [], [], fixed
        for it in items:
            n = len(_encode_query("x=" + it)) - 2 + (3 if part else 0)  # the item, and its encoded comma
            if part and size + n > MAX_QUERY:
                out += _req_once(method, f"{before}{col}=in.({','.join(part)}){after}", headers, body) or []
                part, size, n = [], fixed, n - 3
            part.append(it)
            size += n
        out += _req_once(method, f"{before}{col}=in.({','.join(part)}){after}", headers, body) or []
        return out
    if isinstance(body, list) and len(body) > 1 and len(json.dumps(body, default=str)) > MAX_BODY:
        mid = len(body) // 2  # too big for one request: split it
        first = _req(method, path, headers=headers, json=body[:mid])
        second = _req(method, path, headers=headers, json=body[mid:])
        return (first or []) + (second or []) if isinstance(first, list) or isinstance(second, list) else None
    return _req_once(method, path, headers, body)


def _req_once(method, path, headers, body):
    r = _send(method, path, headers, body)
    if r.status_code >= 300:
        raise RuntimeError(f"{backend_name()} {method} {path.split('?')[0]} failed: HTTP {r.status_code} {r.text[:200]}")
    return r.json() if r.text else None


def get_settings():
    rows = _req("GET", "settings?id=eq.1&select=config,min_alert_score,apply_mode")
    return rows[0] if rows else None


def get_profile() -> dict:
    rows = _req("GET", "profile?id=eq.1&select=full_name,headline,location,email,phone,linkedin,summary,skills,experience_years,cv_text,autofill")
    return rows[0] if rows else {}


def existing_keys(keys) -> set:
    found = set()
    keys = list(keys)
    for i in range(0, len(keys), 80):  # short URLs: AWS's firewall refuses query strings over 2 KB
        chunk = ",".join(keys[i:i + 80])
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
        # limit=1, not a Range header: the CDN in front of Amplify changes Range, which breaks the request signature
        r = _send("GET", f"jobs?select=id&{query}&limit=1", {"Prefer": "count=exact"})
        return int(r.headers.get("content-range", "*/0").split("/")[-1] or 0)
    except (RuntimeError, ValueError):
        return 0


def rows(query):
    return _req("GET", query) or []


def all_rows(query, page=1000, most=50):
    """Every row of a query, page by page: one request returns 1,000 at most. The query needs an order that never ties."""
    out = []
    for _ in range(most):
        part = rows(f"{query}&limit={page}&offset={len(out)}")
        if not part:
            break
        out += part
    return out


def post(path, body, prefer="return=minimal"):
    return _req("POST", path, json=body, headers={"Prefer": prefer})


def patch(path, body):
    return _req("PATCH", path, json=body, headers={"Prefer": "return=minimal"})


def download(bucket, path):
    """File bytes (a CV), or None: from S3 (CV_BUCKET) on AWS, else from Supabase Storage."""
    if _amplify():
        name = os.getenv("CV_BUCKET")
        if not name:
            return None
        try:
            import boto3
            return boto3.client("s3").get_object(Bucket=name, Key=path)["Body"].read()
        except Exception as ex:  # noqa: BLE001 — a missing CV must never stop an application
            log.warning("CV download from S3 failed: %s", type(ex).__name__)
            return None
    url = os.getenv("SUPABASE_URL", "").rstrip("/") + f"/storage/v1/object/{bucket}/{quote(path)}"
    try:
        r = requests.get(url, headers=_headers(), timeout=60)
    except requests.RequestException:
        return None
    return r.content if r.status_code == 200 else None
