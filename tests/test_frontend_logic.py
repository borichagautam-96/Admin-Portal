"""
Front-end logic and page wiring.

1. Runs the node tests for the new screens (charts, availability, search, analytics, dashboard / Book again).
2. Checks index.html: every local script and stylesheet exists, scripts load in an order that works,
   and the new components are actually included.
"""

import os
import re
import shutil
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC = os.path.join(ROOT, 'portal', 'static')

NODE_TESTS = ('test_charts.js', 'test_availability.js', 'test_search_ui.js', 'test_analytics_ui.js', 'test_dashboard_ui.js')


def index_html():
    with open(os.path.join(STATIC, 'index.html'), encoding='utf-8') as fh:
        return fh.read()


class FrontEndLogicTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which('node'), 'node is not installed')
    def test_node_suites_pass(self):
        for script in NODE_TESTS:
            result = subprocess.run(['node', os.path.join(ROOT, 'tests', script)], capture_output=True, text=True, timeout=120)
            self.assertEqual(result.returncode, 0, f'{script}\n{result.stdout}\n{result.stderr}')

    def test_every_local_asset_in_index_html_exists(self):
        html = index_html()
        refs = re.findall(r'<script[^>]+src="([^"]+)"', html) + re.findall(r'<link[^>]+href="([^"]+)"', html)
        local = [r.split('?')[0] for r in refs if not re.match(r'^(https?:)?//', r)]
        self.assertGreater(len(local), 20)
        missing = [r for r in local if not os.path.isfile(os.path.join(STATIC, r))]
        self.assertEqual(missing, [], 'index.html references files that do not exist')

    def test_new_pieces_are_included_and_ordered(self):
        html = index_html()
        scripts = [s.split('?')[0] for s in re.findall(r'<script[^>]+src="([^"]+)"', html)]
        for needed in ('js/charts.js', 'js/components/availability.js', 'js/components/search.js', 'js/components/analytics.js'):
            self.assertIn(needed, scripts, needed + ' is not loaded')
            self.assertEqual(scripts.count(needed), 1, needed + ' is loaded more than once')
        order = {name: i for i, name in enumerate(scripts)}
        # helpers must exist before the code that calls them at load time or on first use
        self.assertLess(order['js/security.js'], order['js/charts.js'])
        self.assertLess(order['js/charts.js'], order['js/components/analytics.js'])
        self.assertLess(order['js/components/reports.js'], order['js/components/analytics.js'])
        self.assertLess(order['js/components/conference.js'], order['js/components/availability.js'])
        self.assertLess(order['js/api.js'], order['js/components/search.js'])
        self.assertLess(order['js/components/search.js'], order['js/app.js'])
        css = [c.split('?')[0] for c in re.findall(r'<link[^>]+href="([^"]+\.css[^"]*)"', html)]
        self.assertEqual(css[-5:], ['css/dashboard.css', 'css/features.css', 'css/dark.css', 'css/depth.css', 'css/buttons.css'], 'the new styles load last so they win')

    def test_glass_ui_is_wired_and_there_is_one_theme_switch(self):
        html = index_html()
        css = [c.split('?')[0] for c in re.findall(r'<link[^>]+href="([^"]+\.css[^"]*)"', html)]
        scripts = [s.split('?')[0] for s in re.findall(r'<script[^>]+src="([^"]+)"', html)]
        self.assertIn('css/glass.css', css)
        self.assertIn('js/glass.js', scripts)
        self.assertLess(css.index('css/glass.css'), css.index('css/dashboard.css'), 'glass first, then the feature styles')
        self.assertLess(scripts.index('js/boot.js'), scripts.index('js/glass.js'))
        self.assertNotIn('themeToggleBtn', html, 'glass.js provides the only theme switch')
        with open(os.path.join(STATIC, 'js', 'boot.js'), encoding='utf-8') as fh:
            boot = fh.read()
        self.assertIn('glass_theme', boot)
        self.assertNotIn('AppTheme', boot)

    def test_search_button_and_shortcut_are_wired(self):
        html = index_html()
        self.assertIn('id="globalSearchBtn"', html)
        self.assertIn('data-onclick="SearchComponent.open()"', html)
        with open(os.path.join(STATIC, 'js', 'app.js'), encoding='utf-8') as fh:
            self.assertIn('SearchComponent.init()', fh.read())

    def test_every_data_onclick_target_is_a_known_component(self):
        """A handler that names a component the page never defines fails silently for the user."""
        defined = set()
        for dirpath, _dirs, files in os.walk(os.path.join(STATIC, 'js')):
            for name in files:
                if name.endswith('.js'):
                    with open(os.path.join(dirpath, name), encoding='utf-8') as fh:
                        defined.update(re.findall(r'window\.([A-Z]\w*Component)\s*=', fh.read()))
        used = set()
        for dirpath, _dirs, files in os.walk(os.path.join(STATIC, 'js', 'components')):
            for name in files:
                with open(os.path.join(dirpath, name), encoding='utf-8') as fh:
                    text = fh.read()
                for attr in re.findall(r'data-on\w+="([^"]*)"', text):
                    used.update(re.findall(r'(?<![\w.])([A-Z]\w*Component)\.', attr))
        used.update(re.findall(r'(?<![\w.])([A-Z]\w*Component)\.', ' '.join(re.findall(r'data-on\w+="([^"]*)"', index_html()))))
        self.assertEqual(sorted(used - defined), [], 'handlers refer to components that are never defined')


if __name__ == '__main__':
    unittest.main()
