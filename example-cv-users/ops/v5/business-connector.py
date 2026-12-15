"""V5 business connector only. No service manager operations or probe activation."""
import json
import os
import select
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path('/opt/ecv-v5-business')
GROUP = '0::/system.slice/ecv-staging.service'
# The operator closes ingress and revokes writes before this independent drain.
DRAIN_LEAD_MS = 40_000
DRAIN_TIMEOUT_MS = 30_000
TUNNEL_GRACE_SECONDS = 20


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
    # Report the branch actually observed, not a cause inferred from exit 1.
    # Never write to the journal before enforcing the existing hard stop.
    trigger = 'supervisor_error'
    entered = limit = term_at = None
    term_wall = drain_limit = None
    try:
        entered = time.monotonic_ns()
        limit = entered + max(0, end - millis()) * 1_000_000
        while True:
            now = millis()
            tick = time.monotonic_ns()
            left = min(limit - tick, (end - now) * 1_000_000)
            if now < start:
                trigger = 'clock_before_start'
                break
            if left <= 0:
                trigger = 'deadline'
                break
            if select.select([fd], [], [], 0)[0]:
                trigger = 'receiver_exit'
                break
            if drain_limit is not None:
                left = min(left, drain_limit - tick)
                if left <= 0:
                    trigger = 'drain_timeout'
                    break
            if child.poll() is not None:
                trigger = 'child_exit'
                break
            if term_at is None and end - start > DRAIN_LEAD_MS:
                until_drain = left - DRAIN_LEAD_MS * 1_000_000
                if until_drain <= 0:
                    child.terminate()
                    # Popen.terminate polls again. A child that had already
                    # exited at that point did not acknowledge our signal.
                    if child.returncode is not None:
                        trigger = 'child_exit'
                        break
                    term_at, term_wall = tick, now
                    drain_limit = tick + DRAIN_TIMEOUT_MS * 1_000_000
                    continue
                left = until_drain
            if select.select([fd], [], [], min(0.1, left / 1_000_000_000))[0]:
                trigger = 'receiver_exit'
                break
    finally:
        try:
            # poll() can span a deadline or receiver exit. Only its terminal
            # observation may qualify as drained. Keep forced stops fail-closed.
            receiver_exited = True if trigger == 'receiver_exit' else None
            if trigger == 'child_exit':
                receiver_exited = bool(select.select([fd], [], [], 0)[0])
            observed_wall = millis()
            observed = time.monotonic_ns()
        finally:
            kill_requested = child.poll() is None
            if kill_requested:
                child.kill()
            status = child.wait()
        if trigger == 'child_exit':
            if observed_wall < start:
                trigger = 'clock_before_start'
            elif observed_wall >= end or observed >= limit:
                trigger = 'deadline'
            elif receiver_exited:
                trigger = 'receiver_exit'
            elif drain_limit is not None and observed >= drain_limit:
                trigger = 'drain_timeout'
            elif term_at is not None and not kill_requested and status == 0:
                trigger = 'drained'
        print('V5_CONNECTOR_STOP ' + json.dumps({
            'trigger': trigger, 'receiver_exited': receiver_exited,
            'pid': os.getpid(), 'child_pid': child.pid,
            'entered_ns': entered, 'deadline_ns': limit, 'observed_ns': observed,
            'reaped_ns': time.monotonic_ns(), 'observed_ms': observed_wall, 'end_ms': end,
            'term_ns': term_at, 'term_ms': term_wall, 'drain_limit_ns': drain_limit,
            'kill_requested': kill_requested, 'child_returncode': status,
        }, separators=(',', ':')), file=sys.stderr, flush=True)
    return 0 if trigger == 'drained' else 1


def run():
    credentials = Path(os.environ['CREDENTIALS_DIRECTORY'])
    pid, ticks, start, end = window((credentials / 'window').read_text('ascii'))
    if end - millis() <= DRAIN_LEAD_MS:
        raise ValueError('insufficient time to drain')
    fd = os.pidfd_open(pid)
    try:
        proc = Path('/proc') / str(pid)
        if ((proc / 'cgroup').read_text().strip() != GROUP or
                int((proc / 'stat').read_text().rsplit(')', 1)[1].split()[19]) != ticks):
            raise ValueError('unexpected receiver')
        if select.select([fd], [], [], 0)[0] or not start <= millis() < end - DRAIN_LEAD_MS:
            return 1
        child = subprocess.Popen([
            str(ROOT / 'cloudflared'), 'tunnel', '--no-autoupdate', '--protocol', 'quic',
            '--grace-period', f'{TUNNEL_GRACE_SECONDS}s',
            '--edge-ip-version', '4', '--metrics', '127.0.0.1:0', 'run',
            '--token-file', str(credentials / 'tunnel'),
        ], env={'PATH':'/usr/bin:/bin','HOME':'/nonexistent'},stdin=subprocess.DEVNULL)
        return supervise(child, fd, start, end)
    finally:
        os.close(fd)


if __name__ == '__main__':
    sys.exit(run())
