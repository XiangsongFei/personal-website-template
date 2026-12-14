"""V5 business connector only. No service manager operations or probe activation."""
import os
import select
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path('/opt/ecv-v5-business')
GROUP = '0::/system.slice/ecv-staging.service'


def millis():
    return time.time_ns() // 1_000_000


def window(raw):
    fields = raw.split()
    if len(fields) != 4 or not all(v.isascii() and v.isdecimal() for v in fields):
        raise ValueError('missing business window')
    pid, ticks, start, end = map(int, fields)
    if pid < 2 or ticks < 1 or not (0 < start <= millis() < end <= start + 86_400_000):
        raise ValueError('closed business window')
    return pid, ticks, start, end


def supervise(child, fd, start, end):
    limit = time.monotonic() + max(0, end - millis()) / 1000
    try:
        while child.poll() is None:
            left = min(limit - time.monotonic(), (end - millis()) / 1000)
            if millis() < start or left <= 0 or select.select([fd], [], [], min(0.2, left))[0]:
                break
        return 1  # receiver gone, expired or unexpected connector exit
    finally:
        if child.poll() is None:
            child.kill()
        child.wait()


def run():
    credentials = Path(os.environ['CREDENTIALS_DIRECTORY'])
    pid, ticks, start, end = window((credentials / 'window').read_text('ascii'))
    fd = os.pidfd_open(pid)
    try:
        proc = Path('/proc') / str(pid)
        if ((proc / 'cgroup').read_text().strip() != GROUP or
                int((proc / 'stat').read_text().rsplit(')', 1)[1].split()[19]) != ticks):
            raise ValueError('unexpected receiver')
        if select.select([fd], [], [], 0)[0] or not start <= millis() < end:
            return 1
        child = subprocess.Popen([
            str(ROOT / 'cloudflared'), 'tunnel', '--no-autoupdate', '--protocol', 'quic',
            '--edge-ip-version', '4', '--metrics', '127.0.0.1:0', 'run',
            '--token-file', str(credentials / 'tunnel'),
        ], env={'PATH':'/usr/bin:/bin','HOME':'/nonexistent'},stdin=subprocess.DEVNULL)
        return supervise(child, fd, start, end)
    finally:
        os.close(fd)


if __name__ == '__main__':
    sys.exit(run())
