"""Serialize updates to a state file across processes and atomic replacements."""

from contextlib import contextmanager
import os
import stat


def lock_path(state):
    """The lock has its own inode and must outlive the state it protects."""
    return state.parent / f".{state.name}.lock"


@contextmanager
def state_write_lock(state):
    path = lock_path(state)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_symlink():
        raise OSError(f"refusing a symlink for the state lock: {path}")
    fd = os.open(path, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise OSError(f"state lock must be a regular file: {path}")
        if os.name == "nt":
            import msvcrt

            msvcrt.locking(fd, msvcrt.LK_LOCK, 1)
        else:
            import fcntl

            fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        # Closing the descriptor releases the lock. Unlinking the lock path
        # would let a new writer lock an inode different from a waiting writer's.
        os.close(fd)
