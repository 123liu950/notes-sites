#!/usr/bin/env python3
"""把 template/ 的共用代码同步到每个 sites/<site>/。

为什么用「每站自带副本 + 同步脚本」而不是构建时引用 ../../template：
Vercel 项目的 Root Directory 指向 sites/<site>，构建时能否读到
Root Directory 之外的文件取决于平台设置，不可靠。每站自带完整副本后，
每个 Vercel 项目完全自包含，本地与线上构建行为一致。
改模板后跑一次本脚本，再提交即可（各站副本一并进仓库）。

同步文件：index.html / styles.css / app.js / build_data.py /
vercel.json / .env.example / api/*.js
占位符替换：__SITE_NAME__、__SITE_ID__（来自各站 site.config.json）。
不会触碰各站的 notes/、index.json、site.config.json。

用法：python3 scripts/sync_template.py [site ...]（缺省同步全部站）
"""
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "template"
SITES = ROOT / "sites"
FILES = ["index.html", "styles.css", "app.js", "build_data.py",
         "vercel.json", ".env.example"]


def sync_site(site_dir: Path) -> None:
    config = json.loads((site_dir / "site.config.json").read_text(encoding="utf-8"))
    replacements = {
        "__SITE_NAME__": config["siteName"],
        "__SITE_ID__": config["siteId"],
    }
    for name in FILES:
        text = (TEMPLATE / name).read_text(encoding="utf-8")
        for key, value in replacements.items():
            text = text.replace(key, value)
        (site_dir / name).write_text(text, encoding="utf-8")
    api_dir = site_dir / "api"
    api_dir.mkdir(exist_ok=True)
    for src in sorted((TEMPLATE / "api").glob("*.js")):
        shutil.copyfile(src, api_dir / src.name)
    print(f"synced {site_dir.name} ({config['siteName']})")


def main() -> int:
    names = sys.argv[1:]
    site_dirs = [SITES / n for n in names] if names else \
        sorted(p for p in SITES.iterdir() if (p / "site.config.json").exists())
    if not site_dirs:
        print("没有可同步的站点", file=sys.stderr)
        return 1
    for site_dir in site_dirs:
        sync_site(site_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main())
