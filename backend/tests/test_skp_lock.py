"""Two .skp reads at once must not overlap inside the SketchUp SDK: one would SUTerminate under the other and crash
the server (seen when the app sent the same model twice at once)."""
import threading
import time

from app.model3d import export_skp as ex
from app.model3d import load_skp as ls


def test_skp_reads_and_exports_never_overlap(monkeypatch):
    inside = 0
    most = 0
    guard = threading.Lock()

    def session(*_a):
        nonlocal inside, most
        with guard:
            inside += 1
            most = max(most, inside)
        time.sleep(0.05)
        with guard:
            inside -= 1
        return None, None

    monkeypatch.setattr(ls, "_load_skp", session)
    monkeypatch.setattr(ex, "_export_skp", session)
    jobs = [threading.Thread(target=ls.load_skp, args=(b"",)) for _ in range(3)]
    jobs += [threading.Thread(target=ex.export_skp, args=(b"", [])) for _ in range(2)]
    for j in jobs:
        j.start()
    for j in jobs:
        j.join()
    assert most == 1
