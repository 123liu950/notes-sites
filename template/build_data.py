#!/usr/bin/env python3
"""通用笔记站构建脚本（模板文件，由 scripts/sync_template.py 同步到各站）。

在站点目录运行（Vercel 构建命令即 `python3 build_data.py`）：
  输入：index.json（items: index/title/duration_seconds/file_size_bytes/created_at/file）
        notes/NNN.md（每篇「笔记」Markdown 原文，file 字段指向它）
        index.html / styles.css / app.js（阅读器，模板同步而来）
  输出：dist/（Vercel Output Directory）
        dist/index.html, dist/styles.css, dist/app.js
        dist/data/index.json        [{slug, title, meta}]
        dist/data/notes/<slug>.json {slug, title, meta, html, headings, markdown}
        dist/data/search.json       [{slug, title, text}]
markdown 字段供页面「编辑正文」预填原文。

零第三方依赖。用法：python3 build_data.py
"""
import html as html_mod
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent


# ---------- meta 格式化 ----------

def fmt_duration(seconds):
    if seconds is None:
        return None
    total = int(round(seconds))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    if h:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


def fmt_size(nbytes):
    if nbytes is None:
        return None
    if nbytes >= 1024 * 1024:
        return f"{nbytes / 1024 / 1024:.1f} MB"
    if nbytes >= 1024:
        return f"{nbytes / 1024:.1f} KB"
    return f"{nbytes} B"


def fmt_created(value):
    if not value:
        return None
    # "2026-08-26T20:17:10" -> "2026-08-26 20:17"
    m = re.match(r"(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})", str(value))
    if m:
        return f"{m.group(1)} {m.group(2)}"
    return str(value)[:16]


def make_meta(item):
    return {
        "duration": fmt_duration(item.get("duration_seconds")),
        "size": fmt_size(item.get("file_size_bytes")),
        "createdAt": fmt_created(item.get("created_at")),
    }


# ---------- 行内渲染 ----------

CODE_PLACEHOLDER = "\x00{}\x00"


def render_inline(text):
    # 1) 先抽出行内代码，避免内部被格式化/转义二次处理
    codes = []

    def stash_code(m):
        codes.append(html_mod.escape(m.group(2)))
        return CODE_PLACEHOLDER.format(len(codes) - 1)

    text = re.sub(r"(`+)(.+?)\1", stash_code, text, flags=re.S)
    # 2) 转义其余文本（正文里的 < > & 不能破坏 HTML）
    text = html_mod.escape(text, quote=False)
    # 3) 图片 / 链接（本批笔记无图片，仍支持）
    def img(m):
        alt, url = m.group(1), m.group(2).strip()
        return f'<img src="{html_mod.escape(url, quote=True)}" alt="{alt}">'

    def link(m):
        label, url = m.group(1), m.group(2).strip()
        if not re.match(r"^(https?://|mailto:|#|/|\.)", url):
            return label
        return f'<a href="{html_mod.escape(url, quote=True)}" target="_blank" rel="noopener">{label}</a>'

    text = re.sub(r"!\[([^\]]*)\]\(([^)]+)\)", img, text)
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", link, text)
    # 4) 加粗 / 删除线 / 斜体
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text, flags=re.S)
    text = re.sub(r"__(.+?)__", r"<strong>\1</strong>", text, flags=re.S)
    text = re.sub(r"~~(.+?)~~", r"<del>\1</del>", text, flags=re.S)
    text = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"<em>\1</em>", text)
    # 下划线斜体要求词边界，避免 snake_case 被误伤
    text = re.sub(r"(?<![\w])_([^_\n]+)_(?![\w])", r"<em>\1</em>", text)
    # 5) 还原行内代码
    for i, code in enumerate(codes):
        text = text.replace(CODE_PLACEHOLDER.format(i), f"<code>{code}</code>")
    return text


