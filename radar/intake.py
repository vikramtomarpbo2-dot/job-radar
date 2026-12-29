"""One scan's postings, from the sites to the scored jobs, side by side.

The sites need several minutes because each is asked gently, a page at a time with pauses. So nobody waits for the slowest: every few
seconds what has come in so far is filtered, compared with what is saved, and goes to the AI while the other sites are still being
read. That way a scan reads three times as much in the same time, and the database, which costs hours while it is awake
(pace.py), isn't awake any longer.
"""
import logging
import queue
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

from . import ai, fields, process

log = logging.getLogger("radar")
PART = 400     # postings that are worth starting on while others still come in
PATIENCE = 20  # seconds to wait for that many


def read(asks: dict, on_error=None):
    """Runs every source ({name: [function, ...]}, its functions one after the other) at the same time, and yields the postings in
    parts as they arrive. A function gets `emit`, to hand over postings early; what it returns counts too."""
    box, left = queue.Queue(), threading.Semaphore(0)

    def run(name, calls):
        try:
            for f in calls:
                box.put(f(box.put) or [])
        except Exception as ex:  # noqa: BLE001 - one source must never cost the whole scan
            log.exception("%s failed", name)
            if on_error:
                on_error(name, ex)
        finally:
            left.release()
            box.put([])  # wakes the reader

    done = 0
    with ThreadPoolExecutor(max(1, len(asks))) as pool:
        for name, calls in asks.items():
            pool.submit(run, name, calls)
        while done < len(asks) or not box.empty():
            part, until = [], time.monotonic() + PATIENCE
            while len(part) < PART and (done < len(asks) or not box.empty()):
                try:
                    part += box.get(timeout=max(0.05, until - time.monotonic()))
                except queue.Empty:
                    pass
                while left.acquire(blocking=False):
                    done += 1
                if time.monotonic() > until and part:
                    break
            if part:
                yield part


class Sieve:
    """Takes the parts one after the other: filters them, drops what is saved already, and scores the rest, your fields first."""

    def __init__(self, filters: dict, known, score=None, limit: int = 500, budget_s: float = 600):
        """known(keys) -> those saved already. score(jobs, limit, budget_s) -> how many got a score; None: no AI."""
        self.filters, self.known, self.ask = filters, known, score
        self.left, self.budget = limit, budget_s
        self.fetched = self.scored = self.silent = 0
        self.by_key, self.new, self.waiting, self.odd, self.kinds = {}, [], [], [], {}
        self.origins = Counter()

    def add(self, jobs: list) -> None:
        self.fetched += len(jobs)
        self.origins.update(j.source if j.origin in ("jobspy", "boards") else j.origin for j in jobs)
        fresh = []
        for j in process.run(jobs, self.filters):
            first = self.by_key.get(j.key)
            if first:  # the same job from another site: keep what that one adds
                first.emails = list(dict.fromkeys(first.emails + j.emails))[:3]
                first.phones = list(dict.fromkeys(first.phones + j.phones))[:3]
                if len(j.description) > len(first.description):
                    first.description = j.description
                continue
            self.by_key[j.key] = j
            fresh.append(j)
        known = self.known([j.key for j in fresh]) if fresh else set()
        fresh = [j for j in fresh if j.key not in known]
        self.new += fresh
        self.kinds.update({j.uid: fields.verdict(j)[0] for j in fresh})
        self.odd += [j for j in fresh if not self.kinds[j.uid]]  # an odd title: the AI reads it last, when the rest had its turn
        self.waiting += [j for j in fresh if self.kinds[j.uid]]
        self.waiting.sort(key=lambda j: (self.kinds[j.uid] == "own", fields.focus(j.title), j.score), reverse=True)
        full = len(self.waiting) // ai.BATCH * ai.BATCH  # only full batches: each question counts against the free quota
        if full < ai.BATCH * len(ai.LANES):  # and enough for every model at once: one batch at a time used up the scan's ten minutes, and
            return                           # on 29 December 2026 about 50 new jobs a scan got no score
        now, self.waiting = self.waiting[:full], self.waiting[full:]
        self._score(now)

    def _score(self, jobs: list) -> None:
        if not (jobs and self.ask and self.left > 0 and self.budget > 10):
            return
        t0, jobs = time.monotonic(), jobs[: self.left]
        done = self.ask(jobs, limit=len(jobs), budget_s=self.budget)
        self.scored += done
        self.silent = 0 if done else self.silent + 1
        self.left = 0 if self.silent > 1 else self.left - len(jobs)  # no AI answers any more: the next scans score these
        self.budget -= time.monotonic() - t0

    def finish(self) -> list:
        """The new jobs. One the AI had no time for is only kept when its title is in your fields."""
        self._score(self.waiting + self.odd)
        by = Counter(j.source if j.origin in ("jobspy", "boards") else j.origin for j in self.new)
        log.info("New by site: %s", ", ".join(f"{k} {by[k]}/{n}" for k, n in self.origins.most_common()) or "nothing read")
        log.info("Fetched %d → matched %d → new %d", self.fetched, len(self.by_key), len(self.new))
        if self.scored:
            self.new = [j for j in self.new if j.ai_score is not None or self.kinds[j.uid]]
        return self.new
