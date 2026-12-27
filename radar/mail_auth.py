"""Who really sent an email. Anyone can write any From address, so before the app answers with your details or changes a
job it checks what Gmail itself found out: the Authentication-Results header that mx.google.com puts on top of every
message it receives (SPF, DKIM and DMARC), for the domain the message claims to come from.
"""
import email.utils
import re

GMAIL = "mx.google.com"
# mailboxes anyone can open: the same domain says nothing about being the same person or company
FREE = {"gmail.com", "googlemail.com", "yahoo.com", "yahoo.in", "yahoo.co.in", "yahoo.co.uk", "ymail.com", "rocketmail.com", "hotmail.com", "outlook.com",
        "outlook.in", "live.com", "live.in", "msn.com", "icloud.com", "me.com", "mac.com", "aol.com", "rediffmail.com", "rediff.com", "zoho.com", "zoho.in",
        "zohomail.com", "zohomail.in", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "mail.com", "yandex.com", "tutanota.com", "fastmail.com"}
_SUFFIX = re.compile(r"^(?:co|com|org|net|gov|ac|edu|gen|firm|ind)\.[a-z]{2}$")  # co.in and the like belong to nobody


def domain(addr: str) -> str:
    return addr.rsplit("@", 1)[-1].strip().strip(".<>").lower() if addr else ""


def aligned(a: str, b: str) -> bool:
    """The same domain, or one is a subdomain of the other (hr.acme.com and acme.com)."""
    a, b = a.lower().strip("."), b.lower().strip(".")
    short = min(a, b, key=len)
    if "." not in short or _SUFFIX.match(short):
        return False
    return a == b or a.endswith("." + b) or b.endswith("." + a)


def senders(msg) -> list[str]:
    """Every address in From. A message with more than one is never trusted."""
    return [a for _, a in email.utils.getaddresses([str(h) for h in msg.get_all("From") or []]) if a]


def verified(msg) -> bool:
    """Gmail confirmed that the From domain sent this message."""
    who = senders(msg)
    results = msg.get_all("Authentication-Results") or []
    if len(who) != 1 or "@" not in who[0] or not results:
        return False
    # only the first one: Gmail adds its own on top, and anything below came with the message
    text = re.sub(r"\s+", " ", str(results[0]))
    text = re.sub(r'"[^"]*"', '""', text)  # an address may hold "; dmarc=pass" in quotes
    for _ in range(3):
        text = re.sub(r"\([^()]*\)", " ", text)
    server, _, rest = text.partition(";")
    if server.strip().split(" ")[0].lower() != GMAIL:
        return False
    claimed = domain(who[0])
    for part in rest.split(";"):
        m = re.match(r"\s*(dmarc|dkim|spf)=pass\b(.*)", part, re.I)
        if not m:
            continue
        key = {"dmarc": r"header\.from=(\S+)", "dkim": r"header\.[id]=(\S+)", "spf": r"smtp\.mailfrom=(\S+)"}[m.group(1).lower()]
        if any(aligned(domain(v), claimed) for v in re.findall(key, m.group(2), re.I)):
            return True
    return False


def replies_to_sender(msg, known: str = "") -> bool:
    """An answer goes back to whoever wrote: the From address, the address you applied to, or the same company."""
    who = senders(msg)
    back = [a.lower() for _, a in email.utils.getaddresses([str(h) for h in msg.get_all("Reply-To") or []]) if a]
    if len(who) != 1 or len(back) > 1:
        return False
    if not back or back[0] in (who[0].lower(), known.strip().lower()):
        return True
    return domain(who[0]) not in FREE and aligned(domain(back[0]), domain(who[0]))