def plain_inline(text):
    """去掉行内 Markdown 标记，保留文字（用于 headings 文本）。"""
    text = re.sub(r"(`+)(.+?)\1", r"\2", text, flags=re.S)
    text = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"(\*\*|__|~~)(.+?)\1", r"\2", text, flags=re.S)
    text = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"\1", text)
    return text.strip()


# ---------- 块级渲染 ----------

FENCE_RE = re.compile(r"^\s*(```+|~~~+)\s*([\w+-]*)\s*$")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
HR_RE = re.compile(r"^\s*(\*\*\*+|---+|___+)\s*$")
LIST_RE = re.compile(r"^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$")
TASK_RE = re.compile(r"^\[([ xX])\]\s+(.*)$")
TABLE_SEP_RE = re.compile(r"^\|?[\s:|-]+\|?$")


def split_table_row(line):
    line = line.strip()
    if line.startswith("|"):
        line = line[1:]
    if line.endswith("|"):
        line = line[:-1]
    return [c.strip() for c in line.split("|")]


def is_table_start(lines, i):
    if i + 1 >= len(lines):
        return False
    cur, nxt = lines[i].strip(), lines[i + 1].strip()
    return ("|" in cur and "|" in nxt and "-" in nxt
            and bool(TABLE_SEP_RE.match(nxt))
            and all(re.match(r"^:?-{1,}:?$", c) for c in split_table_row(nxt)))


def render_table(lines, i):
    header = split_table_row(lines[i])
    aligns = []
    for c in split_table_row(lines[i + 1]):
        if c.startswith(":") and c.endswith(":"):
            aligns.append("center")
        elif c.endswith(":"):
            aligns.append("right")
        elif c.startswith(":"):
            aligns.append("left")
        else:
            aligns.append(None)
    rows = []
    j = i + 2
    while j < len(lines) and "|" in lines[j] and lines[j].strip():
        rows.append(split_table_row(lines[j]))
        j += 1

    def cell(tag, text, idx):
        style = f' style="text-align:{aligns[idx]}"' if idx < len(aligns) and aligns[idx] else ""
        return f"<{tag}{style}>{render_inline(text)}</{tag}>"

    out = ["<table><thead><tr>"]
    out += [cell("th", h, k) for k, h in enumerate(header)]
    out.append("</tr></thead><tbody>")
    for row in rows:
        out.append("<tr>")
        out += [cell("td", row[k] if k < len(row) else "", k) for k in range(len(header))]
        out.append("</tr>")
    out.append("</tbody></table>")
    return "".join(out), j


def collect_list(lines, i):
    """收集一个列表块的条目：[indent, ordered, number, text, code_blocks]。

    条目内缩进的代码围栏单独存入 code_blocks，text 中以 \\x01N\\x01 占位。
    """
    items = []
    j = i
    while j < len(lines):
        line = lines[j]
        fence = FENCE_RE.match(line)
        if fence and items:
            indent = len(line) - len(line.lstrip())
            lang = fence.group(2)
            buf = []
            j += 1
            while j < len(lines) and not re.match(
                    r"^\s*" + re.escape(fence.group(1)[:3]) + r"+\s*$", lines[j]):
                buf.append(lines[j][indent:] if lines[j].startswith(" " * indent)
                           else lines[j].lstrip())
                j += 1
            j += 1  # 跳过闭合围栏
            blocks = items[-1][4]
            items[-1][3] += f"\n\x01{len(blocks)}\x01"
            blocks.append((lang, "\n".join(buf)))
            continue
        m = LIST_RE.match(line)
        if m:
            marker = m.group(2)
            ordered = marker[0].isdigit()
            number = int(re.match(r"\d+", marker).group()) if ordered else None
            items.append([len(m.group(1)), ordered, number, m.group(3).strip(), []])
            j += 1
            continue
        if not line.strip():
            # 空行后若还是列表条目则继续（松散列表），否则结束
            k = j + 1
            while k < len(lines) and not lines[k].strip():
                k += 1
            if k < len(lines) and LIST_RE.match(lines[k]):
                j = k
                continue
            break
        # 缩进的续行属于上一条目
        if items and re.match(r"^\s{2,}\S", line):
            items[-1][3] += "\n" + line.strip()
            j += 1
            continue
        break
    return items, j


