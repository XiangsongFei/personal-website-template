"""Unprivileged, no network. Exercise the actual watchdog against two disposable children."""
import os
import runpy
import subprocess
import time
import unittest
from pathlib import Path

connector = runpy.run_path(str(Path(__file__).with_name('business-connector.py')))


class BusinessWindow(unittest.TestCase):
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
