"""
Output-encoding codemod.

For every template literal that builds HTML, wrap each data interpolation
${expr} in esc(expr). Interpolations that produce markup (nested templates,
.map(...).join(...) of templates, calls to render helpers) are left alone; the
templates inside them are processed on their own.

usage: python scripts/output_encoding.py --check portal/static/js/components/*.js   (fails on any unescaped interpolation)
       python scripts/output_encoding.py <js file> --write         (escapes them in place)
"""
import re
import sys

HTML_RE = re.compile(r'<[a-zA-Z/!]')
REGEX_PREV_WORDS = {'return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'yield', 'await'}

# helpers that return markup (left unescaped); everything else that is a call gets esc()
MARKUP_CALL = re.compile(r'^(?:this|[A-Z]\w*Component|window\.[A-Z]\w*Component)\.(?:render\w*|stepHead|\w*Html\w*|\w*Markup\w*|build\w*(?:Html|Row|Card)\w*)\(')

report = []


def skip_string(s, i):
    q = s[i]
    j = i + 1
    while j < len(s):
        if s[j] == '\\':
            j += 2
            continue
        if s[j] == q:
            return j + 1
        j += 1
    return j


def skip_regex(s, i):
    j = i + 1
    in_class = False
    while j < len(s):
        c = s[j]
        if c == '\\':
            j += 2
            continue
        if c == '[':
            in_class = True
        elif c == ']':
            in_class = False
        elif c == '/' and not in_class:
            j += 1
            while j < len(s) and s[j].isalpha():
                j += 1
            return j
        elif c == '\n':
            return i + 1  # not a regex after all
        j += 1
    return j


def regex_allowed(prev_sig, prev_word):
    if prev_sig == '':
        return True
    if prev_sig in '(,=:[!&|?{};+-*%<>~^':
        return True
    if prev_sig == 'w' and prev_word in REGEX_PREV_WORDS:
        return True
    return False


def find_expr_end(s, i):
    """i is just after '${'. Returns index of the matching '}'."""
    depth = 0
    prev_sig, prev_word = '', ''
    n = len(s)
    while i < n:
        c = s[i]
        if c == '/' and i + 1 < n and s[i + 1] == '/':
            i = s.find('\n', i)
            i = n if i < 0 else i
            continue
        if c == '/' and i + 1 < n and s[i + 1] == '*':
            i = s.find('*/', i + 2) + 2
            continue
        if c in '\'"':
            i = skip_string(s, i)
            prev_sig = 's'
            continue
        if c == '`':
            _, i = split_template(s, i)
            prev_sig = 't'
            continue
        if c == '/' and regex_allowed(prev_sig, prev_word):
            j = skip_regex(s, i)
            if j > i + 1:
                i = j
                prev_sig = 'r'
                continue
        if c == '{':
            depth += 1
        elif c == '}':
            if depth == 0:
                return i
            depth -= 1
        if c.isalnum() or c in '_$':
            j = i
            while j < n and (s[j].isalnum() or s[j] in '_$'):
                j += 1
            prev_sig, prev_word = 'w', s[i:j]
            i = j
            continue
        if not c.isspace():
            prev_sig = c
        i += 1
    return n


def split_template(s, i):
    """s[i] is a backtick. Returns (segments, index after closing backtick).
    segments: list of ('s', raw static text) / ('e', raw expression text)."""
    segs = []
    j = i + 1
    buf = []
    n = len(s)
    while j < n:
        c = s[j]
        if c == '\\':
            buf.append(s[j:j + 2])
            j += 2
            continue
        if c == '`':
            segs.append(('s', ''.join(buf)))
            return segs, j + 1
        if c == '$' and j + 1 < n and s[j + 1] == '{':
            segs.append(('s', ''.join(buf)))
            buf = []
            end = find_expr_end(s, j + 2)
            segs.append(('e', s[j + 2:end]))
            j = end + 1
            continue
        buf.append(c)
        j += 1
    segs.append(('s', ''.join(buf)))
    return segs, n


def transform_code(code, html_ctx):
    """Process every template literal found in a piece of JS code."""
    out = []
    i = 0
    n = len(code)
    prev_sig, prev_word = '', ''
    while i < n:
        c = code[i]
        if c == '/' and i + 1 < n and code[i + 1] == '/':
            j = code.find('\n', i)
            j = n if j < 0 else j
            out.append(code[i:j])
            i = j
            continue
        if c == '/' and i + 1 < n and code[i + 1] == '*':
            j = code.find('*/', i + 2) + 2
            out.append(code[i:j])
            i = j
            continue
        if c in '\'"':
            j = skip_string(code, i)
            out.append(code[i:j])
            i = j
            prev_sig = 's'
            continue
        if c == '`':
            segs, j = split_template(code, i)
            out.append(transform_template(segs, html_ctx))
            i = j
            prev_sig = 't'
            continue
        if c == '/' and regex_allowed(prev_sig, prev_word):
            j = skip_regex(code, i)
            if j > i + 1:
                out.append(code[i:j])
                i = j
                prev_sig = 'r'
                continue
        if c.isalnum() or c in '_$':
            j = i
            while j < n and (code[j].isalnum() or code[j] in '_$'):
                j += 1
            prev_sig, prev_word = 'w', code[i:j]
            out.append(code[i:j])
            i = j
            continue
        if not c.isspace():
            prev_sig = c
        out.append(c)
        i += 1
    return ''.join(out)


def transform_template(segs, inherit):
    html = inherit or any(HTML_RE.search(t) for k, t in segs if k == 's')
    parts = ['`']
    for k, t in segs:
        if k == 's':
            parts.append(t)
        else:
            e = transform_code(t, html)          # nested templates first
            if html:
                e = wrap(e)
            parts.append('${' + e + '}')
    parts.append('`')
    return ''.join(parts)


# ----------------------------------------------------------------- expression analysis
def top_level_split(e, ops):
    """Find first top-level occurrence of any op in ops (list of strings). Returns index or -1."""
    depth = 0
    i = 0
    n = len(e)
    prev_sig, prev_word = '', ''
    while i < n:
        c = e[i]
        if c in '\'"':
            i = skip_string(e, i)
            prev_sig = 's'
            continue
        if c == '`':
            _, i = split_template(e, i)
            prev_sig = 't'
            continue
        if c == '/' and regex_allowed(prev_sig, prev_word):
            j = skip_regex(e, i)
            if j > i + 1:
                i = j
                prev_sig = 'r'
                continue
        if c in '([{':
            depth += 1
        elif c in ')]}':
            depth -= 1
        elif depth == 0:
            for op in ops:
                if e.startswith(op, i):
                    return i
        if c.isalnum() or c in '_$':
            j = i
            while j < n and (e[j].isalnum() or e[j] in '_$'):
                j += 1
            prev_sig, prev_word = 'w', e[i:j]
            i = j
            continue
        if not c.isspace():
            prev_sig = c
        i += 1
    return -1


def split_ternary(e):
    """cond ? a : b at top level -> (cond, a, b) or None."""
    # find a '?' that is not '?.' and not '??'
    depth = 0
    i = 0
    n = len(e)
    q = -1
    prev_sig, prev_word = '', ''
    while i < n:
        c = e[i]
        if c in '\'"':
            i = skip_string(e, i)
            prev_sig = 's'
            continue
        if c == '`':
            _, i = split_template(e, i)
            prev_sig = 't'
            continue
        if c == '/' and regex_allowed(prev_sig, prev_word):
            j = skip_regex(e, i)
            if j > i + 1:
                i = j
                prev_sig = 'r'
                continue
        if c in '([{':
            depth += 1
        elif c in ')]}':
            depth -= 1
        elif depth == 0 and c == '?':
            nxt = e[i + 1] if i + 1 < n else ''
            if nxt == '?':
                i += 2
                continue
            if nxt == '.' and i + 2 < n and not e[i + 2].isdigit():
                i += 2
                continue
            q = i
            break
        if c.isalnum() or c in '_$':
            j = i
            while j < n and (e[j].isalnum() or e[j] in '_$'):
                j += 1
            prev_sig, prev_word = 'w', e[i:j]
            i = j
            continue
        if not c.isspace():
            prev_sig = c
        i += 1
    if q < 0:
        return None
    # matching ':' accounting for nested ternaries
    depth = 0
    nest = 0
    i = q + 1
    prev_sig, prev_word = '?', ''
    while i < n:
        c = e[i]
        if c in '\'"':
            i = skip_string(e, i)
            prev_sig = 's'
            continue
        if c == '`':
            _, i = split_template(e, i)
            prev_sig = 't'
            continue
        if c == '/' and regex_allowed(prev_sig, prev_word):
            j = skip_regex(e, i)
            if j > i + 1:
                i = j
                prev_sig = 'r'
                continue
        if c in '([{':
            depth += 1
        elif c in ')]}':
            depth -= 1
        elif depth == 0:
            if c == '?':
                nxt = e[i + 1] if i + 1 < n else ''
                if nxt == '?':
                    i += 2
                    continue
                if nxt == '.' and i + 2 < n and not e[i + 2].isdigit():
                    i += 2
                    continue
                nest += 1
            elif c == ':':
                if nest == 0:
                    return e[:q].strip(), e[q + 1:i].strip(), e[i + 1:].strip()
                nest -= 1
        if c.isalnum() or c in '_$':
            j = i
            while j < n and (e[j].isalnum() or e[j] in '_$'):
                j += 1
            prev_sig, prev_word = 'w', e[i:j]
            i = j
            continue
        if not c.isspace():
            prev_sig = c
        i += 1
    return None


LITERAL = re.compile(r"""^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false|null|undefined)$""")


def is_literal(e):
    return bool(LITERAL.match(e))


def wrap(e):
    e = e.strip()
    if not e or is_literal(e):
        return e
    if re.match(r'^(?:esc|jsArg|escapeHtml)\(', e) and balanced_call(e):
        return e
    if e.startswith('(') and matching_paren(e, 0) == len(e) - 1:
        return '(' + wrap(e[1:-1]) + ')'      # parenthesised: judge what is inside
    t = split_ternary(e)
    if t:
        cond, a, b = t
        return f'{cond} ? {wrap(a)} : {wrap(b)}'
    if '`' in e:
        # markup. Operands that are plain data next to markup still get escaped.
        idx = top_level_split(e, ['||', '??'])
        if idx >= 0:
            op = e[idx:idx + 2]
            left, right = e[:idx], e[idx + 2:]
            return f'{wrap(left)} {op} {wrap(right)}'
        idx = top_level_split(e, ['&&'])
        if idx >= 0:
            return f'{e[:idx].strip()} && {wrap(e[idx + 2:])}'
        return e
    if '.map(' in e and ('.join(' in e) and re.search(r'\.map\(\s*\(?\w+', e):
        # list of rendered items: items are templates handled elsewhere, but a data list gets escaped
        if re.search(r'\.map\([^)]*=>\s*[^`]*\)\s*\.join', e) and '`' not in e:
            return f'esc({e})'
        report.append(('MAP-NO-TEMPLATE', e[:90]))
        return f'esc({e})'
    if MARKUP_CALL.match(e):
        report.append(('MARKUP-CALL left', e[:90]))
        return e
    if re.match(r'^icon\(', e):
        report.append(('ICON-CALL left', e[:60]))
        return e
    if e.startswith('typeBadges['):
        report.append(('MARKUP-LOOKUP left', e[:60]))
        return e
    if e in ('actions', 'tiles', 'options', 'garlandDesc', 'm.icon'):   # m.icon: constant SVG paths defined in hub.js
        report.append(('MARKUP-ID left', e))
        return e
    if re.match(r'^[A-Za-z_$][\w$]*(?:Html|HTML|Markup|Cells|Rows)$', e):
        report.append(('HTML-VAR left', e))
        return e
    return f'esc({e})'


def matching_paren(e, i):
    """Index of the ')' that closes the '(' at e[i], skipping strings and templates; -1 if none."""
    depth = 0
    k = i
    n = len(e)
    while k < n:
        c = e[k]
        if c in "'\"":
            k = skip_string(e, k)
            continue
        if c == '`':
            _, k = split_template(e, k)
            continue
        if c == '(':
            depth += 1
        elif c == ')':
            depth -= 1
            if depth == 0:
                return k
        k += 1
    return -1


def balanced_call(e):
    return matching_paren(e, e.index('(')) == len(e) - 1


def unescaped_interpolations(path):
    """Interpolations in HTML templates that are neither escaped nor known markup. Empty = clean."""
    src = open(path, encoding='utf-8').read()
    out = transform_code(src, False)
    if out == src:
        return []
    found = []
    for a, b in zip(src.splitlines(), out.splitlines()):
        if a != b:
            found.append((src.splitlines().index(a) + 1, a.strip()[:140]))
    return found or [(0, 'template changed')]


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if '--check' in sys.argv:
        bad = 0
        for path in args:
            for line, text in unescaped_interpolations(path):
                print(f'{path}:{line}: unescaped interpolation: {text}')
                bad += 1
        sys.exit(1 if bad else 0)
    path = args[0]
    src = open(path, encoding='utf-8').read()
    out = transform_code(src, False)
    if '--write' in sys.argv:
        open(path, 'w', encoding='utf-8', newline='').write(out)
    n_before = src.count('${')
    n_esc = out.count('${esc(')
    print(f'{path}: {n_before} interpolations, {n_esc} escaped')
    for kind, text in report:
        print(f'   [{kind}] {text}')


if __name__ == '__main__':
    main()