def render_list_items(items, pos, base_indent):
    """递归渲染同层条目，返回 (html, 下一个未消费下标)。"""
    ordered = items[pos][1]
    start = items[pos][2]
    tag = "ol" if ordered else "ul"
    start_attr = f' start="{start}"' if ordered and start not in (None, 1) else ""
    out = [f"<{tag}{start_attr}>"]
    while pos < len(items):
        indent, is_ordered, _num, text, blocks = items[pos]
        if indent < base_indent or (indent == base_indent and is_ordered != ordered):
            break
        if indent > base_indent:
            break  # 由上一条目的嵌套处理消费，正常流程不会到这里
        pos += 1
        # 任务列表
        task = TASK_RE.match(text)
        prefix = ""
        if task:
            checked = " checked" if task.group(1).lower() == "x" else ""
            prefix = f'<input type="checkbox" disabled{checked}> '
            text = task.group(2)
        parts = []
        for part in text.split("\n"):
            ph = re.fullmatch(r"\x01(\d+)\x01", part)
            if ph:
                lang, code = blocks[int(ph.group(1))]
                cls = f' class="language-{lang}"' if lang else ""
                parts.append(f"<pre><code{cls}>{html_mod.escape(code)}</code></pre>")
            elif part:
                parts.append(render_inline(part))
        body = "<br>".join(p for p in parts if not p.startswith("<pre>")) \
            if all(not p.startswith("<pre>") for p in parts) else "".join(
                p if p.startswith("<pre>") else p + "<br>" for p in parts).removesuffix("<br>")
        nested = ""
        if pos < len(items) and items[pos][0] > base_indent:
            nested, pos = render_list_items(items, pos, items[pos][0])
        out.append(f"<li>{prefix}{body}{nested}</li>")
    out.append(f"</{tag}>")
    return "".join(out), pos


def render_list(lines, i):
    items, j = collect_list(lines, i)
    parts = []
    pos = 0
    while pos < len(items):
        html, pos = render_list_items(items, pos, items[pos][0])
        parts.append(html)
    return "".join(parts), j, sum(len(it[4]) for it in items)


def join_paragraph(parts):
    """段落多行合并：CJK 相邻不加空格，其余加空格。"""
    out = parts[0]
    for part in parts[1:]:
        if out and part and re.search(r"[\u4e00-\u9fff，。；：、）】]$", out) \
                and re.match(r"^[\u4e00-\u9fff（【]", part):
            out += part
        else:
            out += " " + part
    return out


