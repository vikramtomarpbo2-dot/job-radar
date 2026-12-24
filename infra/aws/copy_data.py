"""Copies Seeker's Rest data from Supabase into an Amplify backend branch (run by .github/workflows/aws-data.yml).

Reads every table through Supabase's REST API with the service key, writes through the branch's Postgres relay
(AWS Sign-In token as password), copies CV files from Supabase Storage to S3, and copies the web-push private key.
Idempotent for a fresh branch; refuses to overwrite a branch that already has jobs unless FORCE=1.

Env: SUPABASE_URL, SUPABASE_SERVICE_KEY, DATABASE_URL (the relay URI, token as password), CV_BUCKET, FORCE
"""
import json
import os
import sys

import boto3
import psycopg
import requests

SB = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_SERVICE_KEY"]
HEAD = {"apikey": KEY, **({"Authorization": f"Bearer {KEY}"} if KEY.startswith("eyJ") else {})}

# (table, order column) in foreign-key order; wbs_* belong to another app and stay on Supabase
TABLES = [("allowed_users", "email"), ("settings", "id"), ("profile", "id"), ("insights", "id"), ("jobs", "id"),
          ("apply_kits", "job_id"), ("apply_requests", "job_id"), ("outbox", "job_id"), ("notifications", "id"),
          ("runs", "id"), ("api_usage", "day"), ("contacts", "company_key"), ("email_blocklist", "email"),
          ("short_links", "code"), ("watchlist", "id"), ("web_seen", "url"), ("push_keys", "id"),
          ("push_subscriptions", "endpoint"), ("autofill_tokens", "hash"), ("wa_bot", "id"), ("wa_cloud", "id"),
          ("wa_commands", "id"), ("wa_outbox", "id")]
IDENTITY = [("runs", "id"), ("wa_commands", "id"), ("wa_outbox", "id")]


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
    conn = psycopg.connect(os.environ["DATABASE_URL"], sslmode="verify-full", sslrootcert="system", connect_timeout=30, autocommit=False)
    with conn, conn.cursor() as cur:
        cur.execute("select count(*) from public.jobs")
        if cur.fetchone()[0] and os.getenv("FORCE") != "1":
            sys.exit("The target already has jobs; set FORCE=1 to replace everything.")
        cur.execute("truncate " + ", ".join(f"public.{t}" for t, _ in TABLES) + " restart identity cascade")
        for table, order in TABLES:
            rows = fetch(table, order)
            cur.execute("select column_name from information_schema.columns where table_schema = 'public' and table_name = %s", (table,))
            target = {c for (c,) in cur.fetchall()}
            cols = [c for c in (rows[0].keys() if rows else []) if c in target]
            if rows:
                col_sql = ", ".join(f'"{c}"' for c in cols)
                for i in range(0, len(rows), 500):
                    batch = [{c: r.get(c) for c in cols} for r in rows[i:i + 500]]
                    cur.execute(f"insert into public.{table} ({col_sql}) select {col_sql} from "
                                f"json_populate_recordset(null::public.{table}, %s::json) on conflict do nothing",
                                (json.dumps(batch, default=str),))
            print(f"{table}: {len(rows)} rows")
        for table, col in IDENTITY:
            cur.execute(f"select setval(pg_get_serial_sequence('public.{table}', '{col}'), "
                        f"greatest(coalesce((select max({col}) from public.{table}), 0), 1))")
        # the web-push private key (Supabase kept it in Vault; the service role may read it through this function)
        r = requests.post(f"{SB}/rest/v1/rpc/push_private_key", json={}, headers=HEAD, timeout=30)
        priv = r.json() if r.ok else None
        if isinstance(priv, str) and priv:
            cur.execute("insert into public.app_secrets (name, value) values ('vapid_private', %s) "
                        "on conflict (name) do update set value = excluded.value, updated_at = now()", (priv,))
            print("app_secrets: vapid_private copied")
        cur.execute("select cv_path from public.profile where id = 1")
        cv_path = (cur.fetchone() or [None])[0]
    conn.close()

    bucket = os.getenv("CV_BUCKET")
    if bucket and cv_path:
        r = requests.get(f"{SB}/storage/v1/object/cv/{cv_path}", headers=HEAD, timeout=120)
        if r.ok:
            boto3.client("s3").put_object(Bucket=bucket, Key=cv_path, Body=r.content, ContentType="application/pdf")
            print(f"CV copied to s3://{bucket}/ ({len(r.content)} bytes)")
        else:
            print(f"CV not copied: HTTP {r.status_code}")


if __name__ == "__main__":
    main()
