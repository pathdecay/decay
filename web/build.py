"""Render a self-contained site from a snapshot: the app, its per-week receipts under r/, and llms.txt."""

import argparse
import base64
import ipaddress
import json
import re
from pathlib import Path
import shutil
from urllib.parse import urlsplit

import receipts

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
ASSETS = ROOT / "assets"
# icons and the link-card image, copied next to index.html
ASSET_FILES = (("src/favicon.svg", "favicon.svg"), ("favicon.ico", "favicon.ico"),
               ("apple-touch-icon.png", "apple-touch-icon.png"), ("og.png", "og.png"))
FONTS = [
    ("Barlow", 400), ("Barlow", 500), ("Barlow", 600),
    ("Barlow Condensed", 500), ("Barlow Condensed", 600),
    ("Barlow Semi Condensed", 500), ("Barlow Semi Condensed", 600), ("Barlow Semi Condensed", 700),
    ("Fragment Mono", 400),
]
CSS = ("style", "home", "epochs", "record", "token", "docs", "txui")
JS = ("adapter", "wallet", "core", "bench", "p_route", "p_epochs", "p_record", "p_token", "p_docs", "p_stub", "me", "txui")


def json_script(obj):
    return json.dumps(obj, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")


def loopback_rpc(url):
    parsed = urlsplit(url)
    try:
        loopback = ipaddress.IPv4Address(parsed.hostname).is_loopback
    except ipaddress.AddressValueError:
        loopback = False
    if not (loopback and parsed.scheme == "http" and parsed.port and not parsed.username
            and not parsed.password and not parsed.query and not parsed.fragment):
        raise argparse.ArgumentTypeError("Use an IPv4 loopback RPC")
    return url


def site_url(url):
    parsed = urlsplit(url)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.query or parsed.fragment or parsed.username
            or re.search(r"[^A-Za-z0-9._~:/%@!$&()*+,;=-]", url)):
        raise argparse.ArgumentTypeError("Use an https site URL")
    return url.rstrip("/")


def build(snapshot, out, config, url=None, relay=None, audit=None):
    policy = json.loads((ROOT.parent / "contracts/script/deployment.json").read_text())
    config = {**config, "policy": {key: policy[key] for key in ("slotThreshold", "marketBond", "epochOffset")}}
    data = json.loads(snapshot.read_text())
    embedded = {name: data[name] for name in ("fetched", "chain", "markets", "epochs")}
    if "provenance" in data:
        embedded["provenance"] = data["provenance"]
    fonts = []
    for family, weight in FONTS:
        path = ROOT / "fonts" / f"{family.replace(' ', '')}-{weight}.woff2"
        encoded = base64.b64encode(path.read_bytes()).decode()
        fonts.append(f"@font-face{{font-family:'{family}';font-style:normal;font-weight:{weight};"
                     f"font-display:block;src:url(data:font/woff2;base64,{encoded}) format('woff2');}}")
    css = "\n".join((SRC / f"{stem}.css").read_text() for stem in CSS)
    js = "\n".join((SRC / f"{stem}.js").read_text() for stem in JS)
    template = (SRC / "index_src.html").read_text()
    template = template.replace('<meta name="claude:viewport-fit-sides" content="cover">\n', "")
    out.mkdir(parents=True, exist_ok=True)
    # per-week receipts and llms.txt first: the app links a week's receipt only when one was made
    # (the relay journal adds each stamp's HyperEVM transaction and Elysium ticket, the audit the settlement and claims)
    if audit is not None and not audit.is_file():
        raise FileNotFoundError(f"Settlement audit not found: {audit}")
    config["receipts"] = receipts.build_receipts(data, out, url, relay if relay and relay.exists() else None, policy,
                                                 (SRC / "adapter.js").read_text(), audit)
    if url:
        # og:image and og:url need absolute URLs, so they exist only when the site URL is known
        card = (f'<meta property="og:url" content="{url}/">\n<meta property="og:image" content="{url}/og.png">\n'
                '<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n')
        template = template.replace('<meta name="twitter:card"', card + '<meta name="twitter:card"', 1)
    body = template.replace("/*FONTS*/", "\n".join(fonts)).replace("/*CSS*/", css)
    body = body.replace("/*DATA*/", json_script(embedded))
    body = body.replace("/*JS*/", "const SITE_CONFIG = " + json_script(config) + ";\n" + js)
    # The source fragment already carries the title, styles and script.
    marker = '<div id="app" class="page"></div>'
    head, body = body.split(marker, 1)
    result = ('<!doctype html><html lang="en"><head><meta charset="utf-8">'
              '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
              + head + "</head><body>" + marker + body + "</body></html>")
    (out / "index.html").write_text(result)
    for source, name in ASSET_FILES:
        shutil.copyfile(ASSETS / source, out / name)
    if snapshot.resolve() != (out / "snapshot.json").resolve():
        shutil.copyfile(snapshot, out / "snapshot.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    parser.add_argument("--elysium-rpc", type=loopback_rpc)
    parser.add_argument("--info-url", type=loopback_rpc)
    parser.add_argument("--token-price-url", type=loopback_rpc)
    parser.add_argument("--site-url", type=site_url)
    parser.add_argument("--relay", type=Path, help="relay journal (relay.json): links each stamp to its relay transaction")
    parser.add_argument("--audit", type=Path, help="settlement audit (JSON): settle or void transaction, claims and pool funding per epoch")
    args = parser.parse_args()
    settings = {name: value for name, value in (("elysium", args.elysium_rpc), ("info", args.info_url),
                                                ("tokenPriceUrl", args.token_price_url)) if value}
    build(args.snapshot, args.out, settings, args.site_url, args.relay, args.audit)


if __name__ == "__main__":
    main()
