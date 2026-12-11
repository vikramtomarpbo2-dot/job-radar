"""Web push notifications to the phones/computers that turned them on (Settings → Notifications → Phone notifications).

The VAPID key pair lives in the database (private half in Supabase Vault); whoever needs it first, the app or the
scanner, creates it. Respects the notification preferences (categories, minimum priority).
"""
import base64
import json
import logging

from . import db, usage

log = logging.getLogger("radar")
SUBJECT = "https://job-finder-phi-murex.vercel.app"
MAX_PER_RUN = 4
_RANK = {"low": 0, "normal": 1, "high": 2}


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _private_key() -> str | None:
    priv = db.rpc("push_private_key", {})
    if priv:
        return priv
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    key = ec.generate_private_key(ec.SECP256R1())
    pub = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    raw = key.private_numbers().private_value.to_bytes(32, "big")
    db.rpc("push_keys_init", {"p_public": _b64(pub), "p_private": _b64(raw)})
    return db.rpc("push_private_key", {})


def _prefs() -> dict:
    try:
        return (db.rows("settings?id=eq.1&select=notify_prefs") or [{}])[0].get("notify_prefs") or {}
    except RuntimeError:
        return {}


def send(items: list, silent: bool = False) -> int:
    """items: [{title, body, url, tag, category, priority}]. Returns pushes delivered."""
    if not items or not db.enabled():
        return 0
    try:
        subs = db.rows("push_subscriptions?select=endpoint,p256dh,auth")
    except RuntimeError as ex:
        log.warning("Push unavailable: %s", ex)
        return 0
    if not subs:
        return 0
    prefs = _prefs()
    cats, floor = prefs.get("categories") or {}, _RANK.get(prefs.get("min_priority", "normal"), 1)
    items = [i for i in items if cats.get(i.get("category", "jobs"), True) is not False
             and _RANK.get(i.get("priority", "normal"), 1) >= floor][:MAX_PER_RUN]
    if not items:
        return 0
    try:
        from py_vapid import Vapid
        from pywebpush import WebPushException, webpush
        vapid = Vapid.from_raw(_private_key().encode())
    except Exception as ex:  # library or key problem: never break the scan
        log.warning("Push disabled this run: %s", ex)
        return 0
    sent = 0
    for sub in subs:
        for it in items:
            payload = {k: it[k] for k in ("title", "body", "url", "tag", "job_id", "url2") if it.get(k)}
            payload["actions"] = (it.get("actions") or [])[:2]  # Android shows up to two buttons
            payload["silent"] = bool(silent and it.get("priority") != "high")
            payload["important"] = it.get("priority") == "high"
            try:
                webpush({"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
                        data=json.dumps(payload), vapid_private_key=vapid, vapid_claims={"sub": SUBJECT}, ttl=6 * 3600)
                sent += 1
            except WebPushException as ex:
                code = getattr(ex.response, "status_code", None)
                if code in (404, 410):  # that device unsubscribed
                    try:
                        db._req("DELETE", f"push_subscriptions?endpoint=eq.{sub['endpoint']}")
                    except RuntimeError:
                        pass
                    break
                log.warning("Push failed (%s)", code or type(ex).__name__)
            except Exception as ex:
                log.warning("Push failed (%s)", type(ex).__name__)
    usage.hit("push", sent)
    if sent:
        log.info("Sent %d push notification(s)", sent)
    return sent
