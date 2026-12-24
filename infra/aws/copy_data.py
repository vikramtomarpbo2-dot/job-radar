"""Copies Seeker's Rest data from Supabase into an Amplify backend branch (run by .github/workflows/aws-data.yml).

Reads every table through Supabase's REST API with the service key and writes through the branch's Data API as
service_role (SigV4-signed with the workflow's AWS role: radar/db.py does the signing). Also copies the CV file from
Supabase Storage to S3 and the web-push private key. Refuses to overwrite a branch that already has jobs unless FORCE=1.

Env: SUPABASE_URL, SUPABASE_SERVICE_KEY, AMPLIFY_BACKEND_URL (the branch's backend URL), AWS_REGION, CV_BUCKET, FORCE
"""
import os
import sys

import boto3
import requests

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))
from radar import db  # noqa: E402  (AMPLIFY_BACKEND_URL set → signed Data API calls)

SB = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_SERVICE_KEY"]
HEAD = {"apikey": KEY, **({"Authorization": f"Bearer {KEY}"} if KEY.startswith("eyJ") else {})}

# (table, key column) in foreign-key order; wbs_* belong to another app and stay on Supabase
TABLES = [("allowed_users", "email"), ("settings", "id"), ("profile", "id"), ("insights", "id"), ("jobs", "id"),
          ("apply_kits", "job_id"), ("apply_requests", "job_id"), ("outbox", "job_id"), ("notifications", "id"),
          ("runs", "id"), ("api_usage", "day"), ("contacts", "company_key"), ("email_blocklist", "email"),
          ("short_links", "code"), ("watchlist", "id"), ("web_seen", "url"), ("push_keys", "id"),
          ("push_subscriptions", "endpoint"), ("autofill_tokens", "hash"), ("wa_bot", "id"), ("wa_cloud", "id"),
          ("wa_commands", "id"), ("wa_outbox", "id")]


def fetch(table, order):
    rows, off = [], 0
    while True:
        r = requests.get(f"{SB}/rest/v1/{table}", params={"select": "*", "order": f"{order}.asc", "limit": 1000, "offset": off},
                         headers=HEAD, timeout=120)
        r.raise_for_status()
        page = r.json()
        rows += page
        if len(page) < 1000:
            return rows
        off += 1000


def main():
    if not os.getenv("AMPLIFY_BACKEND_URL"):
        sys.exit("AMPLIFY_BACKEND_URL is not set")
    have = db.count("select=id")
    if have and os.getenv("FORCE") != "1":
        sys.exit(f"The target already has {have} jobs; set FORCE=1 to replace everything.")
    for table, key in reversed(TABLES):  # empty it first, children before parents
        db._req("DELETE", f"{table}?{key}=not.is.null", headers={"Prefer": "return=minimal"})
    schema = db._send("GET", "").json().get("definitions", {})
    for table, key in TABLES:
        rows = fetch(table, key)
        cols = set((schema.get(table) or {}).get("properties", {})) or None
        if cols:
            rows = [{c: v for c, v in r.items() if c in cols} for r in rows]
        for i in range(0, len(rows), 200):
            db._req("POST", f"{table}?on_conflict={key}" if table != "api_usage" else "api_usage?on_conflict=day,source",
                    json=rows[i:i + 200], headers={"Prefer": "return=minimal,resolution=merge-duplicates"})
        print(f"{table}: {len(rows)} rows")
    print("id counters:", db.rpc("sync_identities", {}))
    r = requests.post(f"{SB}/rest/v1/rpc/push_private_key", json={}, headers=HEAD, timeout=30)
    priv = r.json() if r.ok else None
    if isinstance(priv, str) and priv:
        db._req("POST", "app_secrets?on_conflict=name", json=[{"name": "vapid_private", "value": priv}],
                headers={"Prefer": "return=minimal,resolution=merge-duplicates"})
        print("app_secrets: vapid_private copied")
    prof = (db.rows("profile?id=eq.1&select=cv_path") or [{}])[0]
    bucket, cv_path = os.getenv("CV_BUCKET"), prof.get("cv_path")
    if bucket and cv_path:
        r = requests.get(f"{SB}/storage/v1/object/cv/{cv_path}", headers=HEAD, timeout=120)
        if r.ok:
            boto3.client("s3").put_object(Bucket=bucket, Key=cv_path, Body=r.content, ContentType="application/pdf")
            print(f"CV copied to S3 ({len(r.content)} bytes)")
        else:
            print(f"CV not copied: HTTP {r.status_code}")


if __name__ == "__main__":
    main()
