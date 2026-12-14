"""Unprivileged, no network. Exercise the actual watchdog against two disposable children."""
import io
import json
import os
import runpy
import subprocess
import time
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch

connector = runpy.run_path(str(Path(__file__).with_name('business-connector.py')))


class BusinessWindow(unittest.TestCase):
    def test_clock_failure_does_not_skip_reaping(self):
        with subprocess.Popen(['/bin/sleep', '4']) as child:
            now = connector['millis']()
            with patch.object(time, 'monotonic_ns', side_effect=OSError('clock failed')):
                with self.assertRaisesRegex(OSError, 'clock failed'):
                    connector['supervise'](child, -1, now, now + 200)
            self.assertEqual(child.returncode, -9)

    def test_stop_evidence_distinguishes_causes_without_masking_failure(self):
        for trigger in ('deadline', 'receiver_exit', 'child_exit', 'clock_before_start'):
            with self.subTest(trigger=trigger), subprocess.Popen(['/bin/sleep','4']) as receiver, \
                    subprocess.Popen(['/bin/false'] if trigger == 'child_exit' else ['/bin/sleep','4']) as child:
                fd = os.pidfd_open(receiver.pid)
                try:
                    if trigger == 'receiver_exit':
                        receiver.terminate()
                        receiver.wait()
                    if trigger == 'child_exit':
                        child.wait()
                    now = connector['millis']()
                    end = now + (120 if trigger == 'deadline' else 3000)
                    start = now + (1500 if trigger == 'clock_before_start' else 0)
                    buf = io.StringIO()
                    with redirect_stderr(buf):
                        status = connector['supervise'](child, fd, start, end)
                    self.assertEqual(status, 1)
                    self.assertTrue(buf.getvalue().startswith('V5_CONNECTOR_STOP '))
                    event = json.loads(buf.getvalue().split(' ', 1)[1])
                    self.assertEqual(event['trigger'], trigger)
                    self.assertEqual(event['pid'], os.getpid())
                    self.assertEqual(event['child_pid'], child.pid)
                    self.assertEqual(event['end_ms'], end)
                    self.assertLessEqual(event['entered_ns'], event['observed_ns'])
                    self.assertLessEqual(event['observed_ns'], event['reaped_ns'])
                    self.assertEqual(event['kill_requested'], trigger != 'child_exit')
                    self.assertEqual(event['child_returncode'], child.returncode)
                    self.assertEqual(child.returncode, 1 if trigger == 'child_exit' else -9)
                    self.assertEqual(event['observed_ns'] >= event['deadline_ns'] or
                                     event['observed_ms'] >= end, trigger == 'deadline')
                finally:
                    os.close(fd)
                    receiver.terminate()
                    child.terminate()

    def test_expired_and_over_budget(self):
        now = connector['millis']()
        for value in [f'10 12 {now - 100} {now}', f'10 12 {now} {now + 86400001}', '1 0 0 0']:
            with self.assertRaises(ValueError):
                connector['window'](value)

    def test_independent_cutoff(self):
        for reason in ['expiration', 'receiver']:
            with self.subTest(reason=reason), subprocess.Popen(['/bin/sleep','4']) as receiver, \
                    subprocess.Popen(['/bin/sleep','4']) as child:
                fd = os.pidfd_open(receiver.pid)
                try:
                    now = connector['millis']()
                    end = now + (200 if reason == 'expiration' else 3000)
                    if reason == 'receiver':
                        receiver.terminate()
                        receiver.wait()
                    start = time.monotonic()
                    self.assertEqual(connector['supervise'](child,fd,now,end),1)
                    self.assertEqual(child.returncode,-9)
                    if reason == 'expiration':
                        self.assertIsNone(receiver.poll())
                        self.assertGreaterEqual(connector['millis'](),end)
                    self.assertLess(time.monotonic()-start,1.5)
                finally:
                    os.close(fd)
                    receiver.terminate()
                    child.terminate()


