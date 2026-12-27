"""Fetches web pages whose address comes from outside (a guessed company website, a search result, a link on a page).

Such an address, or a redirect behind it, could point inside our own network: the WhatsApp server, or the address that
hands out the scanner's AWS keys. So every connection, redirects included, is checked after it is made and before
anything is sent: only public internet addresses on the web's own ports are allowed.
"""
import ipaddress
from urllib.parse import urlsplit

import requests
from requests.adapters import HTTPAdapter
from urllib3.connection import HTTPConnection, HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool
from urllib3.exceptions import NewConnectionError

PORTS = {80, 443}


def public(ip: str) -> bool:
    try:
        a = ipaddress.ip_address(ip.split("%", 1)[0])
    except ValueError:
        return False
    for inner in (getattr(a, "ipv4_mapped", None), getattr(a, "sixtofour", None), (getattr(a, "teredo", None) or (None, None))[1]):
        if inner is not None and not public(str(inner)):
            return False
    return a.is_global and not a.is_multicast


def _guard(conn, sock):
    peer = sock.getpeername()
    if not public(peer[0]) or peer[1] not in PORTS:
        sock.close()
        raise NewConnectionError(conn, "address not allowed")
    return sock


class _Http(HTTPConnection):
    def _new_conn(self):
        return _guard(self, super()._new_conn())


class _Https(HTTPSConnection):
    def _new_conn(self):
        return _guard(self, super()._new_conn())


class _HttpPool(HTTPConnectionPool):
    ConnectionCls = _Http


class _HttpsPool(HTTPSConnectionPool):
    ConnectionCls = _Https


class _Adapter(HTTPAdapter):
    def init_poolmanager(self, *args, **kw):
        super().init_poolmanager(*args, **kw)
        self.poolmanager.pool_classes_by_scheme = {"http": _HttpPool, "https": _HttpsPool}


def session() -> requests.Session:
    s = requests.Session()
    s.trust_env = False  # no proxy: the check must see the real address
    s.max_redirects = 5
    s.mount("http://", _Adapter())
    s.mount("https://", _Adapter())
    return s


def get(url: str, **kw) -> requests.Response:
    """requests.get for an address from outside. Raises requests.RequestException when it isn't on the public web."""
    p = urlsplit(url)
    if p.scheme not in ("http", "https") or not p.hostname or p.username or p.password:
        raise requests.exceptions.InvalidURL("only plain web addresses")
    s = session()
    try:
        return s.get(url, **kw)
    finally:
        if not kw.get("stream"):
            s.close()
