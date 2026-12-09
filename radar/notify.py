"""In-app notifications (the bell and the Notifications page). Collected during a run, written in one go at the end.

category: jobs | applications | interviews | assistant | system
priority: low | normal | high
"""
import logging

log = logging.getLogger("radar")
_queue: list[dict] = []


def add(category: str, kind: str, title: str, body: str = "", href: str = "", priority: str = "normal"):
    _queue.append({"category": category, "kind": kind, "priority": priority, "title": title[:200],
                   "body": (body or "")[:600] or None, "href": href or None})


def pending() -> list[dict]:
    return list(_queue)


def save(db):
    if not _queue:
        return
    try:
        db.post("notifications", list(_queue))
        log.info("Added %d notification(s)", len(_queue))
        _queue.clear()
    except RuntimeError as ex:
        log.warning("Could not save notifications: %s", ex)
