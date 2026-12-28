"""No test talks to the internet: whatever isn't replaced by the test itself finds it offline."""
import requests


def _offline(*args, **kwargs):
    raise requests.ConnectionError("tests run offline")


requests.get = requests.post = requests.request = requests.head = _offline
