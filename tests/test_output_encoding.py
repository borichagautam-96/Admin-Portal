"""
Cross-site scripting regression gate.

1. Static check: every data interpolation inside an HTML template in the UI code
   goes through esc() (or is a known markup fragment). A new unescaped
   `${user.value}` in a template fails this test.
2. No inline event handlers or inline scripts exist (the Content-Security-Policy
   forbids them); handlers are data-on* attributes run by js/handlers.js.
3. The esc() / jsArg() helpers and the handler engine are exercised with hostile
   input in node.
"""

import glob
import os
import re
import shutil
import subprocess
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC = os.path.join(ROOT, 'portal', 'static')
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import output_encoding  # noqa: E402


def read(path):
    with open(path, encoding='utf-8') as fh:
        return fh.read()


class OutputEncodingTests(unittest.TestCase):
    def ui_files(self):
        return sorted(glob.glob(os.path.join(STATIC, 'js', 'components', '*.js')) + [os.path.join(STATIC, 'js', 'app.js')])

    def test_every_html_interpolation_is_escaped(self):
        problems = []
        for path in self.ui_files():
            for line, text in output_encoding.unescaped_interpolations(path):
                problems.append(f'{os.path.relpath(path, ROOT)}:{line}: {text}')
        self.assertEqual(problems, [], 'unescaped interpolation(s) in HTML templates:\n' + '\n'.join(problems))

    def test_no_inline_event_handlers_or_scripts(self):
        inline_attr = re.compile(r'''\son(?:click|change|input|submit|keydown|keyup|load|error|focus|blur|mouse\w+)\s*=\s*["']''')
        problems = []
        for path in glob.glob(os.path.join(STATIC, 'js', '**', '*.js'), recursive=True) + [os.path.join(STATIC, 'index.html')]:
            if os.path.basename(path) == 'handlers.js':
                continue
            for number, line in enumerate(read(path).splitlines(), 1):
                if inline_attr.search(line) and 'data-on' not in line.split('on', 1)[0][-8:]:
                    stripped = re.sub(r'data-on\w+\s*=', '', line)
                    if inline_attr.search(stripped):
                        problems.append(f'{os.path.relpath(path, ROOT)}:{number}: {line.strip()[:110]}')
        self.assertEqual(problems, [], 'inline handler(s) found; use data-onclick etc.:\n' + '\n'.join(problems))
        html = read(os.path.join(STATIC, 'index.html'))
        self.assertEqual(re.findall(r'<script(?![^>]*\bsrc=)[^>]*>', html), [], 'inline <script> in index.html')
        self.assertNotIn('javascript:', html.lower())

    def test_no_inline_handler_interpolates_a_quoted_string(self):
        """'${x}' inside data-onclick="..." is a JS-string injection; use jsArg(x) instead."""
        pattern = re.compile(r'data-on(?:click|change|input|submit)="[^"]*\'\$\{(?!esc\(escape\()')
        problems = []
        for path in glob.glob(os.path.join(STATIC, 'js', 'components', '*.js')):
            for number, line in enumerate(read(path).splitlines(), 1):
                if pattern.search(line):
                    problems.append(f'{os.path.basename(path)}:{number}: {line.strip()[:120]}')
        self.assertEqual(problems, [])

    def test_csp_forbids_inline_script_and_third_party_hosts(self):
        from portal import server  # noqa: F401  (imported lazily: it reads the environment)
        csp = server.CSP
        script_src = [d for d in csp.split(';') if d.strip().startswith('script-src')][0]
        self.assertNotIn('unsafe-inline', script_src)
        self.assertNotIn('unsafe-eval', csp)
        self.assertNotIn('http', csp)
        self.assertIn("frame-ancestors 'none'", csp)

    @unittest.skipUnless(shutil.which('node'), 'node is not installed')
    def test_helpers_withstand_hostile_input(self):
        for script in ('test_output_encoding.js', 'test_handlers.js'):
            result = subprocess.run(['node', os.path.join(ROOT, 'tests', script)], capture_output=True, text=True, timeout=60)
            self.assertEqual(result.returncode, 0, script + '\n' + result.stdout + result.stderr)


if __name__ == '__main__':
    unittest.main()
