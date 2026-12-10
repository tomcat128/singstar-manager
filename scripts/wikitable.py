"""Minimal MediaWiki table parser used to build the SingStar catalog.

Handles rowspan/colspan, inline `||` cells, header cells, and strips the most
common templates / links so that only readable text remains.
"""
import html
import re


def _strip_balanced(text, open_tok, close_tok, repl):
    """Replace innermost balanced constructs repeatedly using repl(inner)."""
    pat = re.compile(re.escape(open_tok) + r"((?:(?!" + re.escape(open_tok) + r").)*?)" + re.escape(close_tok), re.S)
    prev = None
    while prev != text:
        prev = text
        text = pat.sub(lambda m: repl(m.group(1)), text)
    return text


def _template(inner):
    parts = [p.strip() for p in _split_cells(inner, "|")]
    name = parts[0].lower()
    args = [p for p in parts[1:] if "=" not in p or p.startswith("[") or p.startswith('"')]
    if name in ("yes", "y", "ja", "sí", "si", "si2", "won", "check", "tick", "✓", "included"):
        return "\x01YES\x01"
    if name in ("no", "n", "nein", "x", "cross", "✗", "not included"):
        return "\x01NO\x01"
    if name in ("sort", "sortname", "nts", "sorttext"):
        return args[-1] if args else ""
    if name in ("tc", "color", "colored"):
        return args[0] if args else ""
    if name in ("nowrap", "small", "lang", "nobr", "big", "nobold", "nowiki"):
        return args[-1] if args else ""
    if name.startswith("flag") or len(name) == 3 and name.isupper():
        return ""
    return ""


def clean(text):
    if text is None:
        return ""
    t = text
    t = re.sub(r"<!--.*?-->", "", t, flags=re.S)
    t = re.sub(r"<ref[^>/]*/>", "", t)
    t = re.sub(r"<ref[^>]*>.*?</ref>", "", t, flags=re.S)
    t = _strip_balanced(t, "{{", "}}", _template)
    # [[target|label]] -> label ; [[target]] -> target
    t = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", t)
    t = re.sub(r"\[https?://\S+\s+([^\]]*)\]", r"\1", t)
    t = re.sub(r"\[https?://\S+\]", "", t)
    t = re.sub(r"<br\s*/?>", " / ", t)
    t = re.sub(r"<[^>]+>", "", t)
    t = t.replace("'''", "").replace("''", "")
    t = html.unescape(t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def _split_cells(line, sep):
    # Split on sep but not inside [[ ]] or {{ }}
    cells, buf, depth_sq, depth_cu, i = [], "", 0, 0, 0
    while i < len(line):
        if line.startswith("[[", i):
            depth_sq += 1; buf += "[["; i += 2; continue
        if line.startswith("]]", i):
            depth_sq = max(0, depth_sq - 1); buf += "]]"; i += 2; continue
        if line.startswith("{{", i):
            depth_cu += 1; buf += "{{"; i += 2; continue
        if line.startswith("}}", i):
            depth_cu = max(0, depth_cu - 1); buf += "}}"; i += 2; continue
        if depth_sq == 0 and depth_cu == 0 and line.startswith(sep, i):
            cells.append(buf); buf = ""; i += len(sep); continue
        buf += line[i]; i += 1
    cells.append(buf)
    return cells


def _cell_attrs(raw):
    """Split 'attrs | content' (single pipe outside brackets)."""
    parts = _split_cells(raw, "|")
    if len(parts) >= 2 and re.search(r"\b(rowspan|colspan|style|class|align|width|bgcolor|scope|data-sort-value)\s*=", parts[0]):
        attrs, content = parts[0], "|".join(parts[1:])
    elif len(parts) >= 2 and parts[0].strip() == "":
        attrs, content = "", "|".join(parts[1:])
    else:
        attrs, content = "", raw
    rs = re.search(r'rowspan\s*=\s*"?(\d+)', attrs)
    cs = re.search(r'colspan\s*=\s*"?(\d+)', attrs)
    return content, int(rs.group(1)) if rs else 1, int(cs.group(1)) if cs else 1


def parse_tables(wikitext):
    """Return list of tables: dict(start=offset, caption, rows=[[(is_header, text, raw)]])."""
    tables = []
    for m in re.finditer(r"^\{\|.*?^\|\}", wikitext, re.S | re.M):
        body = m.group(0)
        rows, cur, caption = [], None, ""
        for line in body.split("\n")[1:]:
            s = line.strip()
            if s.startswith("|}"):
                break
            if s.startswith("|+"):
                caption = clean(s[2:]); continue
            if s.startswith("|-"):
                if cur is not None:
                    rows.append(cur)
                cur = []; continue
            if cur is None:
                cur = []
            if s.startswith("!"):
                for c in _split_cells(s[1:], "!!"):
                    for c2 in _split_cells(c, "||"):
                        cur.append((True, c2))
            elif s.startswith("|"):
                for c in _split_cells(s[1:], "||"):
                    cur.append((False, c))
            elif cur:
                # continuation line of previous cell
                h, txt = cur[-1]
                cur[-1] = (h, txt + "\n" + line)
        if cur:
            rows.append(cur)
        # expand rowspan/colspan into a grid
        grid, pending = [], {}
        for r in rows:
            out, col = [], 0
            cells = list(r)
            ci = 0
            while ci < len(cells) or col in pending:
                if col in pending:
                    val, left = pending[col]
                    out.append(val)
                    if left <= 1:
                        del pending[col]
                    else:
                        pending[col] = (val, left - 1)
                    col += 1
                    continue
                is_h, raw = cells[ci]; ci += 1
                content, rs, cs = _cell_attrs(raw)
                val = (is_h, clean(content), content)
                for k in range(cs):
                    out.append(val)
                    if rs > 1:
                        pending[col] = (val, rs - 1)
                    col += 1
            if out:
                grid.append(out)
        tables.append(dict(start=m.start(), caption=caption, rows=grid))
    return tables


def sections(wikitext):
    """Yield (level, heading, start, end) for every heading."""
    hs = [(len(m.group(1)), clean(m.group(2)), m.start()) for m in re.finditer(r"^(={2,5})\s*(.*?)\s*\1\s*$", wikitext, re.M)]
    for i, (lvl, h, st) in enumerate(hs):
        en = len(wikitext)
        for lvl2, _, st2 in hs[i + 1:]:
            if lvl2 <= lvl:
                en = st2; break
        yield lvl, h, st, en
