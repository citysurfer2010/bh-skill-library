"""One heavy thing at a time: either the models (in their child process) or a video cut, never both."""
import contextlib
import json
import os
import struct
import subprocess
import sys
import threading

CHILD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models.py")
WAIT_S = 20  # a picture waits this long for its turn, then the caller is told to come back
ANSWER_S = 120

heavy = threading.Lock()
child = None


class Busy(Exception):
    pass


@contextlib.contextmanager
def turn(wait=WAIT_S):
    if not heavy.acquire(timeout=wait):
        raise Busy()
    try:
        yield
    finally:
        heavy.release()


def stop():
    """Ends the models; the system takes all their memory back."""
    global child
    if child:
        child.kill()
        child.wait()
        child.stdin.close()
        child.stdout.close()
        child = None


@contextlib.contextmanager
def cutting():
    """The models are gone while a video is cut and start again with the next picture."""
    with turn(ANSWER_S):
        stop()
        yield


def analyze(body, with_faces=True):
    """Faces, data and picture vector of one picture, or None if it is no picture."""
    global child
    with turn():
        if child is None or child.poll() is not None:
            stop()
            child = subprocess.Popen([sys.executable, "-u", CHILD], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        watchdog = threading.Timer(ANSWER_S, child.kill)
        watchdog.start()
        try:
            child.stdin.write(struct.pack(">IB", len(body), 1 if with_faces else 0) + body)
            child.stdin.flush()
            head = child.stdout.read(4)
            size = struct.unpack(">I", head)[0] if len(head) == 4 else 0
            data = child.stdout.read(size) if size else b""
            if not size or len(data) < size:
                raise OSError("the model process ended")
        except OSError:
            stop()
            raise
        finally:
            watchdog.cancel()
        return json.loads(data)