class GracefulClose(unittest.TestCase):
    # Use a real child and pidfd. Only the schedule is compressed.
    def close_case(self, behavior, *, receiver_dies=False):
        script = """
import os, signal, sys, time
def stop(*args):
    print('term', flush=True)
    if sys.argv[1]=='drain':
        time.sleep(.035)
        sys.exit(0)
    if sys.argv[1]=='error':
        sys.exit(17)
    if sys.argv[1]=='receiver':
        os.kill(int(sys.argv[2]),signal.SIGTERM)
signal.signal(signal.SIGTERM,stop)
print('ready',flush=True)
time.sleep(5)
"""
        import sys
        with subprocess.Popen(['/bin/sleep','5']) as receiver, subprocess.Popen(
                [sys.executable,'-IB','-c',script,behavior,str(receiver.pid)],
                stdout=subprocess.PIPE, text=True) as child:
            fd=os.pidfd_open(receiver.pid)
            try:
                self.assertEqual(child.stdout.readline(),'ready\n')
                buf=io.StringIO()
                now=connector['millis']()
                with patch.dict(connector['supervise'].__globals__, DRAIN_LEAD_MS=950, DRAIN_TIMEOUT_MS=500), redirect_stderr(buf):
                    rc=connector['supervise'](child,fd,now,now+1050)
                event=json.loads(buf.getvalue().split(' ',1)[1])
                self.assertEqual(child.stdout.read(),'term\n')
                self.assertEqual(event['child_returncode'],child.returncode)
                self.assertLess(event['term_ns'],event['observed_ns'])
                self.assertLess(event['observed_ns'],event['deadline_ns'])
                self.assertLessEqual(event['term_ms'],event['observed_ms'])
                if receiver_dies:
                    receiver.wait(timeout=1)
                else:
                    self.assertIsNone(receiver.poll())
                return rc,event
            finally:
                os.close(fd)
                receiver.terminate()
                child.kill()

    def test_success_requires_requested_drain_and_child_zero(self):
        rc,e=self.close_case('drain')
        self.assertEqual((rc,e['trigger'],e['kill_requested'],e['child_returncode']),(0,'drained',False,0))

    def test_stalled_child_is_reaped_before_the_independent_cutoff(self):
        rc,e=self.close_case('ignore')
        self.assertEqual((rc,e['trigger'],e['kill_requested'],e['child_returncode']),(1,'drain_timeout',True,-9))
        self.assertGreaterEqual(e['observed_ns'],e['drain_limit_ns'])

    def test_receiver_loss_interrupts_drain(self):
        rc,e=self.close_case('receiver', receiver_dies=True)
        self.assertEqual((rc,e['trigger'],e['kill_requested'],e['child_returncode']),(1,'receiver_exit',True,-9))

    def test_connector_failure_during_drain(self):
        rc,e=self.close_case('error')
        self.assertEqual((rc,e['trigger'],e['kill_requested'],e['child_returncode']),(1,'child_exit',False,17))

    def test_exit_zero_racing_with_term_is_not_a_drain(self):
        with subprocess.Popen(['/bin/sleep','3']) as receiver, subprocess.Popen(['/bin/sleep','.06']) as child:
            fd=os.pidfd_open(receiver.pid)
            try:
                now=connector['millis']()
                buf=io.StringIO()
                with patch.object(child,'terminate',side_effect=lambda: child.wait(timeout=1)), redirect_stderr(buf):
                    self.assertEqual(connector['supervise'](child,fd,now-41000,now+1000),1)
                event=json.loads(buf.getvalue().split(' ',1)[1])
                self.assertEqual(event['trigger'],'child_exit')
                self.assertIsNone(event['term_ns'])
                self.assertEqual(event['child_returncode'],0)
            finally:
                os.close(fd)
                receiver.terminate()
                child.kill()

    def test_unrequested_clean_exit_is_failure(self):
        with subprocess.Popen(['/bin/sleep','2']) as receiver, subprocess.Popen(['/bin/true']) as child:
            fd=os.pidfd_open(receiver.pid)
            try:
                self.assertEqual(child.wait(),0)
                now=connector['millis']()
                buf=io.StringIO()
                with redirect_stderr(buf):
                    self.assertEqual(connector['supervise'](child,fd,now,now+60000),1)
                event=json.loads(buf.getvalue().split(' ',1)[1])
                self.assertEqual(event['trigger'],'child_exit')
                self.assertIsNone(event['term_ns'])
            finally:
                os.close(fd)
                receiver.terminate()


