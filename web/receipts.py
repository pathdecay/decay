"""Per-week receipts (/r/<id>/index.html, og.png, data.json), /r/index.json and /llms.txt, built from the snapshot alone.

Every number comes from the snapshot (and, when given, the relay journal), so two builds of the same inputs are byte-identical.
Link cards are drawn as SVG and rasterised by rsvg-convert with the site's own fonts: no browser at build or publish time.
"""

import base64
import datetime
from decimal import Decimal
import html
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
FONTS = ROOT / "fonts"
# TTF copies of the three faces the link cards use (HarfBuzz cannot shape from WOFF2); converted from fonts/*.woff2 unchanged
CARD_FONTS = FONTS / "card"
RSVG = "/usr/bin/rsvg-convert"
GITHUB = "https://github.com/pathdecay/decay"
X_URL = "https://x.com/pathdecay"
HYPEREVM_EXPLORER = "https://hyperevmscan.io"
ORACLE = "0x0000000000000000000000000000000000000807"
FLAGSHIP = ("xyz:NVDA", "HYPE", "BTC")
LABEL = {"xyz:NVDA": "NVDA", "xyz:TSLA": "TSLA", "xyz:ANT": "ANT", "xyz:MSTR": "MSTR", "xyz:SP500": "S&P 500",
         "xyz:GOLD": "GOLD", "BTC": "BTC", "ETH": "ETH", "SOL": "SOL", "HYPE": "HYPE"}
KIND = {"xyz:NVDA": "stock", "xyz:TSLA": "stock", "xyz:ANT": "stock", "xyz:MSTR": "stock", "xyz:SP500": "index",
        "xyz:GOLD": "metal", "BTC": "crypto", "ETH": "crypto", "SOL": "crypto", "HYPE": "crypto"}
ORDER = ("BTC", "ETH", "SOL", "HYPE", "xyz:NVDA", "xyz:TSLA", "xyz:ANT", "xyz:MSTR", "xyz:SP500", "xyz:GOLD")
KEPT = ("RUNNING", "SETTLED", "VOIDED")
ALLOCATION_NOTE = "Allocated pool shares under SAT-500; actual claimed amounts are tracked per wallet."
DAY_MS = 86_400_000
WAD = 10 ** 18
FLOOR_WAD = 5 * 10 ** 16
COMP_CAP = 10 ** 30
SAT = 0.05
HEAT, COOL, NEUTRAL = "#ff5a1f", "#3d7bff", "#c9d0d6"
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
ID_RE = re.compile(r"^[a-z0-9-]+$")
HASH_RE = re.compile(r"^0x[0-9a-f]{64}$")
ADDRESS_RE = re.compile(r"^0x[0-9a-f]{40}$")
USER_RE = re.compile(r"^0x[0-9a-fA-F]{40}$")
SIDES = ("DECAY", "TREND")
# recordStepBatch(uint256[] indices, uint256 day, uint64[] prices): the call a stamp ticket carries to DecayVault
STEP_BATCH = "0x0c9e098d"

# Advance widths (1/1000 em, stored /4) of the proportional faces the link cards use, for layout without a browser.
_CHARS = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~×·−–—…’°'
_ADV = {
    "label": "32434c976cc1912645455a6d3151346070446a6a726b6b626c693f366d6d6d67bd727372766c677377386e7767867e747271736c717775a67372655260526765336c6d696d6a486b6d35346c31a66d6c6e6e4e63466d679468645c4f2a4f7861356d5e94a92959",
    "display": "324b4ea07dc89e264a4a5f743a5b3c687f4e7a778277776e79784c4274747472c58a878588807a868b3c80897b9c938883828680818b87c08684785b685b6d7235777c777c79537a7a3a397736ba7a7a7d7d556f527a73a9746f67532d537d673774699dbc2b5c",
}
# Each face is named twice: rsvg-convert finds the TTF in fonts/card by its own family name, a browser drawing the same SVG
# inside a receipt page falls through to the page's @font-face family.
FACE = {"label": ("'Barlow Condensed SemiBold', 'Barlow Condensed'", 600),
        "display": ("'Barlow Semi Condensed SemiBold', 'Barlow Semi Condensed'", 600),
        "mono": ("'Fragment Mono'", 400)}
PAGE_FONTS = (("Barlow", 400), ("Barlow", 500), ("Barlow", 600), ("Barlow Condensed", 600),
              ("Barlow Semi Condensed", 600), ("Fragment Mono", 400))


WIDTHS = {key: {c: int(hexes[i * 2:i * 2 + 2], 16) * 4 for i, c in enumerate(_CHARS)} for key, hexes in _ADV.items()}


def text_width(text, face, size, spacing=0.0):
    if face == "mono":
        return len(text) * 0.618 * size + spacing * len(text)
    table = WIDTHS[face]
    return sum(table.get(c, 600) for c in text) * size / 1000 + spacing * len(text)


# ---------------------------------------------------------------- formatting

def esc(value):
    return html.escape(str(value), quote=True)


def signed(value, digits, unit):
    text = f"{abs(value) * 100:.{digits}f}"
    if float(text) == 0:
        return ("±" if unit == "%p" else "") + text + unit
    return ("+" if value > 0 else "−") + text + unit


def pct(value, digits=2):
    return signed(value, digits, "%")


def pp(value, digits=2):
    return signed(value, digits, "%p")


def money(value, digits=2):
    return f"{value:,.{digits}f}"


def iso_week(t_ms):
    year, week, _ = datetime.datetime.fromtimestamp(t_ms / 1000, datetime.UTC).isocalendar()
    return year, week


def week_key(t_ms):
    year, week = iso_week(t_ms)
    return f"{year}-W{week:02d}"


def utc(t_ms):
    return datetime.datetime.fromtimestamp(t_ms / 1000, datetime.UTC)


def d_short(t_ms):
    d = utc(t_ms)
    return f"{d.day} {MONTHS[d.month - 1]}"


def day_stamp(t_ms):
    d = utc(t_ms)
    return f"{DAYS[d.weekday()]} {d.day} {MONTHS[d.month - 1]}"


def iso_utc(t_ms):
    return utc(t_ms).strftime("%Y-%m-%dT%H:%M:%SZ")


def slug_of(name):
    return re.sub(r"[^a-z0-9-]", "", name.lower().replace("xyz:", "xyz-"))


