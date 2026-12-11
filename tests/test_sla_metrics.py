"""
SLA figures on the Reports and Dashboard screens come from real requests and their audit log, never from fixed numbers:
nothing to measure -> no value (the screen shows a dash); a first response inside the allowed time meets the SLA; a late response
or a request still waiting past the allowed time breaches it; drafts and brand-new requests are not counted.
"""
import os
import sqlite3
import sys
import unittest
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from portal import analytics  # noqa: E402

NOW = datetime(2026, 11, 21, 12, 0, 0)
FMT = '%Y-%m-%d %H:%M:%S'


def at(hours_ago):
    return (NOW - timedelta(hours=hours_ago)).strftime(FMT)


class SlaMetricsTests(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(':memory:')
        self.conn.executescript("""
            CREATE TABLE requests (id INTEGER PRIMARY KEY, status TEXT, created_at TEXT);
            CREATE TABLE audit_logs (id INTEGER PRIMARY KEY, request_id INTEGER, action TEXT, created_at TEXT);
        """)

    def add(self, created_hours_ago, status='SUBMITTED', responded_after_hours=None, action='APPROVE'):
        cur = self.conn.execute('INSERT INTO requests (status, created_at) VALUES (?, ?)', (status, at(created_hours_ago)))
        if responded_after_hours is not None:
            answered = NOW - timedelta(hours=created_hours_ago) + timedelta(hours=responded_after_hours)
            self.conn.execute('INSERT INTO audit_logs (request_id, action, created_at) VALUES (?, ?, ?)', (cur.lastrowid, action, answered.strftime(FMT)))
        return cur.lastrowid

    def metrics(self):
        return analytics.sla_metrics(self.conn, sla_hours=48, now=NOW)

    def test_nothing_to_measure_gives_no_value_instead_of_a_made_up_figure(self):
        m = self.metrics()
        self.assertIsNone(m['sla_met_pct'])
        self.assertIsNone(m['avg_response_mins'])
        self.assertIsNone(m['sla_breached_pct'])
        self.assertEqual(m['responded'], 0)

    def test_a_quick_response_meets_the_sla(self):
        self.add(100, responded_after_hours=1)
        m = self.metrics()
        self.assertEqual(m['sla_met_pct'], 100.0)
        self.assertEqual(m['sla_breached_pct'], 0.0)
        self.assertEqual(m['avg_response_mins'], 60)

    def test_a_late_response_breaches_it(self):
        self.add(200, responded_after_hours=60)
        self.assertEqual(self.metrics()['sla_met_pct'], 0.0)

    def test_a_request_still_waiting_past_the_allowed_time_breaches_it(self):
        self.add(72)                                          # 3 days, nobody has responded
        m = self.metrics()
        self.assertEqual(m['sla_met_pct'], 0.0)
        self.assertIsNone(m['avg_response_mins'], 'there is no response time to average')

    def test_a_new_request_still_inside_the_window_is_not_counted_yet(self):
        self.add(5)
        self.assertIsNone(self.metrics()['sla_met_pct'])

    def test_drafts_are_ignored(self):
        self.add(500, status='DRAFT')
        self.assertIsNone(self.metrics()['sla_met_pct'])

    def test_the_figures_mix_correctly(self):
        self.add(100, responded_after_hours=2)                # met, 120 min
        self.add(100, responded_after_hours=4)                # met, 240 min
        self.add(300, responded_after_hours=70)               # late
        self.add(80)                                          # waiting too long
        self.add(3)                                           # new: not counted
        m = self.metrics()
        self.assertEqual(m['sla_met_pct'], 50.0)
        self.assertEqual(m['sla_breached_pct'], 50.0)
        self.assertEqual(m['avg_response_mins'], round((120 + 240 + 70 * 60) / 3))
        self.assertEqual(m['responded'], 3)

    def test_only_real_responses_count(self):
        self.add(100, responded_after_hours=1, action='CREATE_REQUEST')    # raising it is not a response
        self.add(100, responded_after_hours=1, action='UPLOAD_ATTACHMENT')
        m = self.metrics()
        self.assertEqual(m['responded'], 0, 'neither action is a response')
        self.assertEqual(m['sla_met_pct'], 0.0, 'so both requests are still waiting after the allowed time')
        self.add(100, responded_after_hours=3, action='REJECT')
        self.add(100, responded_after_hours=3, action='RETURN_FOR_CORRECTION')
        self.add(100, responded_after_hours=3, action='ASSIGN')
        self.assertEqual(self.metrics()['responded'], 3)


if __name__ == '__main__':
    unittest.main()
