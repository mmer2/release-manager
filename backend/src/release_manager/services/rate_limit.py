import threading
from collections import defaultdict, deque
from datetime import datetime, timedelta

from release_manager.clock import utcnow


class SlidingWindowLimiter:
    """In-process sliding window. Uses clock.utcnow so tests can time-travel.

    Per-process state is acceptable for a single-instance deployment; a multi-instance
    deployment would need a shared store.
    """

    def __init__(self, max_hits: int, window: timedelta) -> None:
        self._max_hits = max_hits
        self._window = window
        self._hits: dict[str, deque[datetime]] = defaultdict(deque)
        self._lock = threading.Lock()
        self._last_sweep = utcnow()

    def hit(self, key: str) -> bool:
        """Record an attempt; False when the key is over its limit."""
        now = utcnow()
        cutoff = now - self._window
        with self._lock:
            if now - self._last_sweep >= self._window:
                self._sweep(cutoff)
                self._last_sweep = now
            hits = self._hits[key]
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= self._max_hits:
                return False
            hits.append(now)
            return True

    def _sweep(self, cutoff: datetime) -> None:
        """Drop keys whose hits have all aged out so memory stays bounded."""
        for key in list(self._hits):
            hits = self._hits[key]
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if not hits:
                del self._hits[key]

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


login_limiter = SlidingWindowLimiter(max_hits=20, window=timedelta(minutes=5))

# Keyed by user id: a stolen session must not be able to guess the current password at will.
password_change_limiter = SlidingWindowLimiter(max_hits=20, window=timedelta(minutes=5))

# Reset requests always answer 202, so these only cap how many emails one address or one
# client can trigger. Keyed by normalised email and by client IP respectively.
reset_request_email_limiter = SlidingWindowLimiter(max_hits=5, window=timedelta(hours=1))
reset_request_ip_limiter = SlidingWindowLimiter(max_hits=20, window=timedelta(hours=1))

# Checking and confirming reset tokens, keyed by client IP: caps guessing.
reset_token_limiter = SlidingWindowLimiter(max_hits=20, window=timedelta(minutes=5))
