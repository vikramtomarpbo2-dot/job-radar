"""Keeps people's details out of logs that strangers can read.

This repo is public, so everything a GitHub Actions run prints can be read by anyone with a GitHub account. There, email
addresses, phone numbers and keys are blanked in every log line, traceback and printed digest. On AWS the log is private
and stays as it is.
"""
import logging
import os
import re
import traceback

_EMAIL = re.compile(r"[\w.+%'-]+(?:@|%40)[\w-]+(?:\.[\w-]+)+")
_PHONE = re.compile(r"(?<![\w/=-])\+?\d[\d ()-]{7,16}\d(?![\w-])")
_LINKEDIN = re.compile(r"(?:https?://)?(?:[\w-]+\.)?linkedin\.com/\S*", re.I)
_KEY = re.compile(r"\b\d{8,10}:[\w-]{30,}|\b(?:AIza|gsk_|sb_secret_|AKIA|ASIA|ghp_|github_pat_|eyJ)[\w.-]{12,}|(?<=Bearer )\S+")


def public_log() -> bool:
    return bool(os.getenv("GITHUB_ACTIONS"))


def _phone(m: re.Match) -> str:
    text = m.group(0)
    digits = re.sub(r"\D", "", text)
    if not 9 <= len(digits) <= 15 or re.match(r"(?:19|20)\d\d-\d\d-\d\d", text):  # a date, a count
        return text
    return "[phone]"


def hide(text) -> str:
    """The text without addresses, numbers and keys, in a public log; unchanged elsewhere."""
    text = str(text)
    return _PHONE.sub(_phone, _EMAIL.sub("[email]", _KEY.sub("[key]", text))) if public_log() else text


def no_contacts(text) -> str:
    """The text without email addresses, phone numbers and LinkedIn addresses: what an AI service reads of a CV."""
    text = _LINKEDIN.sub("", _EMAIL.sub("", str(text or "")))
    return _PHONE.sub(lambda m: "" if _phone(m) == "[phone]" else m.group(0), text)


class _Formatter(logging.Formatter):
    def format(self, record):
        return hide(super().format(record))


def setup(level=logging.INFO, fmt="%(levelname)-7s %(message)s"):
    logging.basicConfig(level=level, format=fmt)
    for h in logging.getLogger().handlers:
        h.setFormatter(_Formatter(fmt))


def excepthook(kind, ex, tb):
    import sys
    sys.stderr.write(hide("".join(traceback.format_exception(kind, ex, tb))))
