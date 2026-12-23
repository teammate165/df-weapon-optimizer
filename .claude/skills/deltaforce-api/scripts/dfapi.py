"""Call api.deltaforceapi.com, or refresh the saved OpenAPI specs.

  python dfapi.py <Method> ['<json body>'] [--all] [--pick a.b,c.d] [--out FILE] [--full]
  python dfapi.py --refresh-spec

Prints compact one-line JSON without createdAt/updatedAt; --full prints the raw indented response.
Unpicked output over 5 KB prints only a warning and each top-level field's size.
--pick keeps only the dotted paths (lists are mapped over: item.weaponPart.tunes.name).
--out saves the raw response to FILE, so later picks need no new call.
The key comes from DF_API_KEY, else (Windows) the user-scope DF_API_KEY a stale terminal has not inherited.
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://api.deltaforceapi.com/deltaforceapi.gateway.ApiService/"
DOCS = "https://deltaforceapi.com/"
REFERENCE = Path(__file__).resolve().parent.parent / "reference"
# The site's Cloudflare rules refuse non-browser User-Agents with 403.
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"


def fetch(url, body=None, headers=None, timeout=60):
    req = urllib.request.Request(url, data=body, headers={"User-Agent": UA, **(headers or {})},
                                 method="POST" if body is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        sys.exit(f"HTTP {e.code}: {e.read().decode('utf-8', 'replace')}")


def user_env(name):
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
            return winreg.QueryValueEx(k, name)[0]
    except (ImportError, OSError):
        return None


def get(o, keys):
    if not keys:
        return o
    if isinstance(o, list):
        return [get(x, keys) for x in o]
    return get(o[keys[0]], keys[1:]) if isinstance(o, dict) and keys[0] in o else None


def slim(o):
    if isinstance(o, dict):
        return {k: slim(v) for k, v in o.items() if k not in ("createdAt", "updatedAt")}
    return [slim(x) for x in o] if isinstance(o, list) else o


def flag(args, name):
    """Remove `name VALUE` from args and return VALUE (or None)."""
    if name not in args:
        return None
    i = args.index(name)
    value = args[i + 1]
    del args[i:i + 2]
    return value


def call(method, body):
    key = os.environ.get("DF_API_KEY") or user_env("DF_API_KEY")
    if not key:
        sys.exit("DF_API_KEY is not set: ask the user to set it (user environment variable), then open a new terminal.")
    for attempt in range(3):  # a run of hundreds of calls sees the odd timeout
        try:
            return json.loads(fetch(API + method, json.dumps(body).encode(), {
                "Content-Type": "application/json", "Connect-Protocol-Version": "1",
                "Deltaforceapi-Gateway-Key": key}, timeout=20))
        except OSError:  # timeouts, dropped connections; HTTP errors exit in fetch
            if attempt == 2:
                raise
            time.sleep(1 + attempt)


def call_all(method, body):
    """Follow nextPageToken and concatenate the response's list field."""
    body = {**body, "pageSize": body.get("pageSize", 100)}
    merged = None
    while True:
        page = call(method, body)
        token = page.pop("nextPageToken", "")
        if merged is None:
            merged = page
        else:
            for k, v in page.items():
                if isinstance(v, list):
                    merged.setdefault(k, []).extend(v)
        if not token:
            return merged
        body["pageToken"] = token


def refresh_spec():
    html = fetch(DOCS)
    bundle = re.search(r'src="(/assets/index-[^"]+\.js)"', html).group(1)
    js = fetch(DOCS + bundle.lstrip("/"))
    end = re.compile(r"(?<!\\)`")  # each spec is a JS template literal
    REFERENCE.mkdir(exist_ok=True)
    for m in re.finditer(r"openapi: 3\.1\.0", js):
        spec = js[m.start():end.search(js, m.end()).start()].replace("\\`", "`").replace("\\\\", "\\")
        name = "auth.yaml" if "AuthService/" in spec else "api.yaml"
        # The docs' example key trips GitHub push protection.
        spec = re.sub(r"sk_live_\w+", "sk_live_EXAMPLE", spec)
        (REFERENCE / name).write_text(spec, encoding="utf-8", newline="\n")
        print(f"wrote {REFERENCE / name} ({len(spec)} chars)")


def main(argv):
    if argv[:1] == ["--self-test"]:
        return self_test()
    if argv[:1] == ["--refresh-spec"]:
        return refresh_spec()
    if not argv or argv[0].startswith("-"):
        sys.exit(__doc__)
    paginate, full = "--all" in argv, "--full" in argv
    args = [a for a in argv if a not in ("--all", "--full")]
    picks, out = flag(args, "--pick"), flag(args, "--out")
    body = json.loads(args[1]) if len(args) > 1 else {}
    result = (call_all if paginate else call)(args[0], body)
    sys.stdout.reconfigure(encoding="utf-8")
    if out:
        Path(out).write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8", newline="\n")
    if full:
        return print(json.dumps(result, indent=2, ensure_ascii=False))
    if picks:
        paths = picks.split(",")
        result = {p: get(result, p.split(".")) for p in paths}
        result = result[paths[0]] if len(paths) == 1 else result
    text = json.dumps(slim(result), separators=(",", ":"), ensure_ascii=False)
    if not picks and len(text) > LARGE:
        return print(outline(slim(result), len(text)))
    print(text)


LARGE = 5000  # bytes; ~1.4k tokens


def outline(o, size):
    """Top-level fields and their sizes, printed instead of a large unpicked response."""
    sizes = {k: len(json.dumps(v, separators=(",", ":"), ensure_ascii=False)) for k, v in o.items()} if isinstance(o, dict) else {}
    return (f"warning: {size} bytes unpicked; body withheld. Re-run with --pick <paths> "
            f"(or --out FILE and pick from the file; --full prints everything). Fields: {json.dumps(sizes)}")


def self_test():
    doc = {"item": {"name": "X", "tunes": [{"name": "A", "createdAt": 1}, {"name": "B"}]}}
    assert get(doc, ["item", "tunes", "name"]) == ["A", "B"]
    assert get(doc, ["item", "missing"]) is None
    assert slim(doc)["item"]["tunes"][0] == {"name": "A"}
    assert outline({"a": [1, 2], "b": "x"}, 9999).endswith('{"a": 5, "b": 3}')
    print("ok")


if __name__ == "__main__":
    main(sys.argv[1:])
