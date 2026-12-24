"""Read-only health check of an Amplify backend's Data API, as the scanner uses it (run by aws-data.yml, mode=check).
Prints status codes only, never row contents. Env: AMPLIFY_BACKEND_URL, AWS_REGION."""
import collections
import os
import sys

import requests

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))
from radar import db  # noqa: E402

codes = collections.Counter()
for i in range(30):  # raw requests, no retry: how often is a signature refused?
    url = db._url("jobs?select=key&order=found_at.desc&limit=200")
    h = db._signed("GET", url, db._headers(), None)
    r = requests.get(url, headers=h, timeout=30)
    codes[r.status_code] += 1
    if r.status_code != 200 and codes[r.status_code] <= 2:
        print("refused:", r.status_code, r.text[:160])
print("raw GET status codes over 30 tries:", dict(codes))
keys = [row["key"] for row in db.rows("jobs?select=key&order=found_at.desc&limit=200")]
found = db.existing_keys(keys)
print(f"existing_keys: asked {len(keys)}, found {len(found)}")
import datetime as dt
since = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
print("jobs total:", db.count("select=id"), "| added in the last hour:", db.count(f"found_at=gte.{since}"))
