"""
Generate the dark-theme rules for colours that templates write INLINE (style="background-color: #EFF6FF; ...").

Why a generator: an inline style can reach the page in two spellings. As written in the template it is
`background-color: #EFF6FF`; once any script touches that element's style (show / hide, animation helpers)
the browser re-serialises the attribute as `background-color: rgb(239, 246, 255)`. A selector that only knows the
hex spelling silently stops matching and the pale colour comes back. Every colour below is therefore matched in
all of its spellings (hex with and without a space after the colon, and the rgb() form).

usage:  python scripts/gen_dark_inline_colours.py          rewrite the generated block in css/dark.css
        python scripts/gen_dark_inline_colours.py --check  exit 1 when the block in dark.css is out of date
"""
import os
import re
import sys

CSS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'portal', 'static', 'css', 'dark.css')
BEGIN = '/* BEGIN generated: inline colours (scripts/gen_dark_inline_colours.py) */'
END = '/* END generated: inline colours */'

# pale backgrounds -> what to paint in dark
BACKGROUNDS = [
    (['#EFF6FF', '#E8EEF6', '#F0F7FF'], 'rgba(59, 130, 246, 0.14)'),
    (['#ECFDF5', '#F0FDF4', '#DCFCE7'], 'rgba(16, 185, 129, 0.14)'),
    (['#FEF2F2', '#FEE2E2'], 'rgba(239, 68, 68, 0.14)'),
    (['#FEF3C7', '#FFFBEB'], 'rgba(245, 158, 11, 0.14)'),
    (['#F5F3FF', '#EDE9FE'], 'rgba(139, 92, 246, 0.16)'),
    (['#F8FAFC'], 'var(--bg-subtle)'),
    (['#FFFFFF'], 'var(--bg-surface)'),
    (['#E2E8F0'], 'var(--border-strong)'),
]
# pale borders: `border: 1px solid #BFDBFE` and `border-color: #93C5FD`
BORDERS = [
    (['#BFDBFE', '#93C5FD'], 'rgba(96, 165, 250, 0.4)'),
    (['#BBF7D0', '#A7F3D0'], 'rgba(52, 211, 153, 0.35)'),
    (['#FECACA'], 'rgba(248, 113, 113, 0.35)'),
    (['#FDE68A'], 'rgba(251, 191, 36, 0.35)'),
    (['#E2E8F0'], 'var(--border-strong)'),
]
# dark text that was meant for a pale box -> light text for a dark one
TEXT = [
    (['#1E40AF', '#1D4ED8', '#174C86'], '#93C5FD', ''),
    (['#991B1B', '#B91C1C', '#C73E3E'], '#FCA5A5', ''),
    (['#065F46', '#047857'], '#6EE7B7', ''),
    (['#15803D'], '#86EFAC', ''),
    (['#92400E', '#B45309'], '#FCD34D', ''),
    (['#5B21B6', '#6D28D9'], '#C4B5FD', ''),
    (['#059669'], '#34D399', ':not(.kpi-value)'),     # .kpi-value is already brightened by a filter
    (['#DC2626'], '#F87171', ':not(.kpi-value)'),
    (['#0066CC'], '#60A5FA', ''),
]


# the billing matrix paints each group's heading and numbers in its own colour, tuned for white
SCOPED_TEXT = [
    ('.billing-matrix-table', ['#D97706'], '#FBBF24'),
    ('.billing-matrix-table', ['#7C3AED'], '#C4B5FD'),
    ('.billing-matrix-table', ['#0F766E'], '#5EEAD4'),
    ('.billing-matrix-table', ['#4D7C0F'], '#BEF264'),
]


def rgb(hex_):
    h = hex_.lstrip('#')
    return 'rgb(%d, %d, %d)' % (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def attr(prop_prefix, hex_):
    """Attribute selectors for one colour in every spelling (case-insensitive)."""
    forms = [prop_prefix + ' ' + hex_, prop_prefix + hex_, prop_prefix + ' ' + rgb(hex_)]
    return ['[style*="%s" i]' % f for f in forms]


def selector_list(attrs, extra=''):
    return ',\n'.join('[data-theme="dark"] %s%s' % (a, extra) for a in attrs)


def build():
    out = [BEGIN, '/* pale backgrounds -> translucent tints that sit on a dark surface */']
    for hexes, paint in BACKGROUNDS:
        attrs = []
        for h in hexes:
            attrs += attr('background-color:', h) + attr('background:', h)
        out.append('%s {\n  background: %s !important;\n}' % (selector_list(attrs), paint))
    out.append('/* pale borders that go with them */')
    for hexes, paint in BORDERS:
        attrs = []
        for h in hexes:
            attrs += ['[style*="solid %s" i]' % h, '[style*="solid %s" i]' % rgb(h)]
            attrs += attr('border-color:', h)
        out.append('%s {\n  border-color: %s !important;\n}' % (selector_list(attrs), paint))
    out.append('/* dark text meant for a pale box -> light text for a dark one */')
    for hexes, paint, extra in TEXT:
        attrs = []
        for h in hexes:
            attrs += attr('color:', h)
        out.append('%s {\n  color: %s !important;\n}' % (selector_list(attrs, extra), paint))
    out.append('/* group colours inside the billing matrix */')
    for scope, hexes, paint in SCOPED_TEXT:
        attrs = []
        for h in hexes:
            attrs += attr('color:', h)
        selectors = ',\n'.join('[data-theme="dark"] %s %s' % (scope, a) for a in attrs)
        out.append('%s {\n  color: %s !important;\n}' % (selectors, paint))
    out.append(END)
    return '\n'.join(out)


def main():
    text = open(CSS, encoding='utf-8').read()
    block = build()
    if BEGIN in text:
        new = re.sub(re.escape(BEGIN) + r'.*?' + re.escape(END), lambda m: block, text, flags=re.S)
    else:
        sys.exit('markers not found in dark.css; add them first')
    if '--check' in sys.argv:
        if new != text:
            print('dark.css is out of date: run python scripts/gen_dark_inline_colours.py')
            sys.exit(1)
        print('dark.css inline-colour block is up to date')
        return
    open(CSS, 'w', encoding='utf-8', newline='').write(new)
    print('rewrote the generated block in dark.css (%d lines)' % block.count('\n'))


if __name__ == '__main__':
    main()
