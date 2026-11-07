"""
Run every test module in its own process (they each prepare their own isolated
database and environment, so they must not share one interpreter).

    python tests/run_all.py
"""
import glob
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def main():
    failed = []
    for path in sorted(glob.glob(os.path.join(HERE, 'test_*.py'))):
        module = 'tests.' + os.path.splitext(os.path.basename(path))[0]
        print(f'\n=== {module}', flush=True)
        result = subprocess.run([sys.executable, '-m', 'unittest', module], cwd=ROOT)
        if result.returncode != 0:
            failed.append(module)
    print('\n' + ('ALL TEST MODULES PASSED' if not failed else 'FAILED: ' + ', '.join(failed)))
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