def price_text(raw, decimals):
    if raw is None:
        return None
    value = Decimal(int(raw)).scaleb(-decimals)
    text = format(value, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    whole, _, frac = text.partition(".")
    whole = f"{int(whole):,}"
    return whole + ("." + frac if frac else "")


def float_price_text(value):
    a = abs(value)
    digits = 0 if a >= 10000 else 1 if a >= 1000 else 2 if a >= 100 else 3 if a >= 10 else 4
    return f"{value:,.{digits}f}"


def rnd(value, digits=10):
    return None if value is None else round(float(value), digits)


# ---------------------------------------------------------------- the contract's arithmetic

def tdiv(a, b):
    """Solidity's signed division: truncates toward zero."""
    q = abs(a) // abs(b)
    return q if (a >= 0) == (b > 0) else -q


def wad_path(prices, leverage):
    """DecayMath.weight, step by step over the stamps received so far (uint64 raw prices)."""
    rows, comp, first = [], WAD, prices[0]
    for k, price in enumerate(prices):
        step = None
        if k:
            previous = prices[k - 1]
            factor = tdiv((previous + leverage * (price - previous)) * WAD, previous)
            comp = min(tdiv(comp * max(factor, FLOOR_WAD), WAD), COMP_CAP)
            step = tdiv((price - previous) * WAD, previous)
        r_lin = tdiv(leverage * (price - first) * WAD, first)
        gap = r_lin - (comp - WAD)
        weight = min(max(WAD // 2 + 10 * gap, 0), WAD)
        rows.append({"k": k, "step": step, "rLin": r_lin, "rComp": comp - WAD, "D": gap, "w": weight,
                     "x": price / first, "y": -gap / WAD})
    return rows


def float_run(prices, leverage=3):
    """DC.run from the site, operation for operation, on Hyperliquid's daily 00:00 UTC prices."""
    comp, points = 1.0, [{"k": 0, "x": 1.0, "y": 0.0, "lin": 1.0, "comp": 1.0, "D": 0.0, "r": None}]
    for k in range(1, len(prices)):
        r = prices[k] / prices[k - 1] - 1
        comp *= max(1 + leverage * r, 0.05)
        lin = 1 + leverage * (prices[k] / prices[0] - 1)
        points.append({"k": k, "x": prices[k] / prices[0], "y": comp - lin, "lin": lin, "comp": comp, "D": lin - comp, "r": r})
    last = points[-1]
    weight = min(max(0.5 + last["D"] / 0.10, 0), 1)
    return {"pts": points, "D": last["D"], "w": weight, "rLin": last["lin"] - 1, "rComp": last["comp"] - 1,
            "move": prices[-1] / prices[0] - 1}


# ---------------------------------------------------------------- snapshot readers

def price_decimals(data, name, epoch):
    """The 0x0807 word is the price times 10^(6 - szDecimals). Recover that power from the snapshot's own reads."""
    read = data["chain"].get("oracle_0807", {}).get(name) or {}
    now = (data["markets"].get(name) or {}).get("cur", {}).get("now")
    if read.get("raw") and not read.get("err") and now:
        power = round(math.log10(int(read["raw"], 16) / now))
        if 0 <= power <= 8:
            return power
    first = epoch["stamps"][0]
    for week in (data["markets"].get(name) or {}).get("weeks", []):
        if week["t0"] == epoch["t0"] and first and week["S"][0] > 0:
            power = round(math.log10(int(first) / week["S"][0]))
            if 0 <= power <= 8:
                return power
    raise ValueError(f"No price scale for {name}")


def decode_batch(calldata):
    """recordStepBatch(indices, day, prices) -> (day, {index: price}); None when it is not that call."""
    if not isinstance(calldata, str) or not calldata.startswith(STEP_BATCH):
        return None
    try:
        body = bytes.fromhex(calldata[10:])
        word = lambda i: int.from_bytes(body[i:i + 32], "big")
        a, day, b = word(0), word(32), word(64)
        n, m = word(a), word(b)
        indices = [word(a + 32 * (i + 1)) for i in range(n)]
        prices = [word(b + 32 * (i + 1)) for i in range(m)]
    except (ValueError, IndexError):
        return None
    if n != m or n > 256:
        return None
    return day, dict(zip(indices, prices))


def ticket_for(relay, day, index, raw):
    """The last relay ticket of that day that carried exactly this stamp for this index."""
    row = ((relay or {}).get("days") or {}).get(str(day)) or {}
    for ticket in reversed(row.get("tickets") or []):
        if index not in (ticket.get("indices") or []):
            continue
        decoded = decode_batch((ticket.get("message") or {}).get("calldata"))
        if decoded is None or decoded[0] != day or decoded[1].get(index) != int(raw):
            continue
        tx, ticket_id, sent = ticket.get("hash"), ticket.get("id"), ticket.get("sentAt")
        if not (isinstance(tx, str) and HASH_RE.match(tx) and isinstance(ticket_id, str) and HASH_RE.match(ticket_id)
                and isinstance(sent, int)):
            continue
        return {"relayTx": tx, "ticketId": ticket_id, "sentUtc": iso_utc(sent * 1000)}
    return None


def all_weeks(data, name):
    return [{"t0": w["t0"], "S": w["S"], "run": float_run(w["S"])} for w in (data["markets"].get(name) or {}).get("weeks", [])
            if len(w.get("S") or []) == 8 and all(isinstance(s, (int, float)) and s > 0 for s in w["S"])]


def featured_pair(data):
    """W2's featured pair: HYPE 2026-02-02 and 2026-08-10; else two weeks of one market that closed within 0.1%p and split furthest."""
    hype = all_weeks(data, "HYPE")
    find = lambda ws, day: next((w for w in ws if utc(w["t0"]).strftime("%Y-%m-%d") == day), None)
    a, b = find(hype, "2026-02-02"), find(hype, "2026-08-10")
    if a and b:
        return "HYPE", a, b

    def pick(names):
        best = None
        for name in names:
            ws = all_weeks(data, name)
            for i in range(len(ws)):
                for j in range(i + 1, len(ws)):
                    x, y = ws[i]["run"], ws[j]["run"]
                    if abs(x["move"] - y["move"]) > 0.001:
                        continue
                    d = abs(x["w"] - y["w"])
                    if d > 0 and (best is None or d > best[0]):
                        best = (d, name, ws[i], ws[j])
        return best

    names = sorted(data["markets"], key=lambda n: ORDER.index(n) if n in ORDER else len(ORDER))
    best = ("HYPE" in data["markets"] and pick(["HYPE"])) or pick(names)
    if not best:
        return None
    _, name, x, y = best
    return (name, x, y) if x["run"]["w"] >= y["run"]["w"] else (name, y, x)


# ---------------------------------------------------------------- receipts as data

def links(url, rid, app):
    base = url or ""
    return {"receipt": f"{base}/r/{rid}/", "app": f"{base}/{app}", "ogImage": f"{base}/r/{rid}/og.png"}


def next_loading(data, name, url):
    """The market's 3× epoch taking deposits now (LOADING), for the next-week strip; None when there is none."""
    epochs = data["epochs"]
    if not epochs.get("deployed"):
        return None
    markets = {row["marketId"]: row for row in epochs.get("markets") or []}
    open_ = sorted((e for e in epochs.get("items") or [] if e.get("phase") == "LOADING"
                    and (markets.get(e["marketId"]) or {}).get("name") == name and markets[e["marketId"]]["leverage"] == 3),
                   key=lambda e: (e["t0"], e["epochId"]))
    if not open_:
        return None
    e = open_[0]
    return {"epochId": e["epochId"], "week": week_key(e["t0"]), "t0": iso_utc(e["t0"]), "closesUtc": iso_utc(e["t0"]),
            "vDecayUsdc": int(e["vDecay"]) / 1e6, "vTrendUsdc": int(e["vTrend"]) / 1e6,
            "matchedPrincipalUsdc": int(e["matched"]) / 1e6, "url": f"{url or ''}/#epoch-{slug_of(name)}"}


def _amount(value, where):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise ValueError(f"Settlement audit: {where} must be a non-negative number")
    return round(float(value), 6)


def _count(value, where, top=None):
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < 0 or (top is not None and value > top):
        raise ValueError(f"Settlement audit: {where} must be an integer" + (f" from 0 to {top}" if top is not None else " ≥ 0"))
    return value


def _tx(value, where):
    if value is None:
        return None
    if not isinstance(value, str) or not HASH_RE.match(value):
        raise ValueError(f"Settlement audit: {where} must be a 0x-prefixed 32-byte lowercase hash")
    return value


def _claims(rows, where):
    if rows is None:
        return []
    if not isinstance(rows, list):
        raise ValueError(f"Settlement audit: {where} must be a list")
    out = []
    for i, row in enumerate(rows):
        at = f"{where}[{i}]"
        if not isinstance(row, dict) or not isinstance(row.get("user"), str) or not USER_RE.match(row["user"]):
            raise ValueError(f"Settlement audit: {at}.user must be an address")
        if row.get("side") not in SIDES:
            raise ValueError(f"Settlement audit: {at}.side must be DECAY or TREND")
        out.append({"user": row["user"].lower(), "side": row["side"], "amountUsdc": _amount(row.get("amountUsdc"), f"{at}.amountUsdc"),
                    "tx": _tx(row.get("tx"), f"{at}.tx")})
        if out[-1]["tx"] is None:
            raise ValueError(f"Settlement audit: {at}.tx is required")
    return out


def load_audit(path, data):
    """Settle or void transactions, claims and pool funding per epoch (the shared w50 audit format), checked fail-closed:
    every hash and address is well formed, and nothing contradicts the epoch's phase and stamps in the snapshot."""
    raw = json.loads(Path(path).read_text())
    if not isinstance(raw, dict) or not isinstance(raw.get("epochs"), dict):
        raise ValueError("Settlement audit must hold an 'epochs' object")
    items = {e["epochId"]: e for e in data["epochs"].get("items") or []}
    out = {}
    for key, entry in raw["epochs"].items():
        if not re.fullmatch(r"[1-9][0-9]*", str(key)) or not isinstance(entry, dict):
            raise ValueError(f"Settlement audit: epoch key {key!r} must be an epoch id with an object")
        eid, at = int(key), f"epoch {key}"
        ep = items.get(eid)
        if ep is None:
            raise ValueError(f"Settlement audit: {at} is not in the snapshot")
        rec = {"settleTx": _tx(entry.get("settleTx"), f"{at}.settleTx"), "settleBlock": _count(entry.get("settleBlock"), f"{at}.settleBlock"),
               "voidTx": _tx(entry.get("voidTx"), f"{at}.voidTx"), "voidBlock": _count(entry.get("voidBlock"), f"{at}.voidBlock"),
               "missingStep": _count(entry.get("missingStep"), f"{at}.missingStep", 7),
               "payoutClaims": _claims(entry.get("payoutClaims"), f"{at}.payoutClaims"),
               "refundClaims": _claims(entry.get("refundClaims"), f"{at}.refundClaims"), "depositorBreakdown": None}
        brk = entry.get("depositorBreakdown")
        if brk is not None:
            if not isinstance(brk, dict):
                raise ValueError(f"Settlement audit: {at}.depositorBreakdown must be an object")
            rec["depositorBreakdown"] = {k: _amount(brk.get(k), f"{at}.depositorBreakdown.{k}") for k in ("houseUsdc", "teamUsdc", "externalUsdc")}
            wallets = _count(brk.get("externalWallets"), f"{at}.depositorBreakdown.externalWallets")
            if wallets is None:
                raise ValueError(f"Settlement audit: {at}.depositorBreakdown.externalWallets is required")
            rec["depositorBreakdown"]["externalWallets"] = wallets
        phase = ep["phase"]
        problems = []
        if (rec["settleTx"] is None) != (rec["settleBlock"] is None) or (rec["voidTx"] is None) != (rec["voidBlock"] is None):
            problems.append("a transaction and its block come together")
        if rec["settleTx"] and phase != "SETTLED":
            problems.append(f"settleTx for a {phase} epoch")
        if rec["voidTx"] and phase != "VOIDED":
            problems.append(f"voidTx for a {phase} epoch")
        if rec["missingStep"] is not None and (phase != "VOIDED" or ep["stamps"][rec["missingStep"]]):
            problems.append("missingStep must name an unstamped day of a voided epoch")
        if rec["payoutClaims"] and phase != "SETTLED":
            problems.append(f"payout claims for a {phase} epoch")
        if rec["refundClaims"] and phase != "VOIDED":
            problems.append(f"refund claims for a {phase} epoch")
        if sum(c["amountUsdc"] for c in rec["payoutClaims"]) > 2 * int(ep["matched"]) / 1e6 + 1e-6:
            problems.append("payout claims exceed the matched pool")
        if sum(c["amountUsdc"] for c in rec["refundClaims"]) > (int(ep["vDecay"]) + int(ep["vTrend"])) / 1e6 + 1e-6:
            problems.append("refund claims exceed the deposits")
        if problems:
            raise ValueError(f"Settlement audit disagrees with the snapshot for {at}: " + "; ".join(problems))
        out[eid] = rec
    return out


def epoch_receipt(data, epoch, market, relay, url, explorer, audit=None):
    name, leverage = market["name"], market["leverage"]
    year, week = iso_week(epoch["t0"])
    rid = f"{slug_of(name)}-{year}-w{week:02d}"
    decimals = price_decimals(data, name, epoch)
    raws = epoch["stamps"]
    received = 0
    while received < 8 and raws[received]:
        received += 1
    prices = [int(r) for r in raws[:received]]
    path = wad_path(prices, leverage) if prices else []
    stamps = []
    for k in range(8):
        day = epoch["day0"] + k
        row = {"k": k, "day": day, "utc": iso_utc(day * DAY_MS), "price": None, "raw": None, "stepReturn": None,
               "rLin": None, "rComp": None, "gapD": None, "relayTx": None, "ticketId": None, "sentUtc": None}
        if k < received:
            p = path[k]
            row.update({"price": price_text(raws[k], decimals).replace(",", ""), "raw": str(raws[k]),
                        "stepReturn": rnd(p["step"] / WAD) if p["step"] is not None else None,
                        "rLin": rnd(p["rLin"] / WAD), "rComp": rnd(p["rComp"] / WAD), "gapD": rnd(p["D"] / WAD)})
            row.update(ticket_for(relay, day, market["index"], raws[k]) or {})
        stamps.append(row)
    phase = epoch["phase"]
    last = path[-1] if path else None
    on_chain = int(epoch.get("wDecay") or 0)
    settled = phase == "SETTLED"
    if settled:
        if received != 8 or last["w"] != on_chain:
            raise ValueError(f"{rid}: settled weight {on_chain} differs from the stamps ({last and last['w']})")
    weight = (on_chain if settled else last["w"]) if last else WAD // 2
    matched, v_decay, v_trend = int(epoch["matched"]), int(epoch["vDecay"]), int(epoch["vTrend"])
    summary = None
    if last:
        summary = {"asOf": f"S{received - 1}", "final": settled, "move": rnd(prices[-1] / prices[0] - 1),
                   "rLin": rnd(last["rLin"] / WAD), "rComp": rnd(last["rComp"] / WAD), "D": rnd(last["D"] / WAD),
                   "wDecay": rnd(weight / WAD, 12),
                   "per200": {"decay": round(200 * weight / WAD, 2), "trend": round(200 * (WAD - weight) / WAD, 2)}}
        if settled:
            summary["wDecayOnChain"] = str(on_chain)
    alloc_d = matched * 2 * on_chain // WAD if settled else None
    alloc_t = matched * 2 * (WAD - on_chain) // WAD if settled else None
    contracts = data["epochs"]["contracts"]
    app = f"#epoch-{slug_of(name)}/{year}-W{week:02d}"
    receipt = {
        "id": rid, "kind": "epoch", "backtest": False, "epochId": epoch["epochId"], "marketId": epoch["marketId"],
        "market": name, "slug": slug_of(name), "label": LABEL.get(name, name), "index0807": market["index"],
        "leverage": leverage, "week": f"{year}-W{week:02d}", "t0": iso_utc(epoch["t0"]),
        "range": f"{d_short(epoch['t0'])} – {d_short(epoch['t0'] + 7 * DAY_MS)}", "phase": phase,
        "stampsReceived": received, "stampsTotal": 8, "stamps": stamps, "summary": summary,
        "pool": {"vDecayUsdc": v_decay / 1e6, "vTrendUsdc": v_trend / 1e6, "matchedPrincipalUsdc": matched / 1e6,
                 "allocatedDecayUsdc": None if alloc_d is None else alloc_d / 1e6,
                 "allocatedTrendUsdc": None if alloc_t is None else alloc_t / 1e6,
                 "houseSeeded": bool(epoch.get("houseSeeded")), "allocationNote": ALLOCATION_NOTE},
        "contracts": {"chainId": 99901, "vault": contracts["vault"], "lens": contracts["lens"], "relay": contracts["relay"],
                      "relayChainId": 999, "oracle": ORACLE},
        "links": {**links(url, rid, app), "vaultExplorer": f"{explorer}/address/{contracts['vault']}"},
        "nextLoading": next_loading(data, name, url),
        "settlement": (audit or {}).get(epoch["epochId"]),
        "source": {"snapshot": data["fetched"], "elysiumBlock": data["chain"]["elysium_block"]},
    }
    receipt["_draw"] = {"decimals": decimals, "routes": [{"pts": [(p["x"], p["y"]) for p in path], "style": "solid"}], "app": "/" + app}
    return receipt


def comparison_receipt(data, url):
    pair = featured_pair(data)
    if not pair:
        return None
    name, a, b = pair
    ya, wa = iso_week(a["t0"])
    yb, wb = iso_week(b["t0"])
    rid = f"{slug_of(name)}-{ya}-w{wa:02d}-" + (f"w{wb:02d}" if ya == yb else f"{yb}-w{wb:02d}")
    side = lambda w: {
        "week": week_key(w["t0"]), "t0": iso_utc(w["t0"]), "range": f"{d_short(w['t0'])} – {d_short(w['t0'] + 7 * DAY_MS)}",
        "move": rnd(w["run"]["move"]), "rLin": rnd(w["run"]["rLin"]), "rComp": rnd(w["run"]["rComp"]), "D": rnd(w["run"]["D"]),
        "wDecay": rnd(w["run"]["w"], 12),
        "per200": {"decay": round(200 * w["run"]["w"], 2), "trend": round(200 * (1 - w["run"]["w"]), 2)},
        "stamps": [{"k": p["k"], "utc": iso_utc(w["t0"] + p["k"] * DAY_MS), "price": w["S"][p["k"]],
                    "stepReturn": rnd(p["r"]), "rLin": rnd(p["lin"] - 1), "rComp": rnd(p["comp"] - 1), "gapD": rnd(p["D"])}
                   for p in w["run"]["pts"]]}
    app = f"#record/{slug_of(name)}/{week_key(a['t0'])}+{week_key(b['t0'])}"
    receipt = {
        "id": rid, "kind": "comparison", "backtest": True, "market": name, "slug": slug_of(name), "label": LABEL.get(name, name),
        "leverage": 3, "source": "Hyperliquid daily 00:00 UTC prices, weeks before the vault opened",
        "weekA": side(a), "weekB": side(b),
        "diff": {"closeDiffPp": rnd(abs(a["run"]["move"] - b["run"]["move"]) * 100, 6),
                 "payoutDiffPp": rnd(abs(a["run"]["w"] - b["run"]["w"]) * 100, 6)},
        "links": links(url, rid, app),
        "nextLoading": next_loading(data, name, url),
    }
    receipt["_draw"] = {"routes": [{"pts": [(p["x"], p["y"]) for p in w["run"]["pts"]], "style": s, "key": k}
                                   for w, s, k in ((a, "solid", "A"), (b, "dashed", "B"))], "app": "/" + app}
    return receipt


def strip(receipt):
    return {k: v for k, v in receipt.items() if not k.startswith("_")}


# ---------------------------------------------------------------- drawing: shared plate

def fmt(v):
    return f"{v:.2f}".rstrip("0").rstrip(".") if isinstance(v, float) else str(v)


def lcg(seed):
    state = seed

    def rnd01():
        nonlocal state
        state = state * 16807 % 2147483647
        return state / 2147483647
    return rnd01


def metal(w, h, seed, gid, density=2.4):
    """Brushed titanium, the same recipe as the site's plate texture (fine streaks over a cold gradient)."""
    r = lcg(seed)
    light, dark = [], []
    for _ in range(int(h * density)):
        y, x, length, a, is_light = r() * h, r() * w * 1.2 - w * 0.1, 60 + r() * w * 0.7, r() * 0.055, r() > 0.5
        width, tilt = 0.5 + r() * 0.9, (r() - 0.5) * 0.6
        line = f'<path d="M{x:.1f} {y:.1f}l{length:.1f} {tilt:.2f}" stroke-width="{width:.2f}" stroke-opacity="{a * (1 if is_light else 1.6):.3f}"/>'
        (light if is_light else dark).append(line)
    return (f'<linearGradient id="{gid}b" x1="0" y1="0" x2="{w * 0.35:.0f}" y2="{h}" gradientUnits="userSpaceOnUse">'
            '<stop offset="0" stop-color="#20252a"/><stop offset=".5" stop-color="#181c20"/><stop offset="1" stop-color="#121519"/></linearGradient>'
            f'<radialGradient id="{gid}v" cx="{w / 2:.0f}" cy="{h * 0.45:.0f}" r="{max(w, h) * 0.75:.0f}" gradientUnits="userSpaceOnUse">'
            '<stop offset=".27" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></radialGradient>',
            f'<rect width="{w}" height="{h}" fill="url(#{gid}b)"/>'
            f'<g fill="none" stroke="#dce4ec">{"".join(light)}</g><g fill="none" stroke="#000">{"".join(dark)}</g>'
            f'<rect width="{w}" height="{h}" fill="url(#{gid}v)"/>')


def nice_step(span, target):
    raw = span / max(target, 1)
    power = 10 ** math.floor(math.log10(raw))
    for f in (1, 2, 2.5, 5, 10):
        if f * power >= raw:
            return f * power
    return 10 * power


def segment_colour(dy):
    return NEUTRAL if abs(dy) < 1e-12 else HEAT if dy < 0 else COOL


class Plate:
    """The path plate: price against S0 across, the gap D down (DECAY below the rod, TREND above), S0 pinned on the rod."""

    def __init__(self, box, routes, *, min_y, min_x=0.02):
        self.x0, self.y0, self.x1, self.y1 = box
        xs = [p[0] for r in routes for p in r["pts"]] + [1.0]
        ys = [abs(p[1]) for r in routes for p in r["pts"]] + [0.0]
        # the price axis fits the path (S0 included), so the week fills the plate; the gap axis is symmetric about the rod
        lo, hi = min(xs), max(xs)
        if hi - lo < min_x:
            lo, hi = (lo + hi) / 2 - min_x / 2, (lo + hi) / 2 + min_x / 2
        pad = max((hi - lo) * 0.14, 0.006)
        self.xa, self.xb = lo - pad, hi + pad
        self.ym = max(max(ys) * 1.22, min_y)
        self.mid = (self.y0 + self.y1) / 2

    def X(self, x):
        return self.x0 + (x - self.xa) / (self.xb - self.xa) * (self.x1 - self.x0)

    def Y(self, y):
        return self.mid - y / self.ym * (self.y1 - self.y0) / 2

    def route(self, r, uid, glow=True, dot=3.4, tip=6.5, width=3.2):
        pts = [(self.X(x), self.Y(y)) for x, y in r["pts"]]
        out, glows = [], []
        dash = ' stroke-dasharray="9 6"' if r.get("style") == "dashed" else ""
        for k in range(1, len(pts)):
            colour = segment_colour(r["pts"][k][1] - r["pts"][k - 1][1])
            (sx, sy), (ex, ey) = pts[k - 1], pts[k]
            seg = f"M{sx:.1f} {sy:.1f}L{ex:.1f} {ey:.1f}"
            if colour != NEUTRAL and glow:
                glows.append(f'<path d="{seg}" stroke="{colour}" stroke-opacity=".5" stroke-width="{width * 3:.1f}"/>')
            out.append(f'<path d="{seg}" stroke="{colour}" stroke-width="{width}"{dash}/>')
        for k, (px, py) in enumerate(pts[1:], 1):
            colour = segment_colour(r["pts"][k][1] - r["pts"][k - 1][1])
            last = k == len(pts) - 1
            out.append(f'<circle cx="{px:.1f}" cy="{py:.1f}" r="{tip if last else dot}" fill="{colour if last else "#0f1214"}" '
                       f'stroke="{colour}" stroke-width="2"/>')
        g = f'<g fill="none" stroke-linecap="round" filter="url(#{uid}bl)">{"".join(glows)}</g>' if glows else ""
        return g + f'<g fill="none" stroke-linecap="round" stroke-linejoin="round">{"".join(out)}</g>'

    def tip(self, r):
        x, y = r["pts"][-1]
        return self.X(x), self.Y(y)


def text(x, y, s, face, size, fill, anchor="start", spacing=0.0, weight=None, extra=""):
    family, w = FACE[face]
    ls = f' letter-spacing="{spacing:g}"' if spacing else ""
    an = f' text-anchor="{anchor}"' if anchor != "start" else ""
    return (f'<text x="{x:.1f}" y="{y:.1f}" font-family="{family}" font-weight="{weight or w}" font-size="{size:g}" '
            f'fill="{fill}"{ls}{an}{extra}>{esc(s)}</text>')


def fit(s, face, max_width, size, smallest, spacing=0.0):
    while size > smallest and text_width(s, face, size, spacing) > max_width:
        size -= 1
    return size


MARK = ('<path d="M14 32 C30 2, 90 2, 106 32 L97 32 C84 13, 36 13, 23 32 Z" fill="#3d7bff"/>'
        '<polygon points="16,32 30,58 44,32" fill="#ff5a1f"/><polygon points="46,32 56,50 66,32" fill="#ff5a1f" opacity=".8"/>'
        '<polygon points="68,32 74,42 80,32" fill="#ff5a1f" opacity=".58"/><rect x="12" y="28.5" width="96" height="7" rx="3.5" fill="#e9edf0"/>'
        '<circle cx="14" cy="32" r="9.5" fill="#e9edf0"/><circle cx="14" cy="32" r="3.6" fill="#0f1214"/>'
        '<circle cx="106" cy="32" r="9.5" fill="#e9edf0"/><circle cx="106" cy="32" r="3.6" fill="#0f1214"/>')

# glyphs the three card faces carry: link cards are drawn with these fonts only, so anything else would render as a box
CARD_GLYPHS = set(_CHARS)


def check_glyphs(svg):
    for chunk in re.findall(r">([^<>]*)</text>", svg):
        bad = {c for c in html.unescape(chunk) if c not in CARD_GLYPHS}
        if bad:
            raise ValueError(f"Link card text uses glyphs the fonts lack: {sorted(bad)}")


def plate_frame(P, uid, box=None, grooves=True):
    x0, y0, x1, y1 = box or (P.x0 - 22, P.y0 - 40, P.x1 + 22, P.y1 + 40)
    lines = "".join(
        f'<line x1="{x0 + 20}" y1="{y:.1f}" x2="{x1 - 20}" y2="{y:.1f}" stroke="#000" stroke-opacity=".28"/>'
        f'<line x1="{x0 + 20}" y1="{y + 1:.1f}" x2="{x1 - 20}" y2="{y + 1:.1f}" stroke="#fff" stroke-opacity=".035"/>'
        for y in (y0 + 28 + i * (y1 - y0 - 56) / 8 for i in range(9))) if grooves else ""
    rivets = "".join(f'<circle cx="{cx}" cy="{cy}" r="3.2" fill="url(#{uid}rv)"/>'
                     for cx in (x0 + 12, x1 - 12) for cy in (y0 + 12, y1 - 12))
    return (f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" rx="16" fill="url(#{uid}pl)" stroke="#343b42"/>'
            f'<rect x="{x0 + 1}" y="{y0 + 1}" width="{x1 - x0 - 2}" height="{y1 - y0 - 2}" rx="15" fill="none" stroke="#fff" stroke-opacity=".06"/>'
            + lines + rivets)


def rod_and_pin(P):
    x0, x1 = P.x0 - 2, P.x1 + 2
    m = P.mid
    return (f'<rect x="{x0}" y="{m - 3:.1f}" width="{x1 - x0}" height="6" rx="3" fill="#c9d0d6"/>'
            f'<rect x="{x0}" y="{m - 3:.1f}" width="{x1 - x0}" height="2" rx="1" fill="#fff" opacity=".5"/>')


def pin(P, r=13):
    cx = P.X(1)
    return (f'<circle cx="{cx:.1f}" cy="{P.mid:.1f}" r="{r}" fill="#e9edf0"/>'
            f'<circle cx="{cx:.1f}" cy="{P.mid:.1f}" r="{r * 0.38:.1f}" fill="#0f1214"/>')


SAT_WORDS = ((1, "OVER +5%P · TREND TAKES ALL 200", "#8fb3ff"), (-1, "UNDER −5%P · DECAY TAKES ALL 200", "#ff9a6c"))


def route_samples(P, routes, step=4):
    """Points along every route line, in plate pixels: what a label must keep off."""
    out = [(P.X(1), P.mid)]
    for r in routes:
        pts = [(P.X(x), P.Y(y)) for x, y in r["pts"]]
        out += pts
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            n = max(2, int(math.hypot(x1 - x0, y1 - y0) / step))
            out += [(x0 + (x1 - x0) * t / n, y0 + (y1 - y0) * t / n) for t in range(n + 1)]
    return out


def sat_labels(P, size, routes):
    """Each ±5%p caption goes to the end of its line (left first) that no route crosses."""
    samples = route_samples(P, routes)
    out = []
    for sign, words, colour in SAT_WORDS:
        if SAT >= P.ym:
            continue
        y = P.Y(sign * SAT) + (-7 if sign > 0 else 15)
        w = text_width(words, "label", size, 1)
        best = None
        for x, anchor in ((P.x0 + 6, "start"), (P.x1 - 6, "end")):
            left = x if anchor == "start" else x - w
            box = (left - 6, y - size - 12, left + w + 6, y + 14)
            hits = sum(1 for px, py in samples if box[0] <= px <= box[2] and box[1] <= py <= box[3])
            if best is None or hits < best[0]:
                best = (hits, x, anchor, box)
        out.append({"words": words, "colour": colour, "x": best[1], "y": y, "anchor": best[2], "box": best[3]})
    return out


def sat_boxes(P, size, routes):
    return [lab["box"] for lab in sat_labels(P, size, routes)]


def sat_lines(P, size, wide=True, routes=()):
    out = []
    for sign, _, colour in SAT_WORDS:
        if SAT >= P.ym:
            continue
        y = P.Y(sign * SAT)
        out.append(f'<line x1="{P.x0}" y1="{y:.1f}" x2="{P.x1}" y2="{y:.1f}" stroke="{colour}" stroke-opacity=".35" stroke-dasharray="4 5"/>')
    if wide:
        for lab in sat_labels(P, size, routes):
            out.append(text(lab["x"], lab["y"], lab["words"], "label", size, lab["colour"], anchor=lab["anchor"], spacing=1, extra=' fill-opacity=".75"'))
    return "".join(out)


def tip_text(P, route, label, size, gap=12, routes=None):
    """The latest stamp's name beside the route's tip: the corner that covers no route line and not the rod,
    preferring the side away from the stamp before it."""
    pts = [(P.X(x), P.Y(y)) for x, y in route["pts"]]
    (px, py), (tx, ty) = pts[-2], pts[-1]
    samples = route_samples(P, routes or [route], 3) + [(x, P.mid + d) for x in range(int(P.x0), int(P.x1) + 1, 3) for d in (-3, 0, 3)]
    w, h = text_width(label, "mono", size), size * 0.75
    best = None
    for right in (True, False):
        for up in (True, False):
            x = tx + gap if right else tx - gap - w
            base = ty - gap if up else ty + gap + h
            box = (x - 3, base - h - 3, x + w + 3, base + 3)
            if box[0] < P.x0 - 30 or box[2] > P.x1 + 4 or box[1] < P.y0 - 20 or box[3] > P.y1 + 4:
                continue
            hits = sum(1 for qx, qy in samples if box[0] <= qx <= box[2] and box[1] <= qy <= box[3])
            away = (right == (tx >= px)) + (up == (py >= ty))
            key = (hits, -away)
            if best is None or key < best[0]:
                best = (key, x, base)
    _, x, base = best
    return text(x, base, label, "mono", size, "#cfd6dc")


def x_ticks(P, y, size, count):
    span = P.xb - P.xa
    step = nice_step(span * 100, count)
    out = []
    v = math.ceil((P.xa - 1) * 100 / step) * step
    while v <= (P.xb - 1) * 100 + 1e-9:
        x = P.X(1 + v / 100)
        if P.x0 + 8 <= x <= P.x1 - 8:
            label = ("+" if v > 0 else "−" if v < 0 else "") + fmt(float(abs(round(v, 6)))) + "%"
            out.append(f'<line x1="{x:.1f}" y1="{P.y1 + 6:.1f}" x2="{x:.1f}" y2="{P.y1 + 13:.1f}" stroke="#5d666f"/>')
            out.append(text(x, y, label, "mono", size, "#8a949e", anchor="middle"))
        v += step
    return "".join(out)


def y_ticks(P, x, size, count):
    """Grid lines and labels on the gap axis, in %p (the rod is 0)."""
    step = nice_step(P.ym * 200, count)
    out, v = [], step
    while v < P.ym * 100 - 1e-9:
        for sign in (1, -1):
            y = P.Y(sign * v / 100)
            out.append(f'<line x1="{P.x0}" y1="{y:.1f}" x2="{P.x1}" y2="{y:.1f}" stroke="#dce4ec" stroke-opacity=".07" stroke-dasharray="3 5"/>')
            out.append(text(x, y + 4, ("+" if sign > 0 else "−") + fmt(float(round(v, 6))), "mono", size, "#737d87", anchor="end"))
        v += step
    return "".join(out)


def defs(uid):
    return (f'<filter id="{uid}bl" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5"/></filter>'
            f'<linearGradient id="{uid}pl" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="#1d2227"/><stop offset="1" stop-color="#101315"/></linearGradient>'
            f'<radialGradient id="{uid}rv" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#f4f6f8"/><stop offset=".55" stop-color="#8d969f"/><stop offset="1" stop-color="#2a2f34"/></radialGradient>')


def place_callouts(P, items, bounds, avoid=()):
    """Callout boxes near each route's tip: the closest spot inside the plate that covers no route line, no pin, no other box."""
    placed, out = list(avoid), []
    samples = route_samples(P, [it["route"] for it in items])
    for it in items:
        tx, ty = P.tip(it["route"])
        w, h = it["w"], it["h"]
        best = None
        for dx in (-w - 22, 22, -w / 2, -w - 60, 60):
            for dy in (18, -h - 18, 44, -h - 44, 76, -h - 76, 110, -h - 110):
                bx, by = tx + dx, ty + dy
                if bx < bounds[0] or by < bounds[1] or bx + w > bounds[2] or by + h > bounds[3]:
                    continue
                box = (bx - 6, by - 6, bx + w + 6, by + h + 6)
                if any(not (box[2] < q[0] or box[0] > q[2] or box[3] < q[1] or box[1] > q[3]) for q in placed):
                    continue
                hits = sum(1 for px, py in samples if box[0] <= px <= box[2] and box[1] <= py <= box[3])
                score = (hits, math.hypot(bx + w / 2 - tx, by + h / 2 - ty))
                if best is None or score < best[0]:
                    best = (score, bx, by)
        if best is None:
            raise ValueError("No room for a callout on the plate")
        _, bx, by = best
        placed.append((bx, by, bx + w, by + h))
        out.append((it, bx, by, tx, ty))
    return out


# ---------------------------------------------------------------- link cards

def status_line(r):
    if r["phase"] == "VOIDED":
        return "VOIDED · 100% REFUNDABLE"
    return f"{r['stampsReceived']} OF 8 OFFICIAL STAMPS · {r['phase']}"


def card_epoch(r):
    uid = "c"
    W, H = 1200, 630
    mdefs, mbody = metal(W, H, 7, uid + "m")
    draw = r["_draw"]
    P = Plate((694, 116, 1104, 396), draw["routes"], min_y=0.006)
    s, n = r["summary"], r["stampsReceived"]
    label, lev = r["label"], r["leverage"]
    parts = [mbody, plate_frame(P, uid, (632, 72, 1128, 452), grooves=False), y_ticks(P, P.x0 - 12, 13, 4),
             sat_lines(P, 13, routes=draw["routes"]), rod_and_pin(P)]
    parts.append(text(652, 102, f"{label} {lev}× · OFFICIAL 0x0807 STAMPS", "label", 15, "#8a949e", spacing=1.6))
    parts.append(text(1108, 102, "DAILY − ENDPOINTS, %P", "label", 15, "#8a949e", anchor="end", spacing=1.6))
    parts.append(x_ticks(P, P.y1 + 30, 13, 4))
    if n:
        parts.append(P.route(draw["routes"][0], uid))
    parts.append(pin(P))
    if n > 1:
        parts.append(tip_text(P, draw["routes"][0], f"S{n - 1}", 15))
    # left column
    left = []
    left.append(f'<g transform="translate(72 52) scale(.62)">{MARK}</g>')
    left.append(text(156, 88, "decay", "display", 40, "#f3f6f8"))
    kicker = f"RECEIPT · ORACLE INDEX {r['index0807']} · EPOCH {r['epochId']}"
    left.append(text(74, 150, kicker, "label", 19, "#8d97a1", spacing=2.4))
    size = fit(f"{label} at {lev}×", "display", 500, 96, 60)
    left.append(text(70, 236, label, "display", size, "#f3f6f8"))
    left.append(text(70 + text_width(label + " ", "display", size), 236, f"at {lev}×", "display", size, "#7d8791"))
    left.append(text(74, 280, f"{r['week']} · {r['range']}", "mono", 24, "#cfd6dc"))
    status = status_line(r)
    pw = text_width(status, "label", 20, 2.2) + 56
    settled, voided = r["phase"] == "SETTLED", r["phase"] == "VOIDED"
    left.append(f'<rect x="72" y="302" width="{pw:.0f}" height="44" rx="22" fill="#fff" fill-opacity="{.10 if settled else .04}" '
                f'stroke="{"#e9edf0" if settled else "#8d97a1"}" stroke-opacity="{.9 if settled else .6}"'
                f'{" stroke-dasharray=\"5 4\"" if voided else ""}/>')
    left.append(f'<circle cx="96" cy="324" r="5" fill="{"#737d87" if voided else "#e9edf0"}"/>')
    left.append(text(112, 331, status, "label", 20, "#e9edf0", spacing=2.2))
    if voided:
        left.append(text(74, 392, "DEPOSITS", "label", 17, "#8d97a1", spacing=2))
        left.append(text(72, 440, "100% back", "mono", 44, "#e9edf0"))
        left.append(text(330, 392, "CLAIM WITH", "label", 17, "#8d97a1", spacing=2))
        left.append(text(330, 432, "claimRefund()", "mono", 24, "#cfd6dc"))
    elif n >= 3:
        D = s["D"]
        colour = "#ff8a5c" if D > 0 else "#8fb3ff" if D < 0 else "#e9edf0"
        left.append(text(74, 392, f"GAP D {'· FINAL' if settled else f'AT S{n - 1}'}", "label", 17, "#8d97a1", spacing=2))
        left.append(text(72, 440, pp(D), "mono", 44, colour))
        left.append(text(330, 392, f"{'SETTLED SPLIT' if settled else f'SPLIT AT S{n - 1}'} PER 200", "label", 17, "#8d97a1", spacing=2))
        bw, w = 230, s["wDecay"]
        left.append(f'<rect x="330" y="404" width="{bw}" height="10" rx="5" fill="#262c32"/>')
        if w > 0:
            left.append(f'<rect x="330" y="404" width="{bw * w:.1f}" height="10" rx="5" fill="{HEAT}"/>')
        if w < 1:
            left.append(f'<rect x="{330 + bw * w:.1f}" y="404" width="{bw * (1 - w):.1f}" height="10" rx="5" fill="{COOL}"/>')
        left.append(text(330, 440, f"{s['per200']['decay']:.2f}", "mono", 22, "#ff8a5c"))
        left.append(text(330 + bw, 440, f"{s['per200']['trend']:.2f}", "mono", 22, "#8fb3ff", anchor="end"))
        left.append(text(330 + bw / 2, 440, ":", "mono", 22, "#737d87", anchor="middle"))
    elif n >= 1:
        move = s["move"]
        left.append(text(74, 392, "S0 – S1 MOVE" if n == 2 else "S0 STAMPED", "label", 17, "#8d97a1", spacing=2))
        left.append(text(72, 440, pct(move) if n == 2 else price_text(r["stamps"][0]["raw"], draw["decimals"]), "mono", 44, "#e9edf0"))
        left.append(text(330, 392, "GAP D", "label", 17, "#8d97a1", spacing=2))
        left.append(text(330, 432, "0 until S2", "mono", 24, "#cfd6dc"))
    else:
        left.append(text(74, 392, "S0", "label", 17, "#8d97a1", spacing=2))
        left.append(text(72, 432, f"due {d_short(r['stamps'][0]['day'] * DAY_MS)} 00:00 UTC", "mono", 24, "#cfd6dc"))
    first = r["stamps"][0]["price"]
    latest = r["stamps"][n - 1]["price"] if n else None
    pool = 2 * r["pool"]["matchedPrincipalUsdc"]
    line = (f"S0 {price_text(r['stamps'][0]['raw'], draw['decimals'])}" if first else "S0 pending") + \
           (f" · S{n - 1} {price_text(r['stamps'][n - 1]['raw'], draw['decimals'])}" if n > 1 else "") + f" · POOL {money(pool, 0)} USDC"
    left.append(text(74, 482, line, "mono", 18, "#aab3bc"))
    # the eight sockets: one per midnight, lit when its official stamp is on chain
    rail = ['<line x1="128" y1="530" x2="1072" y2="530" stroke="#07090b" stroke-width="6" stroke-linecap="round"/>'
            '<line x1="128" y1="533" x2="1072" y2="533" stroke="#fff" stroke-opacity=".06"/>']
    step = (1072 - 128) / 7
    if n > 1:
        rail.append(f'<line x1="128" y1="530" x2="{128 + step * (n - 1):.1f}" y2="530" stroke="#c9d0d6" stroke-opacity=".55" stroke-width="2"/>')
    for k in range(8):
        x = 128 + k * step
        lit = k < n
        missing = voided and k == n
        rail.append(f'<circle cx="{x:.1f}" cy="530" r="15" fill="#0b0d0f" stroke="{"#8d97a1" if lit else "#3a424a"}" stroke-width="2"'
                    f'{" stroke-dasharray=\"4 3\"" if missing else ""}/>')
        if lit:
            rail.append(f'<circle cx="{x:.1f}" cy="530" r="6" fill="#e9edf0"/>')
        else:
            rail.append(f'<circle cx="{x:.1f}" cy="530" r="5" fill="#262c32"/>')
        rail.append(text(x, 568, f"S{k}", "mono", 15, "#cfd6dc" if lit else "#5d666f", anchor="middle"))
    foot = [text(72, 606, f"pathdecay.org/r/{r['id']}/", "mono", 19, "#aab3bc"),
            text(1128, 606, "HYPEREVM 0x0807 · RELAYED TO ELYSIUM 99901", "label", 15, "#737d87", anchor="end", spacing=1.6)]
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">'
           f'<defs>{mdefs}{defs(uid)}</defs>' + "".join(parts) + "".join(left) + "".join(rail) + "".join(foot) + "</svg>")
    return svg


def card_comparison(r):
    uid = "c"
    W, H = 1200, 630
    mdefs, mbody = metal(W, H, 7, uid + "m")
    A, B = r["weekA"], r["weekB"]
    routes = r["_draw"]["routes"]
    P = Plate((656, 104, 1106, 452), routes, min_y=0.03)
    parts = [mbody, plate_frame(P, uid), sat_lines(P, 13, routes=routes), rod_and_pin(P),
             text(P.x0 + 2, P.y0 - 16, f"{r['label']} 3× · SAME S0 PIN", "label", 15, "#8a949e", spacing=1.6),
             text(P.x1 - 2, P.y0 - 16, "DAILY − ENDPOINTS, %P", "label", 15, "#8a949e", anchor="end", spacing=1.6),
             x_ticks(P, P.y1 + 30, 13, 4)]
    for route in routes:
        parts.append(P.route(route, uid))
    parts.append(pin(P))
    items = []
    for route, side in zip(routes, (A, B)):
        wk = side["week"].split("-")[1]
        items.append({"route": route, "w": 168, "h": 58, "key": route["key"], "wk": wk, "D": side["D"]})
    for it, bx, by, tx, ty in place_callouts(P, items, (P.x0 + 4, P.y0 + 4, P.x1 - 4, P.y1 - 4), sat_boxes(P, 13, routes)):
        colour = "#ff8a5c" if it["D"] > 0 else "#8fb3ff" if it["D"] < 0 else "#e9edf0"
        ax = bx + it["w"] if bx + it["w"] / 2 < tx else bx
        ay = by + it["h"] / 2
        parts.append(f'<line x1="{tx:.1f}" y1="{ty:.1f}" x2="{ax:.1f}" y2="{ay:.1f}" stroke="#8d97a1" stroke-opacity=".6"/>')
        parts.append(f'<rect x="{bx:.1f}" y="{by:.1f}" width="{it["w"]}" height="{it["h"]}" rx="6" fill="#1d2227" fill-opacity=".94" stroke="#4b535b"/>')
        parts.append(f'<rect x="{bx + 10:.1f}" y="{by + 10:.1f}" width="18" height="18" rx="3" fill="#e9edf0"/>')
        parts.append(text(bx + 19, by + 24, it["key"], "label", 15, "#0f1214", anchor="middle"))
        parts.append(text(bx + 36, by + 25, it["wk"], "mono", 16, "#cfd6dc"))
        parts.append(text(bx + 10, by + 50, f"D {pp(it['D'])}", "mono", 18, colour))
    left = [f'<g transform="translate(72 52) scale(.62)">{MARK}</g>', text(156, 88, "decay", "display", 40, "#f3f6f8")]
    pill = "PRE-LAUNCH BACKTEST"
    pw = text_width(pill, "label", 20, 2.2) + 40
    left.append(f'<rect x="72" y="118" width="{pw:.0f}" height="42" rx="21" fill="#fff" fill-opacity=".04" stroke="#8d97a1" stroke-opacity=".6" stroke-dasharray="5 4"/>')
    left.append(text(92, 146, pill, "label", 20, "#e9edf0", spacing=2.2))
    move = (A["move"] + B["move"]) / 2
    head1 = f"Same {pct(move, 1)} week."
    head2 = f"{A['wDecay'] * 100:.0f}% vs {B['wDecay'] * 100:.0f}% to DECAY."
    size = min(fit(head1, "display", 520, 62, 40), fit(head2, "display", 520, 62, 40))
    left.append(text(70, 226, head1, "display", size, "#f3f6f8"))
    left.append(text(70, 226 + size * 1.05, head2, "display", size, "#f3f6f8"))
    left.append(text(74, 360, f"{r['label']} AT 3× · {A['week']} VS {B['week']}", "label", 19, "#8d97a1", spacing=2.4))
    for i, (side, key) in enumerate(((A, "A"), (B, "B"))):
        y = 400 + i * 56
        wk = side["week"].split("-")[1]
        left.append(f'<rect x="72" y="{y - 15}" width="18" height="18" rx="3" fill="#e9edf0"/>')
        left.append(text(81, y - 1, key, "label", 15, "#0f1214", anchor="middle"))
        left.append(text(100, y, wk, "mono", 20, "#cfd6dc"))
        bw, w = 250, side["wDecay"]
        left.append(f'<rect x="160" y="{y - 12}" width="{bw}" height="10" rx="5" fill="#262c32"/>')
        if w > 0:
            left.append(f'<rect x="160" y="{y - 12}" width="{bw * w:.1f}" height="10" rx="5" fill="{HEAT}"/>')
        if w < 1:
            left.append(f'<rect x="{160 + bw * w:.1f}" y="{y - 12}" width="{bw * (1 - w):.1f}" height="10" rx="5" fill="{COOL}"/>')
        d, t = side["per200"]["decay"], side["per200"]["trend"]
        left.append(text(426, y, f"{d:.0f}", "mono", 20, "#ff8a5c"))
        left.append(text(426 + text_width(f"{d:.0f} ", "mono", 20), y, ":", "mono", 20, "#737d87"))
        left.append(text(426 + text_width(f"{d:.0f} : ", "mono", 20), y, f"{t:.0f}", "mono", 20, "#8fb3ff"))
    foot = [text(72, 606, f"pathdecay.org/r/{r['id']}/", "mono", 19, "#aab3bc"),
            text(1128, 606, "HYPERLIQUID DAILY 00:00 UTC PRICES", "label", 15, "#737d87", anchor="end", spacing=1.6)]
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">'
            f'<defs>{mdefs}{defs(uid)}</defs>' + "".join(parts) + "".join(left) + "".join(foot) + "</svg>")


def fonts_conf(directory, cache):
    return ('<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>'
            f'<dir>{esc(directory)}</dir><cachedir>{esc(cache)}</cachedir>'
            '<config><rescan><int>0</int></rescan></config></fontconfig>')


def rasterise(svgs):
    """SVG -> PNG with rsvg-convert, seeing only the site's fonts (no system font can stand in)."""
    if not os.access(RSVG, os.X_OK):
        raise RuntimeError(f"{RSVG} is required to draw the link cards")
    with tempfile.TemporaryDirectory(prefix="decay-cards-") as temp:
        conf = Path(temp) / "fonts.conf"
        conf.write_text(fonts_conf(CARD_FONTS, Path(temp) / "cache"))
        env = {"PATH": "/usr/bin:/bin", "FONTCONFIG_FILE": str(conf), "HOME": temp, "LANG": "C.UTF-8"}
        for svg, png in svgs:
            check_glyphs(svg)
            result = subprocess.run([RSVG, "-w", "1200", "-h", "630", "-f", "png", "-o", str(png)], input=svg.encode(),
                                    env=env, capture_output=True)
            if result.returncode != 0 or not png.exists():
                raise RuntimeError("rsvg-convert failed: " + result.stderr.decode(errors="replace")[:400])


# ---------------------------------------------------------------- pages

def font_faces():
    out = []
    for family, weight in PAGE_FONTS:
        path = FONTS / f"{family.replace(' ', '')}-{weight}.woff2"
        encoded = base64.b64encode(path.read_bytes()).decode()
        out.append(f"@font-face{{font-family:'{family}';font-style:normal;font-weight:{weight};font-display:swap;"
                   f"src:url(data:font/woff2;base64,{encoded}) format('woff2');}}")
    return "\n".join(out)


CSS = """
:root{--plate-0:#0f1214;--plate:#171b1f;--plate-1:#1d2227;--plate-2:#262c32;--edge:#343b42;--groove:#07090b;--ink:#e9edf0;--ink-2:#aab3bc;--ink-3:#737d87;--ink-4:#4b535b;
--heat:#ff5a1f;--heat-2:#ff8a5c;--cool:#3d7bff;--cool-2:#8fb3ff;--f-display:"Barlow Semi Condensed","Barlow","Arial Narrow",sans-serif;--f-label:"Barlow Condensed","Arial Narrow",sans-serif;
--f-body:"Barlow","Helvetica Neue",Arial,sans-serif;--f-mono:"Fragment Mono",ui-monospace,"SFMono-Regular",Menlo,monospace;color-scheme:dark}
*{box-sizing:border-box}html{background:var(--plate-0)}body{margin:0;background:var(--plate-0);color:var(--ink);font:400 16px/1.55 var(--f-body);-webkit-font-smoothing:antialiased;overflow-x:hidden}
a{color:inherit}.mono{font-family:var(--f-mono);font-variant-numeric:tabular-nums}.label{font:600 11.5px/1 var(--f-label);letter-spacing:.16em;text-transform:uppercase;color:var(--ink-3)}
.decay{color:var(--heat-2)}.trend{color:var(--cool-2)}.even{color:var(--ink)}
.wrap{max-width:1240px;margin:0 auto;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
:focus-visible{outline:2px solid var(--cool-2);outline-offset:3px}
.menu{position:sticky;top:0;z-index:5}
.menu-rail{position:relative;height:60px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:28px;padding:0 16px;background:linear-gradient(180deg,#242a30,#161a1e);
box-shadow:0 1px 0 rgba(255,255,255,.06) inset,0 -1px 0 rgba(0,0,0,.8) inset,0 10px 30px rgba(0,0,0,.35)}
.menu-rail::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:1px;background:linear-gradient(90deg,transparent,rgba(255,90,31,.5) 30%,rgba(61,123,255,.5) 70%,transparent);opacity:.55}
.menu-l,.menu-r{display:flex;gap:6px}.menu-l{justify-content:flex-end}
.menu a.nv,.menu-drawer a{font:600 13.5px/1 var(--f-label);letter-spacing:.16em;text-transform:uppercase;text-decoration:none;color:var(--ink-2);padding:10px 12px;border-radius:3px}
.menu a.nv:hover{color:var(--ink)}
.menu-mark{display:flex;align-items:center;gap:10px;text-decoration:none;padding:0 6px}.mark{width:46px;height:25px;display:block}
.wordmark{font:600 24px/1 var(--f-display);color:var(--ink)}
.menu-burger{display:none;position:absolute;right:12px;top:10px}
.menu-burger summary{list-style:none;width:40px;height:40px;display:grid;align-content:center;cursor:pointer}.menu-burger summary::-webkit-details-marker{display:none}
.menu-burger summary i{display:block;width:20px;height:2px;background:var(--ink);margin:3px auto}
.menu-drawer{position:fixed;top:60px;left:0;right:0;background:#14181c;padding:12px 16px 20px;display:grid;gap:4px;box-shadow:0 20px 40px rgba(0,0,0,.5)}
@media (max-width:960px){.menu-rail{grid-template-columns:auto 1fr}.menu-l,.menu-r{display:none}.menu-burger{display:block}}
.rc-head{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px 40px;align-items:end;padding:44px 0 28px}
.rc-head .label{display:block;margin-bottom:14px}
.rc-head h1{margin:0;font:600 clamp(44px,6.4vw,84px)/.95 var(--f-display);letter-spacing:-.005em;text-shadow:0 -1px 0 rgba(0,0,0,.7),0 1px 0 rgba(255,255,255,.1)}
.rc-head h1 span{color:#7d8791}
.rc-head h1.rc-claim{font-size:clamp(38px,5.2vw,68px);line-height:1.02;text-wrap:balance}
.rc-sub{margin:14px 0 0;font:400 18px/1.4 var(--f-mono);color:#cfd6dc}
.rc-pill{display:inline-flex;align-items:center;gap:10px;margin-top:18px;padding:9px 18px 9px 14px;border:1px solid rgba(141,151,161,.6);border-radius:999px;
font:600 14px/1 var(--f-label);letter-spacing:.16em;text-transform:uppercase;color:var(--ink);background:rgba(255,255,255,.04)}
.rc-pill i{width:8px;height:8px;border-radius:50%;background:var(--ink);box-shadow:0 0 8px rgba(255,255,255,.6)}
.rc-pill.settled{border-color:rgba(233,237,240,.9);background:rgba(255,255,255,.1)}.rc-pill.voided,.rc-pill.backtest{border-style:dashed}.rc-pill.voided i{background:var(--ink-3);box-shadow:none}
.rc-lede{max-width:70ch;margin:18px 0 0;color:var(--ink-2);font-size:17px;line-height:1.5}
.rc-lede b{color:var(--ink);font-weight:500}
.rc-cta{display:grid;gap:10px;justify-items:stretch;min-width:260px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:44px;padding:0 18px;border-radius:4px;border:1px solid #4a535c;background:linear-gradient(180deg,#2c3238,#1b1f23);
color:var(--ink);font:600 13px/1 var(--f-label);letter-spacing:.16em;text-transform:uppercase;text-decoration:none;white-space:nowrap}
.btn:hover{border-color:#6b747d}.btn.primary{background:linear-gradient(180deg,#f3f6f8,#c9d0d6);color:#101315;border-color:#e9edf0}
.rc-cta .row{display:grid;grid-template-columns:1fr 1fr;gap:10px}.rc-cta .btn.sm{height:38px;font-size:12px;padding:0 12px}
.rc-frame{position:relative;padding:22px;border-radius:18px;background:linear-gradient(180deg,#22282e,#15191d);border:1px solid #39414a;
box-shadow:0 1px 0 rgba(255,255,255,.08) inset,0 30px 60px rgba(0,0,0,.45)}
.rc-frame>.rv{position:absolute;width:9px;height:9px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#f4f6f8,#8d969f 55%,#2a2f34);box-shadow:0 1px 2px rgba(0,0,0,.8)}
.rc-frame>.rv:nth-of-type(1){left:10px;top:10px}.rc-frame>.rv:nth-of-type(2){right:10px;top:10px}.rc-frame>.rv:nth-of-type(3){left:10px;bottom:10px}.rc-frame>.rv:nth-of-type(4){right:10px;bottom:10px}
.rc-plate svg{display:block;width:100%;height:auto;border-radius:10px}.rc-plate .nar{display:none}
@media (max-width:700px){.rc-plate .wide{display:none}.rc-plate .nar{display:block}.rc-frame{padding:12px;border-radius:14px}}
.rc-cap{margin:10px 4px 0;color:var(--ink-3);font-size:13px}
.rc-sum{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;margin:26px 0 0;border-radius:10px;overflow:hidden;background:#2a3036;border:1px solid #2a3036}
.rc-sum>div{background:linear-gradient(176deg,#1d2227,#15191c);padding:14px 16px 16px;min-width:0}
.rc-sum dt{font:600 11.5px/1 var(--f-label);letter-spacing:.16em;text-transform:uppercase;color:var(--ink-3)}
.rc-sum dd{margin:9px 0 0;font:400 20px/1.2 var(--f-mono);font-variant-numeric:tabular-nums;color:var(--ink);overflow-wrap:anywhere}
.rc-sum dd small{display:block;margin-top:5px;font:400 12.5px/1.4 var(--f-body);color:var(--ink-3)}
.rc-sum .wide2{grid-column:span 2}.rc-sum .wide3{grid-column:span 3}.rc-sum .full{grid-column:1/-1}
.split{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--plate-2);box-shadow:inset 0 1px 2px rgba(0,0,0,.7);margin-top:10px}
.split .s-d{background:linear-gradient(90deg,#c23a00,var(--heat))}.split .s-t{background:linear-gradient(90deg,var(--cool),#2a5bd6)}
.rc-note{margin:14px 2px 0;color:var(--ink-3);font-size:13.5px;line-height:1.5;max-width:90ch}
.rc-sec{margin-top:46px}.rc-sec h2{margin:0 0 6px;font:600 30px/1.1 var(--f-display)}.rc-sec>p{margin:0 0 18px;color:var(--ink-2);max-width:80ch}
.rc-t{width:100%;border-collapse:collapse;font-size:14px}
.rc-t th{font:600 11.5px/1.2 var(--f-label);letter-spacing:.14em;text-transform:uppercase;color:var(--ink-3);text-align:right;padding:0 10px 10px;border-bottom:1px solid #2a3036;white-space:nowrap}
.rc-t td{padding:11px 10px;border-bottom:1px solid #20262b;text-align:right;font-family:var(--f-mono);font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--ink)}
.rc-t th:first-child,.rc-t td:first-child,.rc-t th.l,.rc-t td.l{text-align:left}
.rc-t td.dim{color:var(--ink-4)}.rc-t a{color:var(--ink-2);text-decoration:underline;text-decoration-color:rgba(170,179,188,.35);text-underline-offset:3px}.rc-t a:hover{color:var(--ink)}
.rc-t tr.due td{color:var(--ink-4)}.rc-t td.decay{color:var(--heat-2)}.rc-t td.trend{color:var(--cool-2)}
.rc-t th.nc{font:400 12px/1.2 var(--f-mono);letter-spacing:0;text-transform:none}
.rc-m{display:none;list-style:none;margin:0;padding:0;font-family:var(--f-mono);font-variant-numeric:tabular-nums;font-size:13.5px}
.rc-m li{display:grid;grid-template-columns:34px minmax(0,1fr) auto;gap:4px 10px;padding:11px 0;border-bottom:1px solid #20262b;align-items:baseline}
.rc-m li>b{font-weight:400;color:var(--ink)}.rc-m .when{color:var(--ink-2)}.rc-m .px{text-align:right;color:var(--ink)}
.rc-m .rk{grid-column:2;color:var(--ink-3)}.rc-m .d{text-align:right}.rc-m .lk{grid-column:2/4;display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12.5px}
.rc-m .lk a{color:var(--ink-2);text-decoration:underline;text-decoration-color:rgba(170,179,188,.35);text-underline-offset:3px}.rc-m .lk i{font-style:normal;color:var(--ink-3)}
.rc-m li.due{color:var(--ink-4)}.rc-m li.due>*{color:var(--ink-4)}
.rc-m .ab{display:grid;gap:3px}.rc-m .ab span{color:var(--ink-3)}.rc-m .ab span em{font-style:normal;color:var(--ink)}
.rc-m-h{display:none;margin:0 0 4px;font:400 12px/1.4 var(--f-mono);color:var(--ink-3)}
.nw{white-space:nowrap}
.rc-cards{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:26px}
.rc-card{padding:18px 20px;border-radius:10px;background:linear-gradient(176deg,#1d2227,#15191c);border:1px solid #2f363d}
.rc-card h3{margin:0;display:flex;align-items:center;gap:10px;font:600 22px/1.1 var(--f-display)}
.rc-card h3 b{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:4px;background:var(--ink);color:#0f1214;font:600 14px/1 var(--f-label)}
.rc-card h3 em{font-style:normal;font:400 14px/1 var(--f-mono);color:var(--ink-3)}
.rc-card dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:14px 0 0}
.rc-card dt{font:600 11px/1 var(--f-label);letter-spacing:.14em;text-transform:uppercase;color:var(--ink-3)}.rc-card dd{margin:6px 0 0;font:400 17px/1.2 var(--f-mono)}
.rc-addr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px;margin:0;font-size:14px}
.rc-addr div{display:grid;gap:4px;min-width:0}.rc-addr dt{font:600 11.5px/1 var(--f-label);letter-spacing:.16em;text-transform:uppercase;color:var(--ink-3)}
.rc-addr dd{margin:0;font-family:var(--f-mono);overflow-wrap:anywhere;color:var(--ink-2)}.rc-addr a{color:var(--ink-2)}
.rc-next{position:relative;display:grid;grid-template-columns:minmax(0,auto) minmax(0,1fr) auto;gap:14px 32px;align-items:center;margin-top:30px;padding:18px 22px;
border-radius:10px;background:linear-gradient(176deg,#22282e,#171b1f);border:1px solid #39414a;box-shadow:0 1px 0 rgba(255,255,255,.07) inset,0 14px 30px rgba(0,0,0,.35)}
.rc-next::before{content:"";position:absolute;left:18px;right:18px;top:-1px;height:1px;background:linear-gradient(90deg,transparent,rgba(255,90,31,.6) 30%,rgba(61,123,255,.6) 70%,transparent)}
.rc-next-h{display:grid;gap:8px}.rc-next-h .label{color:var(--ink-2)}.rc-next-h b{font-weight:400;font-size:15px;color:var(--ink)}
.rc-next-b p{margin:0}.rc-next-b p.mono{font-size:15px;color:var(--ink)}.rc-next-b p+p{margin-top:5px;color:var(--ink-2);font-size:14.5px}
.rc-chain .rc-ev{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 18px;padding:14px 16px;border-radius:8px;background:linear-gradient(176deg,#1d2227,#15191c);border:1px solid #2f363d}
.rc-evn{font-size:14px;color:var(--ink)}.rc-evn i{font-style:normal;color:var(--ink-3)}.rc-chain .rc-ev>.mono{color:var(--ink-2);font-size:14px}.rc-ev-m{color:var(--ink-2);font-size:14px}.rc-ev-m b{font-weight:400;color:var(--ink)}
.rc-ev-tx{margin-left:auto;font-size:14px}.rc-chain a{color:var(--ink-2);text-decoration:underline;text-decoration-color:rgba(170,179,188,.35);text-underline-offset:3px}.rc-chain a:hover{color:var(--ink)}
.rc-claims{margin-top:14px}.rc-claims ol{list-style:none;margin:8px 0 0;padding:0}
.rc-claims li{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,.7fr) minmax(0,1fr) minmax(0,1.2fr);gap:4px 16px;padding:10px 4px;border-bottom:1px solid #20262b;font-size:14px;align-items:baseline}
.rc-claims li span:nth-child(3){text-align:right}.rc-claims li .decay,.rc-claims li .trend{font:600 12px/1 var(--f-label);letter-spacing:.16em}
.rc-sec>.rc-empty{margin:16px 2px 0;color:var(--ink-2)}.rc-empty .mono{font-size:14.5px}.rc-sec>.rc-fund{margin:18px 2px 0;color:var(--ink-2);font-size:14.5px}
.foot{border-top:1px solid var(--edge);margin-top:64px;padding:40px 0 60px;color:var(--ink-3);font-size:13px}
.foot .wrap{display:flex;flex-wrap:wrap;gap:18px 40px;justify-content:space-between;align-items:center}
.foot .mark{width:60px;height:32px}.foot a{color:var(--ink-2);text-decoration:none}.foot a:hover{color:var(--ink)}
.foot nav{display:flex;gap:22px;flex-wrap:wrap;font:600 12px/1 var(--f-label);letter-spacing:.16em;text-transform:uppercase}
.foot-c{display:grid;gap:8px;justify-items:end;text-align:right}.ext{font-size:12px;color:var(--ink-4)}
.ext a{text-decoration:underline;text-decoration-color:rgba(170,179,188,.4);text-underline-offset:3px}
@media (max-width:960px){.rc-sum .wide3{grid-column:span 1}.rc-head{grid-template-columns:minmax(0,1fr)}.rc-cta{min-width:0;max-width:520px}.rc-sum{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:700px){
.rc-head{padding:30px 0 22px}.rc-sub{font-size:15px}.rc-lede{font-size:16px}.rc-pill{font-size:12.5px;letter-spacing:.12em}
.rc-sum dd{font-size:17px}.rc-cards{grid-template-columns:1fr}.rc-card dl{grid-template-columns:repeat(2,minmax(0,1fr))}.rc-addr{grid-template-columns:1fr}
.rc-t{display:none}.rc-m,.rc-m-h{display:block}.rc-m li{display:grid}.rc-addr dd{font-size:12px}
.foot-c{justify-items:start;text-align:left}
.rc-next{grid-template-columns:minmax(0,1fr);padding:16px 16px 18px}.rc-next .btn{width:100%}.rc-next-b p.mono{font-size:14px}
.rc-ev-tx{margin-left:0}.rc-claims li{grid-template-columns:minmax(0,1fr) auto;padding:10px 2px}.rc-claims li span:nth-child(3){text-align:left}.rc-claims li span:nth-child(2),.rc-claims li span:nth-child(4){text-align:right}}
"""

PAGE_MARK = ('<svg class="mark" viewBox="0 0 120 64" aria-hidden="true">'
             '<path d="M14 32 C30 2, 90 2, 106 32 L97 32 C84 13, 36 13, 23 32 Z" fill="#3d7bff"/>'
             '<polygon points="16,32 30,58 44,32" fill="#ff5a1f"/><polygon points="46,32 56,50 66,32" fill="#ff5a1f" opacity=".8"/>'
             '<polygon points="68,32 74,42 80,32" fill="#ff5a1f" opacity=".58"/><rect x="12" y="28.5" width="96" height="7" rx="3.5" fill="#e9edf0"/>'
             '<circle cx="14" cy="32" r="9.5" fill="#e9edf0"/><circle cx="14" cy="32" r="3.6" fill="#0f1214"/>'
             '<circle cx="106" cy="32" r="9.5" fill="#e9edf0"/><circle cx="106" cy="32" r="3.6" fill="#0f1214"/></svg>')
NAV = (("/", "Route"), ("/#epochs", "Epochs"), ("/#record", "Record"), ("/#token", "$DECAY"), ("/#docs", "Docs"))


def menu():
    link = lambda href, t: f'<a class="nv" href="{href}">{t}</a>'
    return ('<header class="menu"><div class="menu-rail">'
            f'<nav class="menu-l" aria-label="Site">{"".join(link(h, t) for h, t in NAV[:3])}</nav>'
            f'<a class="menu-mark" href="/" aria-label="decay home">{PAGE_MARK}<span class="wordmark">decay</span></a>'
            f'<nav class="menu-r" aria-label="Site">{"".join(link(h, t) for h, t in NAV[3:])}</nav>'
            '<details class="menu-burger"><summary aria-label="Menu"><i></i><i></i></summary>'
            f'<nav class="menu-drawer">{"".join(f"<a href=\"{h}\">{t}</a>" for h, t in NAV)}</nav></details>'
            '</div></header>')


def footer(data):
    return ('<footer class="foot"><div class="wrap">' + PAGE_MARK.replace('class="mark"', 'class="mark" style="width:60px;height:32px"')
            + f'<nav>{"".join(f"<a href=\"{h}\">{t}</a>" for h, t in NAV)}</nav>'
            f'<div class="foot-c"><span class="mono">Elysium 99901 · block {data["chain"]["elysium_block"]:,} · snapshot {esc(data["fetched"])}</span>'
            f'<span class="ext mono"><a href="{GITHUB}" target="_blank" rel="noopener noreferrer">github.com/pathdecay/decay</a> · '
            f'<a href="{X_URL}" target="_blank" rel="noopener noreferrer">x.com/pathdecay</a></span></div></div></footer>')


def head(r, title, description, url):
    rid = r["id"]
    page = f"{url}/r/{rid}/" if url else f"/r/{rid}/"
    image = f"{url}/r/{rid}/og.png" if url else f"/r/{rid}/og.png"
    t, d = esc(title), esc(description)
    return ('<!doctype html><html lang="en"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
            f'<title>{t}</title><meta name="description" content="{d}"><meta name="theme-color" content="#14171A">'
            f'<link rel="canonical" href="{esc(page)}">'
            '<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48"><link rel="icon" href="/favicon.svg" type="image/svg+xml">'
            '<link rel="apple-touch-icon" href="/apple-touch-icon.png">'
            '<meta property="og:type" content="article"><meta property="og:site_name" content="decay">'
            f'<meta property="og:title" content="{t}"><meta property="og:description" content="{d}">'
            f'<meta property="og:url" content="{esc(page)}"><meta property="og:image" content="{esc(image)}">'
            '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">'
            f'<meta property="og:image:alt" content="{t}">'
            f'<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="{t}">'
            f'<meta name="twitter:description" content="{d}"><meta name="twitter:image" content="{esc(image)}">'
            f'<style>\n{font_faces()}\n{CSS}</style></head><body>')


def plate_svg(routes, *, wide, uid, marks=(), callouts=None, tip_label=None):
    """The receipt's plate, fitted to the week, and beside it the SAT-500 split gauge with this week's split marked."""
    if wide:
        W, H, box, fs, scale_x = 1000, 450, (78, 40, 830, 384), 12, 852
    else:
        W, H, box, fs, scale_x = 360, 340, (42, 34, 290, 288), 11, 304
    P = Plate(box, routes, min_y=0.01)
    mdefs, mbody = metal(W, H, 11 if wide else 13, uid + "m", density=1.4)
    parts = [mbody, y_ticks(P, P.x0 - 8, fs, 6 if wide else 4)]
    parts.append(sat_lines(P, fs, wide, routes))
    parts.append(rod_and_pin(P))
    parts.append(x_ticks(P, P.y1 + (24 if wide else 22), fs, 6 if wide else 4))
    parts.append(text((P.x0 + P.x1) / 2, H - (12 if wide else 8), "PRICE VS S0 · 00:00 UTC", "label", fs, "#737d87", anchor="middle", spacing=1.4))
    if wide:
        parts.append(f'<g transform="translate({P.x0 - 50} {(P.y0 + P.y1) / 2:.0f}) rotate(-90)">'
                     + text(0, 0, "RESET DAILY − ENDPOINTS (%P) · TREND ABOVE, DECAY BELOW", "label", fs, "#737d87", anchor="middle", spacing=1.4) + "</g>")
    # the split gauge: w = clamp(0.5 + D / 0.10, 0, 1) from TREND 200 at the top to DECAY 200 at the bottom, even at the rod
    sx, y_top, y_bot = scale_x, P.y0 + 6, P.y1 - 6
    gauge = lambda w: y_top + w * (y_bot - y_top)
    parts.append(f'<rect x="{sx}" y="{y_top:.1f}" width="6" height="{y_bot - y_top:.1f}" rx="3" fill="url(#{uid}sc)"/>')
    if wide:
        parts += [text(sx + 3, y_top - 14, "SPLIT", "label", fs, "#737d87", anchor="middle", spacing=1.4),
                  text(sx + 16, y_top + 8, "TREND 200", "mono", fs, "#8fb3ff"), text(sx + 16, y_top + 24, "DECAY 0", "mono", fs, "#737d87"),
                  text(sx + 16, P.mid + 4, "100 : 100", "mono", fs, "#cfd6dc"), text(sx + 16, P.mid + 20, "even", "mono", fs, "#737d87"),
                  text(sx + 16, y_bot - 16, "DECAY 200", "mono", fs, "#ff8a5c"), text(sx + 16, y_bot, "TREND 0", "mono", fs, "#737d87")]
    else:
        parts += [text(sx + 3, y_top - 8, "T", "label", fs, "#8fb3ff", anchor="middle"), text(sx + 3, y_bot + 16, "D", "label", fs, "#ff8a5c", anchor="middle")]
    for route in routes:
        if len(route["pts"]) > 1:
            parts.append(P.route(route, uid, width=3.2 if wide else 2.4, dot=3.4 if wide else 2.6, tip=6.5 if wide else 5))
    parts.append(pin(P, 12 if wide else 9))
    for w, key in marks:
        y = gauge(w)
        parts.append(f'<path d="M{sx - 4} {y:.1f}l-9 -6v12z" fill="#e9edf0"/>')
        if key:
            parts.append(text(sx - 18, y + 4, key, "label", fs, "#cfd6dc", anchor="end"))
    if tip_label and routes and len(routes[0]["pts"]) > 1:
        parts.append(tip_text(P, routes[0], tip_label, fs + 1, 10))
    if callouts:
        items = [{"route": c["route"], "w": 150 if wide else 96, "h": 48 if wide else 44, **c} for c in callouts]
        avoid = sat_boxes(P, fs, routes) if wide else ()
        for it, bx, by, tx, ty in place_callouts(P, items, (P.x0 + 4, P.y0 + 4, P.x1 - 4, P.y1 - 4), avoid):
            colour = "#ff8a5c" if it["D"] > 0 else "#8fb3ff" if it["D"] < 0 else "#e9edf0"
            ax = bx + it["w"] if bx + it["w"] / 2 < tx else bx
            parts.append(f'<line x1="{tx:.1f}" y1="{ty:.1f}" x2="{ax:.1f}" y2="{by + it["h"] / 2:.1f}" stroke="#8d97a1" stroke-opacity=".6"/>')
            parts.append(f'<rect x="{bx:.1f}" y="{by:.1f}" width="{it["w"]}" height="{it["h"]}" rx="5" fill="#1d2227" fill-opacity=".94" stroke="#4b535b"/>')
            parts.append(f'<rect x="{bx + 8:.1f}" y="{by + 8:.1f}" width="15" height="15" rx="3" fill="#e9edf0"/>')
            parts.append(text(bx + 15.5, by + 20, it["key"], "label", 12, "#0f1214", anchor="middle"))
            parts.append(text(bx + 30, by + 20, it["wk"], "mono", fs, "#cfd6dc"))
            parts.append(text(bx + 8, by + it["h"] - 9, f"D {pp(it['D'])}", "mono", fs + (3 if wide else 0), colour))
    scale = (f'<linearGradient id="{uid}sc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{COOL}"/>'
             f'<stop offset=".5" stop-color="#5d666f"/><stop offset="1" stop-color="{HEAT}"/></linearGradient>')
    return (f'<svg class="{"wide" if wide else "nar"}" viewBox="0 0 {W} {H}" role="img" aria-label="Path plate">'
            f'<defs>{mdefs}{defs(uid)}{scale}</defs>' + "".join(parts) + "</svg>")


def short_link(href, value):
    return (f'<a href="{esc(href)}" target="_blank" rel="noopener noreferrer" title="{esc(value)}">'
            f'{esc(value[:8])}…{esc(value[-6:])}</a>')


def tx_cell(href, value):
    return f'<td class="l">{short_link(href, value)}</td>' if value else '<td class="l dim">·</td>'


def loading_strip(r):
    """The week taking deposits now, under the receipt: its pools, and the way in."""
    nl = r.get("nextLoading")
    if not nl:
        return ""
    t = datetime.datetime.fromisoformat(nl["closesUtc"].replace("Z", "+00:00"))
    closes = f"closes {t.day} {MONTHS[t.month - 1]} {t:%H:%M} UTC"
    return ('<section class="rc-next" aria-label="Next week loading">'
            f'<div class="rc-next-h"><span class="label">NEXT WEEK LOADING · {esc(nl["week"])}</span><b class="mono">{esc(closes)}</b></div>'
            f'<div class="rc-next-b"><p class="mono">DECAY {money(nl["vDecayUsdc"])} · TREND {money(nl["vTrendUsdc"])} USDC · '
            f'{money(nl["matchedPrincipalUsdc"])} matched each side</p><p>Deposits from 1 USDC · no $DECAY required.</p></div>'
            f'<a class="btn primary" href="/#epoch-{esc(r["slug"])}">Load {esc(nl["week"])} →</a></section>')


def short_addr(value):
    return f"{value[:6]}…{value[-4:]}"


def settlement_section(r, explorer):
    """For a settled or voided week with an audit: the settle or void transaction, every claim so far, and who funded the pool."""
    s, phase = r.get("settlement"), r["phase"]
    if not s or phase not in ("SETTLED", "VOIDED"):
        return ""
    settled = phase == "SETTLED"
    name, tx, block = ("EpochSettled", s["settleTx"], s["settleBlock"]) if settled else ("EpochVoided", s["voidTx"], s["voidBlock"])
    claims = s["payoutClaims"] if settled else s["refundClaims"]
    claim_name, call = ("PayoutClaimed", "claimPayout()") if settled else ("Refunded", "claimRefund()")
    rows = []
    if tx:
        extra = ""
        if not settled and s["missingStep"] is not None:
            day = (r["stamps"][s["missingStep"]]["day"]) * DAY_MS
            extra = f'<span class="rc-ev-m">missing stamp <b class="mono">S{s["missingStep"]}</b> · {day_stamp(day)} 00:00 UTC</span>'
        rows.append(f'<div class="rc-ev"><span class="rc-evn mono">{name}</span><span class="mono">block {block:,}</span>{extra}'
                    f'<span class="rc-ev-tx mono">{short_link(f"{explorer}/tx/{tx}", tx)}</span></div>')
    if claims:
        items = "".join(
            f'<li><span class="mono" title="{esc(c["user"])}">{esc(short_addr(c["user"]))}</span>'
            f'<span class="{"decay" if c["side"] == "DECAY" else "trend"}">{c["side"]}</span>'
            f'<span class="mono">{money(c["amountUsdc"])} USDC</span>'
            f'<span class="mono">{short_link(f"{explorer}/tx/{c["tx"]}", c["tx"])}</span></li>' for c in claims)
        rows.append(f'<div class="rc-claims"><span class="rc-evn mono">{claim_name} <i>· {len(claims)}</i></span><ol>{items}</ol></div>')
    else:
        rows.append(f'<p class="rc-empty">No wallet has called <span class="mono">{call}</span> yet.</p>')
    b = s.get("depositorBreakdown")
    if b:
        parts = [f"{money(b['houseUsdc'])} USDC house seed", f"{money(b['externalUsdc'])} USDC external"
                 + (f" from {b['externalWallets']} wallet{'s' if b['externalWallets'] != 1 else ''}" if b["externalWallets"] else "")]
        if b["teamUsdc"]:
            parts.append(f"{money(b['teamUsdc'])} USDC team")
        rows.append(f'<p class="rc-fund">Pool funding: {" · ".join(parts)}</p>')
    head = ("Settled on chain", "<span class=\"mono\">settle()</span> fixed the split. Each wallet then claims its own share; these are the claims so far.") if settled else \
        ("Voided on chain", "<span class=\"mono\">voidEpoch()</span> voided the week over a missing stamp. Each depositor claims the whole deposit back; these are the refunds so far.")
    return (f'<section class="rc-sec rc-chain"><h2>{head[0]}</h2><p>{head[1]}</p>' + "".join(rows) + "</section>")


def epoch_page(r, data, url, explorer):
    s, n, label, lev = r["summary"], r["stampsReceived"], r["label"], r["leverage"]
    phase = r["phase"]
    dec = r["_draw"]["decimals"]
    status = (f"{n} of 8 official stamps · running" if phase == "RUNNING" else
              "8 of 8 official stamps · settled" if phase == "SETTLED" else "voided · 100% refundable via claimRefund()")
    move = s["move"] if s else 0
    if phase == "VOIDED":
        lede = (f"This week was voided over a missing stamp. Every depositor claims back 100% of the deposit with "
                f"<span class=\"mono\">claimRefund()</span>. The stamps that did arrive are below.")
    elif phase == "SETTLED":
        D = s["D"]
        lede = (f"{esc(label)} ended {esc(r['week'])} <b>{pct(move)}</b>. The {lev}× reset every midnight finished "
                f"<b>{abs(D) * 100:.2f}%p {'under' if D > 0 else 'over'}</b> the endpoint {lev}×, so the vault settled "
                f"<b class=\"decay\">DECAY {s['per200']['decay']:.2f}</b> of each 200.")
    elif n >= 3:
        D = s["D"]
        rel = "under" if D > 0 else "over" if D < 0 else "level with"
        lede = (f"{esc(label)} moved <b>{pct(move)}</b> from S0 to S{n - 1}. So far the {lev}× reset every midnight is "
                f"<b>{abs(D) * 100:.2f}%p {rel}</b> the endpoint {lev}×. At S{n - 1} the rule reads "
                f"<b class=\"decay\">DECAY {s['per200']['decay']:.2f}</b> : <b class=\"trend\">{s['per200']['trend']:.2f} TREND</b> of each 200. "
                f"Only S7 makes it final.")
    elif n == 2:
        lede = (f"{esc(label)} moved <b>{pct(move)}</b> from S0 to S1. After one step the reset and the endpoint {lev}× are the same, "
                f"so D stays 0 until S2.")
    elif n == 1:
        lede = f"S0 is stamped at <b class=\"mono\">{price_text(r['stamps'][0]['raw'], dec)}</b>. D stays 0 until S2."
    else:
        lede = f"No stamp yet. S0 is due at 00:00 UTC on {day_stamp(r['stamps'][0]['day'] * DAY_MS)}."
    pill_cls = phase.lower()
    # summary: four across on a wide screen, two on a phone; the split bar takes a double cell, the allocation a full row
    cells = []
    first, pool = r["stamps"][0], r["pool"]
    if n:
        last = r["stamps"][n - 1]
        cells.append(("S0 · " + day_stamp(first["day"] * DAY_MS), price_text(first["raw"], dec), "official 0x0807 price"))
        if n > 1:
            cells.append((f"S{n - 1} · {day_stamp(last['day'] * DAY_MS)}", price_text(last["raw"], dec), pct(move) + " since S0"))
        else:
            cells.append(("Next stamp", "S1", f"due {day_stamp(r['stamps'][1]['day'] * DAY_MS)} 00:00 UTC"))
        if n > 1:
            cells.append(("R_lin · endpoints " + str(lev) + "×", pct(s["rLin"]), f"{lev} × (S{n - 1} / S0 − 1)"))
            cells.append(("R_comp · reset daily", pct(s["rComp"]), f"{lev}× compounded over {n - 1} step{'s' if n - 1 != 1 else ''}"))
    side = "decay" if s and s["D"] > 0 else "trend" if s and s["D"] < 0 else "even"
    if s and n > 1 and phase != "VOIDED":
        cells.append((f"Gap D {'· final' if phase == 'SETTLED' else f'at S{n - 1}'}", pp(s["D"]), "R_lin − R_comp", side))
    seeded = ' · <span class="nw">house-seeded</span>' if pool["houseSeeded"] else ""
    cells.append(("Matched each side", f"{money(pool['matchedPrincipalUsdc'])} USDC",
                  f'<small>pools DECAY {money(pool["vDecayUsdc"])} · TREND {money(pool["vTrendUsdc"])}{seeded}</small>'))
    if s and n > 1 and phase != "VOIDED":
        w = s["wDecay"]
        cells.append((("Settled split" if phase == "SETTLED" else f"Split at S{n - 1}") + " per 200",
                       f'<span class="decay">{s["per200"]["decay"]:.2f}</span> : <span class="trend">{s["per200"]["trend"]:.2f}</span>',
                       f'<div class="split"><i class="s-d" style="flex:{w:.6f}"></i><i class="s-t" style="flex:{1 - w:.6f}"></i></div>',
                       None, "wide2"))
    if phase == "VOIDED":
        cells.append(("Refundable", f"{money(pool['vDecayUsdc'] + pool['vTrendUsdc'])} USDC",
                      f'<small>every deposit, in full, with <span class="mono">claimRefund()</span></small>', None, "wide3"))
    if phase == "SETTLED":
        cells.append(("Allocated pool · DECAY : TREND",
                      f'<span class="decay">{money(pool["allocatedDecayUsdc"])}</span> : <span class="trend">{money(pool["allocatedTrendUsdc"])}</span> USDC',
                      f'<small>{esc(ALLOCATION_NOTE)}</small>', None, "full"))
    sum_html = []
    for c in cells:
        title, value, small = c[0], c[1], c[2]
        cls = c[3] if len(c) > 3 and c[3] else ""
        span = c[4] if len(c) > 4 else ""
        sm = small if small.startswith("<") else f"<small>{esc(small)}</small>"
        sum_html.append(f'<div class="{span}"><dt>{esc(title)}</dt><dd class="{cls}">{value}{sm}</dd></div>')
    rows, items = [], []
    for st in r["stamps"]:
        k = st["k"]
        when = day_stamp(st["day"] * DAY_MS) + " 00:00"
        if st["price"] is None:
            due = "due" if phase == "RUNNING" else "not stamped"
            rows.append(f'<tr class="due"><td>S{k}</td><td class="l">{when}</td><td>{due}</td><td class="dim">·</td><td class="dim">·</td>'
                        '<td class="l dim">·</td><td class="l dim">·</td></tr>')
            items.append(f'<li class="due"><b>S{k}</b><span class="when">{when}</span><span class="px">{due}</span></li>')
            continue
        step = pct(st["stepReturn"]) if st["stepReturn"] is not None else "·"
        gap = st["gapD"]
        gcls = "decay" if gap > 0 else "trend" if gap < 0 else ""
        tx_href, tk_href = f"{HYPEREVM_EXPLORER}/tx/{st['relayTx']}", f"{explorer}/tx/{st['ticketId']}"
        rows.append(f'<tr><td>S{k}</td><td class="l">{when}</td><td>{price_text(st["raw"], dec)}</td><td>{step}</td>'
                    f'<td class="{gcls}">{pp(gap)}</td>' + tx_cell(tx_href, st["relayTx"]) + tx_cell(tk_href, st["ticketId"]) + "</tr>")
        links_m = (f'<span class="lk"><span><i>stampBatch</i> {short_link(tx_href, st["relayTx"])}</span>'
                   f'<span><i>ticket</i> {short_link(tk_href, st["ticketId"])}</span></span>') if st["relayTx"] else ""
        items.append(f'<li><b>S{k}</b><span class="when">{when}</span><span class="px">{price_text(st["raw"], dec)}</span>'
                     f'<span class="rk">r_k {step}</span><span class="d {gcls}">D {pp(gap)}</span>{links_m}</li>')
    c = r["contracts"]
    addr = lambda base, a: f'<a href="{esc(base)}/address/{esc(a)}" target="_blank" rel="noopener noreferrer">{esc(a)}</a>'
    contracts = (f'<dl class="rc-addr"><div><dt>DecayVault · Elysium 99901</dt><dd>{addr(explorer, c["vault"])}</dd></div>'
                 f'<div><dt>DecayLens · Elysium 99901</dt><dd>{addr(explorer, c["lens"])}</dd></div>'
                 f'<div><dt>RelayOracle · HyperEVM 999</dt><dd>{addr(HYPEREVM_EXPLORER, c["relay"])}</dd></div>'
                 f'<div><dt>Oracle precompile · HyperEVM 999</dt><dd>{esc(ORACLE)} · index {r["index0807"]}</dd></div></dl>')
    routes = r["_draw"]["routes"]
    marks = [(s["wDecay"], None)] if s and phase != "VOIDED" else []
    tip = f"S{n - 1}" if n > 1 else None
    plate = (plate_svg(routes, wide=True, uid="pw", marks=marks, tip_label=tip)
             + plate_svg(routes, wide=False, uid="pn", marks=marks, tip_label=tip))
    title = f"{label} at {lev}× · {r['week']} · " + (status if phase != "VOIDED" else "voided")
    desc = (f"Receipt for decay epoch {r['epochId']}: {label} at {lev}×, {r['week']} ({r['range']}). {status[0].upper() + status[1:]}. "
            "Every official 0x0807 stamp with its HyperEVM relay transaction and Elysium ticket.")
    links_ = r["links"]
    note = ('<p class="rc-note">The matched pool is split by the settled weight. Each wallet claims its own share with '
            '<span class="mono">claimPayout()</span>; what each wallet has claimed is tracked per position in DecayVault.</p>') if phase == "SETTLED" else ""
    body = (head(r, title, desc, url) + menu() + '<main class="wrap">'
            '<section class="rc-head"><div>'
            f'<span class="label">Receipt · {esc(label)} · {esc(KIND.get(r["market"], ""))} · oracle index {r["index0807"]} · epoch {r["epochId"]}</span>'
            f'<h1>{esc(label)} <span>at {lev}×</span></h1>'
            f'<p class="rc-sub">{esc(r["week"])} · {esc(r["range"])}</p>'
            f'<p class="rc-pill {pill_cls}"><i></i>{esc(status)}</p>'
            f'<p class="rc-lede">{lede}</p></div>'
            '<div class="rc-cta">'
            f'<a class="btn primary" href="{esc(r["_draw"]["app"])}">Open interactive plate →</a>'
            f'<div class="row"><a class="btn sm" href="./data.json">Raw JSON</a><a class="btn sm" href="./og.png">OG card</a></div>'
            f'<a class="btn sm" href="{GITHUB}" target="_blank" rel="noopener noreferrer">Verify contracts (GitHub)</a></div></section>'
            f'<section class="rc-frame rc-plate"><i class="rv"></i><i class="rv"></i><i class="rv"></i><i class="rv"></i>{plate}</section>'
            f'<p class="rc-cap">Official stamps only: each point is one 00:00 UTC price read from HyperEVM <span class="mono">0x0807</span> '
            f'and stored by DecayVault. Below the rod the gap pays DECAY, above it TREND; the gauge on the right reads the split, '
            f'and past ±5%p one side takes all 200.</p>'
            f'<dl class="rc-sum">{"".join(sum_html)}</dl>{note}'
            + settlement_section(r, explorer) + loading_strip(r) +
            '<section class="rc-sec"><h2>Eight midnights</h2>'
            '<p>One row per 00:00 UTC stamp. <span class="mono">r_k</span> is the day\'s move, <span class="mono">D</span> the gap after it. '
            'The links open the HyperEVM transaction that read the price and the Elysium ticket that carried it to DecayVault.</p>'
            '<table class="rc-t"><thead><tr><th>Stamp</th><th class="l">UTC</th><th>0x0807 price</th><th class="nc">r_k</th><th class="nc">D</th>'
            '<th class="l">HyperEVM stampBatch</th><th class="l">Elysium ticket</th></tr></thead>'
            f'<tbody>{"".join(rows)}</tbody></table><ol class="rc-m">{"".join(items)}</ol></section>'
            f'<section class="rc-sec"><h2>Contracts</h2><p>No owner, no admin role, no upgrade path. Read them yourself.</p>{contracts}</section>'
            '</main>' + footer(data) + "</body></html>")
    return body


def comparison_page(r, data, url):
    A, B = r["weekA"], r["weekB"]
    label = r["label"]
    head1 = f"Same {pct((A['move'] + B['move']) / 2, 1)} week. {A['wDecay'] * 100:.0f}% vs {B['wDecay'] * 100:.0f}% to DECAY."
    routes = r["_draw"]["routes"]
    callouts = [{"route": routes[0], "key": "A", "wk": A["week"].split("-")[1], "D": A["D"]},
                {"route": routes[1], "key": "B", "wk": B["week"].split("-")[1], "D": B["D"]}]
    marks = [(A["wDecay"], "A"), (B["wDecay"], "B")]
    plate = (plate_svg(routes, wide=True, uid="pw", marks=marks, callouts=callouts)
             + plate_svg(routes, wide=False, uid="pn", marks=marks, callouts=callouts))

    def card(side, key):
        D = side["D"]
        cls = "decay" if D > 0 else "trend" if D < 0 else ""
        w = side["wDecay"]
        return (f'<div class="rc-card"><h3><b>{key}</b>{esc(side["week"])} <em>{esc(side["range"])}</em></h3>'
                f'<dl><div><dt>Price</dt><dd>{pct(side["move"])}</dd></div><div><dt>R_lin</dt><dd>{pct(side["rLin"])}</dd></div>'
                f'<div><dt>R_comp</dt><dd>{pct(side["rComp"])}</dd></div><div><dt>Gap D</dt><dd class="{cls}">{pp(D)}</dd></div>'
                f'<div><dt>Split per 200</dt><dd><span class="decay">{side["per200"]["decay"]:.2f}</span> : <span class="trend">{side["per200"]["trend"]:.2f}</span></dd></div>'
                f'<div><dt>DECAY share</dt><dd>{w * 100:.2f}%</dd></div></dl>'
                f'<div class="split"><i class="s-d" style="flex:{w:.6f}"></i><i class="s-t" style="flex:{1 - w:.6f}"></i></div></div>')
    rows, items = [], []
    step = lambda st: pct(st["stepReturn"]) if st["stepReturn"] is not None else "·"
    gc = lambda v: "decay" if v > 0 else "trend" if v < 0 else ""
    for a, b in zip(A["stamps"], B["stamps"]):
        k, ga, gb = a["k"], a["gapD"], b["gapD"]
        rows.append(f'<tr><td>S{k}</td><td>{float_price_text(a["price"])}</td><td>{step(a)}</td><td class="{gc(ga)}">{pp(ga)}</td>'
                    f'<td>{float_price_text(b["price"])}</td><td>{step(b)}</td><td class="{gc(gb)}">{pp(gb)}</td>'
                    f'<td class="{gc(ga - gb)}">{pp(ga - gb)}</td></tr>')
        mid = lambda st: f" {step(st)} · " if st["stepReturn"] is not None else " · "
        items.append(f'<li><b>S{k}</b><span class="ab"><span>A <em>{float_price_text(a["price"])}</em>{mid(a)}'
                     f'<em class="{gc(ga)}">{pp(ga)}</em></span><span>B <em>{float_price_text(b["price"])}</em>{mid(b)}'
                     f'<em class="{gc(gb)}">{pp(gb)}</em></span></span><span class="d {gc(ga - gb)}">{pp(ga - gb)}</span></li>')
    title = f"{label} {A['week']} vs {B['week']} · {head1}"
    desc = (f"Pre-launch backtest: {label} at 3× closed {pct(A['move'])} in {A['week']} and {pct(B['move'])} in {B['week']}. "
            f"The path gave DECAY {A['per200']['decay']:.2f} and {B['per200']['decay']:.2f} of each 200.")
    links_ = r["links"]
    return (head(r, title, desc, url) + menu() + '<main class="wrap">'
            '<section class="rc-head"><div>'
            f'<span class="label">Receipt · {esc(label)} · oracle index {esc((data["chain"].get("oracle_0807", {}).get(r["market"]) or {}).get("idx", ""))} · 3× · two weeks</span>'
            f'<h1 class="rc-claim">{esc(head1)}</h1>'
            f'<p class="rc-sub">{esc(label)} at 3× · {esc(A["week"])} vs {esc(B["week"])}</p>'
            '<p class="rc-pill backtest"><i></i>pre-launch backtest</p>'
            f'<p class="rc-lede">Two weeks of {esc(label)} that closed within <b>{r["diff"]["closeDiffPp"]:.2f}%p</b> of each other. '
            f'The paths in between were different, so the rule split them <b>{r["diff"]["payoutDiffPp"]:.1f}%p</b> apart. '
            'These weeks came before the vault opened, so the prices are Hyperliquid\'s daily 00:00 UTC closes, not official stamps.</p></div>'
            '<div class="rc-cta">'
            f'<a class="btn primary" href="{esc(r["_draw"]["app"])}">Open interactive plate →</a>'
            f'<div class="row"><a class="btn sm" href="./data.json">Raw JSON</a><a class="btn sm" href="./og.png">OG card</a></div>'
            f'<a class="btn sm" href="{GITHUB}" target="_blank" rel="noopener noreferrer">Verify contracts (GitHub)</a></div></section>'
            f'<section class="rc-frame rc-plate"><i class="rv"></i><i class="rv"></i><i class="rv"></i><i class="rv"></i>{plate}</section>'
            '<p class="rc-cap">Both weeks start on the same pin. A is solid, B dashed. Orange days moved the gap toward DECAY, blue toward TREND; '
            'below the rod the gap pays DECAY, past −5%p it takes all 200.</p>'
            f'<div class="rc-cards">{card(A, "A")}{card(B, "B")}</div>' + loading_strip(r) +
            '<section class="rc-sec"><h2>Worked out</h2><p>Both weeks, step by step, at 3×. The last column is the gap of A minus the gap of B.</p>'
            '<table class="rc-t"><thead><tr><th class="nc">k</th><th class="nc">A S_k</th><th class="nc">A r_k</th><th class="nc">A gap</th>'
            '<th class="nc">B S_k</th><th class="nc">B r_k</th><th class="nc">B gap</th><th class="nc">A − B</th></tr></thead>'
            f'<tbody>{"".join(rows)}</tbody></table><p class="rc-m-h">Each week: price · r_k · gap. Right: A − B</p>'
            f'<ol class="rc-m">{"".join(items)}</ol></section>'
            '</main>' + footer(data) + "</body></html>")


# ---------------------------------------------------------------- llms.txt

def llms(data, receipts, url, explorer, deployment, pool_id):
    deployed = bool(data["epochs"].get("deployed")) and isinstance(data["epochs"].get("contracts"), dict)
    c, p = data["epochs"].get("contracts") or {}, data["epochs"].get("params") or {}
    base = url or ""
    token = (p.get("decayToken") or "").lower()
    linked = bool(ADDRESS_RE.match(token)) and int(token, 16) != 0
    policy = {key: p.get(key, deployment.get(key)) for key in ("slotThreshold", "marketBond")}
    lines = [
        "# decay",
        "",
        "> Weekly, fully funded contracts on Elysium (chain 99901) that pay on the path a price took, not only where it ended. "
        "Each epoch takes eight 00:00 UTC prices from HyperEVM's 0x0807 oracle precompile (chain 999), relays them to Elysium, "
        "and splits one matched pool between two sides: DECAY, paid when the week chops, and TREND, paid when it runs.",
        "",
        "## How a week works",
        "",
        "- An epoch starts on a Monday at 00:00 UTC (t0). Deposits in USDC load until t0; each side plays only its matched size "
        "M = min(V_DECAY, V_TREND), and the excess is claimable from t0 with claimExcess.",
        "- Shortly after 00:00 UTC, RelayOracle on HyperEVM reads 0x0807 and sends the prices to DecayVault on Elysium as a retryable "
        "ticket (recordStepBatch). Eight stamps, S0 to S7, one per midnight. Anyone can run the relay.",
        "- After S7 anyone can call settle(epochId). A stamp missing past its window lets anyone void the epoch; "
        "every depositor then claims back 100% with claimRefund().",
        "",
        "## Settlement formula (DecayMath.weight, leverage L)",
        "",
        "- R_lin = L × (S7 / S0 − 1)",
        "- R_comp = Π_k max(1 + L × (S_k / S_{k−1} − 1), 0.05) − 1, for k = 1..7",
        "- D = R_lin − R_comp",
        "- w_decay = clamp(0.5 + D / 0.10, 0, 1)  (SAT-500: saturates at D = ±5%p, ±500 bps)",
        "- DECAY receives 2M × w_decay, TREND receives 2M × (1 − w_decay). Integer WAD (1e18) arithmetic, truncating division.",
        "",
        "## What decay is not",
        "",
        "- No borrowing and no liquidations: every position is a fully funded USDC deposit.",
        "- No owner, no admin role, no pause switch, no upgrade path in RelayOracle, DecayVault or DecayLens. "
        + ("The only privileged call, setDecayToken, could link $DECAY once and has done so; the address is now permanent."
           if linked else "The only privileged call, setDecayToken, links $DECAY once; after that the address is permanent."),
        "- No protocol fee and no buyback: the two sides split the whole matched pool.",
        "- No off-chain price feed: prices are read on chain from HyperEVM's 0x0807 precompile; the relayer only carries them.",
        "",
        "## Contracts",
        "",
    ]
    if deployed:
        lines += [
            f"- DecayVault (Elysium 99901): {c['vault']}",
            f"- DecayLens (Elysium 99901): {c['lens']}",
            f"- RelayOracle (HyperEVM 999): {c['relay']}",
        ]
    else:
        lines.append("- DecayVault, DecayLens and RelayOracle: not deployed in this snapshot.")
    lines += [
        f"- Oracle precompile (HyperEVM 999): {ORACLE}",
        f"- Retryable inbox for RelayOracle (HyperEVM 999): {deployment['inbox'].lower()}",
        f"- USDC (Elysium 99901): {deployment['usdc'].lower()}",
    ]
    if deployed:
        lines.append(f"- Explorers: {explorer}/address/{c['vault']} and {HYPEREVM_EXPLORER}/address/{c['relay']}")
    lines += ["", "## Official $DECAY", ""]
    if linked:
        lines += [
            f"- Token (Elysium 99901): {token}",
            f"- Official Uniswap v4 pool (Elysium 99901): {pool_id}",
            "- Verify: DecayVault.decayToken() returns the token address on chain.",
            "- Other pools and tokens on Elysium use the same ticker. Ignore any pool or token that does not match the two values above.",
        ]
    else:
        lines.append("- $DECAY is not linked to DecayVault in this snapshot. DecayVault.decayToken() names it once it is.")
    lines += [
        f"- $DECAY's role: register {int(policy['slotThreshold']) // WAD:,} to fill first on a crowded side (SLOT-30), "
        f"or bond {int(policy['marketBond']) // WAD:,} to open a new market (createMarket).",
        "",
        "## Data",
        "",
        f"- {base}/snapshot.json: every market's weekly 00:00 UTC paths, the deployed contracts and every epoch with its stamps.",
        f"- {base}/r/index.json: every per-week receipt.",
        f"- {base}/r/<id>/data.json: one receipt: stamps with their HyperEVM transaction and Elysium ticket, the summary, the pool, "
        "the market's next week taking deposits (nextLoading), and, once known, the settle or void transaction and the claims (settlement).",
        f"- {base}/r/<id>/: the same receipt as a page; {base}/r/<id>/og.png is its link card.",
        "",
        "## Receipts",
        "",
    ]
    for r in receipts:
        tag = "pre-launch backtest" if r["backtest"] else (
            f"{r['stampsReceived']} of 8 official stamps, {r['phase'].lower()}" if r["phase"] != "VOIDED" else "voided, 100% refundable")
        lines.append(f"- {base}/r/{r['id']}/ ({r['title']}; {tag})")
    lines += [
        "",
        "## Site routes",
        "",
        f"- {base}/#epochs, {base}/#epoch-<slug>, {base}/#epoch-<slug>/<YYYY-Www>",
        f"- {base}/#record, {base}/#record/<slug>/<YYYY-Www>, {base}/#record/<slug>/<YYYY-Www>+<YYYY-Www>",
        f"- {base}/#token, {base}/#docs",
        "- Slugs: xyz-nvda, hype, btc (flagship epochs at 3×); also eth, sol, xyz-tsla, xyz-ant, xyz-mstr, xyz-sp500, xyz-gold in the record.",
        "",
        "## Agent tools",
        "",
        f"- Source, contracts and an MCP server (stdio): {GITHUB}",
        "- Eight MCP tools: oracle_prices, markets, epoch, position, slot, history, relay_plan, build_tx. "
        "They read HyperEVM, Elysium, a saved snapshot or Hyperliquid's public info API, or build an unsigned transaction. None takes a key or signs.",
        "",
    ]
    return "\n".join(lines)


# ---------------------------------------------------------------- entry point

def build_receipts(data, out, url, relay_path, deployment, adapter_source, audit_path=None):
    pool = re.search(r"const DECAY_POOL = '(0x[0-9a-f]{64})';", adapter_source)
    explorer = re.search(r"blockExplorerUrls: \['(https://[^']+)'\]", adapter_source)
    if not pool or not explorer:
        raise ValueError("adapter.js must name DECAY_POOL and the Elysium explorer")
    pool_id, explorer = pool.group(1), explorer.group(1)
    relay = json.loads(Path(relay_path).read_text()) if relay_path else None
    audit = load_audit(audit_path, data) if audit_path else None
    receipts = []
    comparison = comparison_receipt(data, url)
    if comparison:
        receipts.append(comparison)
    markets = {row["marketId"]: row for row in data["epochs"].get("markets", [])} if data["epochs"].get("deployed") else {}
    for epoch in data["epochs"].get("items", []) if markets else []:
        market = markets.get(epoch["marketId"])
        if not market or market["name"] not in FLAGSHIP or market["leverage"] != 3 or epoch["phase"] not in KEPT:
            continue
        receipts.append(epoch_receipt(data, epoch, market, relay, url, explorer, audit))
    ids = [r["id"] for r in receipts]
    if len(ids) != len(set(ids)) or not all(ID_RE.match(i) for i in ids):
        raise ValueError(f"Receipt ids must be unique and lowercase: {ids}")
    folder = out / "r"
    if folder.exists():
        shutil.rmtree(folder)
    folder.mkdir(parents=True)
    cards, index = [], []
    for r in receipts:
        d = folder / r["id"]
        d.mkdir()
        if r["kind"] == "epoch":
            title = f"{r['label']} at {r['leverage']}× · {r['week']}"
            page = epoch_page(r, data, url, explorer)
            svg = card_epoch(r)
        else:
            title = f"{r['label']} {r['weekA']['week']} vs {r['weekB']['week']}"
            page = comparison_page(r, data, url)
            svg = card_comparison(r)
        (d / "data.json").write_text(json.dumps(strip(r), indent=2, ensure_ascii=False) + "\n")
        (d / "index.html").write_text(page)
        cards.append((svg, d / "og.png"))
        links_ = r["links"]
        index.append({"id": r["id"], "kind": r["kind"], "title": title, "url": links_["receipt"],
                      "jsonUrl": links_["receipt"] + "data.json", "ogImageUrl": links_["ogImage"],
                      "phase": r.get("phase", "BACKTEST"), "stampsReceived": r.get("stampsReceived", 8), "stampsTotal": 8,
                      "backtest": r["backtest"]})
        r["title"] = title
    rasterise(cards)
    (folder / "index.json").write_text(json.dumps({"snapshot": data["fetched"], "receipts": index}, indent=2, ensure_ascii=False) + "\n")
    (out / "llms.txt").write_text(llms(data, receipts, url, explorer, deployment, pool_id))
    return ids