class TerminalObservation(unittest.TestCase):
    """Move one boundary inside poll(), after a real TERM and clean exit."""

    def check_boundary(self, boundary, expected):
        import sys
        script = """
import signal, sys
signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
print('ready', flush=True)
signal.pause()
"""
        with subprocess.Popen(['/bin/sleep', '5']) as receiver, subprocess.Popen(
                [sys.executable, '-IB', '-c', script], stdout=subprocess.PIPE, text=True) as child:
            fd = os.pidfd_open(receiver.pid)
            try:
                self.assertEqual(child.stdout.readline(), 'ready\n')
                wall = 1_800_000_000_000
                tick = 1_000_000_000
                start, end = wall - 2000, wall + 39000
                hard = tick + 39_000_000_000
                drain = tick + 30_000_000_000
                terminate, poll = child.terminate, child.poll
                sent = crossed = False

                def send_term():
                    nonlocal sent
                    terminate()
                    sent = True

                def terminal_poll():
                    nonlocal tick, wall, crossed
                    if not sent or crossed:
                        return poll()
                    crossed = True
                    status = child.wait(timeout=2)
                    self.assertEqual(status, 0)
                    if boundary == 'drain':
                        tick = drain
                    elif boundary == 'hard_monotonic':
                        tick = hard
                    elif boundary == 'hard_wall':
                        wall = end
                    elif boundary == 'clock_rollback':
                        wall = start - 1
                    elif boundary == 'receiver':
                        receiver.terminate()
                        receiver.wait(timeout=1)
                    else:
                        self.assertEqual(boundary, 'just_before')
                        tick = drain - 1
                    return status

                buf = io.StringIO()
                with patch.dict(connector['supervise'].__globals__, millis=lambda: wall), \
                        patch.object(time, 'monotonic_ns', side_effect=lambda: tick), \
                        patch.object(child, 'terminate', side_effect=send_term), \
                        patch.object(child, 'poll', side_effect=terminal_poll), redirect_stderr(buf):
                    rc = connector['supervise'](child, fd, start, end)
                self.assertTrue(crossed)
                event = json.loads(buf.getvalue().split(' ', 1)[1])
                self.assertEqual((event['trigger'], rc), (expected, 0 if expected == 'drained' else 1))
                self.assertEqual((event['observed_ns'], event['observed_ms']), (tick, wall))
                self.assertEqual((event['deadline_ns'], event['drain_limit_ns']), (hard, drain))
                self.assertEqual((event['child_returncode'], event['kill_requested']), (0, False))
                self.assertIs(event['receiver_exited'], boundary == 'receiver')
            finally:
                os.close(fd)
                receiver.terminate()
                child.kill()

    def test_poll_crosses_drain_deadline(self):
        self.check_boundary('drain', 'drain_timeout')

    def test_poll_crosses_monotonic_hard_deadline(self):
        self.check_boundary('hard_monotonic', 'deadline')

    def test_poll_crosses_wall_hard_deadline(self):
        self.check_boundary('hard_wall', 'deadline')

    def test_poll_overlaps_receiver_exit(self):
        self.check_boundary('receiver', 'receiver_exit')

    def test_poll_overlaps_wall_rollback(self):
        self.check_boundary('clock_rollback', 'clock_before_start')

    def test_last_in_time_observation_can_succeed(self):
        self.check_boundary('just_before', 'drained')
