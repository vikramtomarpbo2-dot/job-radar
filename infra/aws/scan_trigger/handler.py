"""Starts a Seeker's Rest scan (ECS Fargate task). Called hourly by EventBridge Scheduler ({"scan": "auto"}) and by the
app's "Scan now" button through the function URL (header x-scan-key). Never starts a second scan while one runs."""
import base64
import datetime
import hmac
import json
import os

import boto3

ecs = boto3.client("ecs")
TIERS = {"full", "morning", "regular", "quick"}


def net():
    return {"awsvpcConfiguration": {"subnets": os.environ["SUBNETS"].split(","), "securityGroups": [os.environ["SECURITY_GROUP"]],
                                    "assignPublicIp": "ENABLED"}}


def tier_now():
    h = datetime.datetime.now(datetime.timezone.utc).hour  # same tiers as the old GitHub schedule (Oman = UTC+4)
    return "morning" if h == 4 else "regular" if h in (1, 7, 10, 13, 16, 19, 22) else "quick"


def start(scan, mode="run"):
    cluster, family = os.environ["CLUSTER"], os.environ["TASK_FAMILY"]
    busy = ecs.list_tasks(cluster=cluster, family=family, desiredStatus="RUNNING")["taskArns"]
    if busy:
        return {"started": False, "reason": "a scan is already running", "task": busy[0].split("/")[-1]}
    over = {"containerOverrides": [{"name": "scanner", "environment": [{"name": "SCAN", "value": scan}, {"name": "MODE", "value": mode}]}]}
    r = {}
    for provider in ("FARGATE_SPOT", "FARGATE"):  # Spot is ~70% cheaper; fall back when it has no capacity
        r = ecs.run_task(cluster=cluster, taskDefinition=family, count=1, networkConfiguration=net(), overrides=over,
                         capacityProviderStrategy=[{"capacityProvider": provider, "weight": 1}])
        if r.get("tasks"):
            return {"started": True, "scan": scan, "mode": mode, "capacity": provider, "task": r["tasks"][0]["taskArn"].split("/")[-1]}
    return {"started": False, "reason": str(r.get("failures"))[:300]}


def handler(event, context):
    if "requestContext" in event:  # function URL: only callers with the key
        headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
        if not hmac.compare_digest(headers.get("x-scan-key", ""), os.environ["SCAN_KEY"]):
            return {"statusCode": 401, "body": "unauthorized"}
        raw = event.get("body") or "{}"
        if event.get("isBase64Encoded"):
            raw = base64.b64decode(raw).decode()
        try:
            body = json.loads(raw or "{}")
        except ValueError:
            body = {}
        scan = body.get("scan") if body.get("scan") in TIERS else "full"
        res = start(scan)
        return {"statusCode": 200 if res["started"] else 409, "headers": {"content-type": "application/json"}, "body": json.dumps(res)}
    scan = event.get("scan") if event.get("scan") in TIERS else tier_now()
    mode = event.get("mode") if event.get("mode") in ("run", "dry-run", "test-wati", "test-replies", "test-apply", "test-contacts") else "run"
    res = start(scan, mode)
    print(json.dumps(res))
    return res
