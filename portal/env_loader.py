"""
Tiny .env loader (no external dependency).

Reads KEY=VALUE lines from a `.env` file next to the application and puts them
into os.environ. Variables that are already set in the real environment win, so
Docker / Windows service settings always override the file.
Import this module before anything that reads os.environ at import time.
"""

import os

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_ENV_PATH = os.path.join(PROJECT_ROOT, '.env')


def load(path=_ENV_PATH):
    if not os.path.isfile(path):
        return
    with open(path, encoding='utf-8') as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, _, value = line.partition('=')
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value


load()