class Renderer:
    def __init__(self):
        self.headings = []
        self.code_blocks = 0

    def render(self, md, collect_headings=True):
        lines = md.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        out = []
        i = 0
        while i < len(lines):
            line = lines[i]
            stripped = line.strip()
            if not stripped:
                i += 1
                continue
            fence = FENCE_RE.match(line)
            if fence:
                marker, lang = fence.group(1), fence.group(2)
                j = i + 1
                buf = []
                while j < len(lines) and not re.match(
                        r"^\s*" + re.escape(marker[:3]) + r"+\s*$", lines[j]):
                    buf.append(lines[j])
                    j += 1
                code = html_mod.escape("\n".join(buf))
                cls = f' class="language-{lang}"' if lang else ""
                out.append(f"<pre><code{cls}>{code}</code></pre>")
                self.code_blocks += 1
                i = j + 1
                continue
            heading = HEADING_RE.match(stripped)
            if heading:
                level = len(heading.group(1))
                text = plain_inline(heading.group(2))
                if collect_headings:
                    hid = f"h-{len(self.headings) + 1}"
                    self.headings.append({"level": level, "text": text, "id": hid})
                    out.append(f'<h{level} id="{hid}">{render_inline(heading.group(2))}</h{level}>')
                else:
                    out.append(f"<h{level}>{render_inline(heading.group(2))}</h{level}>")
                i += 1
                continue
            if HR_RE.match(line) and not is_table_start(lines, i):
                out.append("<hr>")
                i += 1
                continue
            if stripped.startswith(">"):
                buf = []
                while i < len(lines) and lines[i].strip().startswith(">"):
                    buf.append(re.sub(r"^\s*>\s?", "", lines[i]))
                    i += 1
                inner_renderer = Renderer()
                inner = inner_renderer.render("\n".join(buf), collect_headings=False)
                self.code_blocks += inner_renderer.code_blocks
                out.append(f"<blockquote>{inner}</blockquote>")
                continue
            if is_table_start(lines, i):
                table_html, i = render_table(lines, i)
                out.append(table_html)
                continue
            if LIST_RE.match(line):
                list_html, i, n_code = render_list(lines, i)
                self.code_blocks += n_code
                out.append(list_html)
                continue
            # 普通段落：吃到空行或下一个块级元素为止
            buf = [stripped]
            i += 1
            while i < len(lines):
                nxt = lines[i]
                if not nxt.strip() or FENCE_RE.match(nxt) or HEADING_RE.match(nxt.strip()) \
                        or nxt.strip().startswith(">") or LIST_RE.match(nxt) \
                        or is_table_start(lines, i):
                    break
                buf.append(nxt.strip())
                i += 1
            out.append(f"<p>{render_inline(join_paragraph(buf))}</p>")
        return "\n".join(out)


# ---------- 搜索纯文本 ----------

def to_plain_text(md):
    lines = md.replace("\r\n", "\n").split("\n")
    out = []
    in_fence = False
    for line in lines:
        if FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            out.append(line)
            continue
        s = line.strip()
        s = re.sub(r"^#{1,6}\s+", "", s)
        s = re.sub(r"^>\s?", "", s)
        s = re.sub(r"^([-*+]|\d+[.)])\s+", "", s)
        if "|" in s:
            if TABLE_SEP_RE.match(s) and "-" in s:
                continue
            s = " ".join(split_table_row(s))
        out.append(plain_inline(s))
    text = "\n".join(out)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


# ---------- 主流程 ----------

def main():
    site_index = json.loads((ROOT / "index.json").read_text(encoding="utf-8"))
    items = site_index["items"]

    dist = ROOT / "dist"
    if dist.exists():
        shutil.rmtree(dist)
    notes_dir = dist / "data" / "notes"
    notes_dir.mkdir(parents=True)
    for name in ("index.html", "styles.css", "app.js"):
        shutil.copyfile(ROOT / name, dist / name)

    index_out, search_out = [], []
    total_code = 0
    for item in items:
        slug = f"{item['index']:03d}"
        md = (ROOT / item["file"]).read_text(encoding="utf-8")
        renderer = Renderer()
        body_html = renderer.render(md)
        total_code += renderer.code_blocks
        meta = make_meta(item)
        note = {"slug": slug, "title": item["title"], "meta": meta,
                "html": body_html, "headings": renderer.headings,
                "markdown": md}
        (notes_dir / f"{slug}.json").write_text(
            json.dumps(note, ensure_ascii=False), encoding="utf-8")
        index_out.append({"slug": slug, "title": item["title"], "meta": meta})
        search_out.append({"slug": slug, "title": item["title"],
                           "text": to_plain_text(md)})

    (dist / "data" / "index.json").write_text(
        json.dumps(index_out, ensure_ascii=False, indent=1), encoding="utf-8")
    (dist / "data" / "search.json").write_text(
        json.dumps(search_out, ensure_ascii=False), encoding="utf-8")

    print(f"notes: {len(index_out)}  code_blocks: {total_code}")
    total = sum(p.stat().st_size for p in dist.rglob("*") if p.is_file())
    print(f"dist/ total: {total / 1024 / 1024:.2f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
