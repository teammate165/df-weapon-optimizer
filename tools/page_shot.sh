#!/bin/sh
# Look at a page in Orca's browser: bash tools/page_shot.sh URL WIDTH HEIGHT [js ...]
# Opens its own tab, runs each js step (waiting until the Workshop is idle), prints its result, then a screenshot path.
# The user shares this browser: on exit the page's saved settings are put back and the tab is closed.
[ $# -ge 3 ] || { sed -n '2,4p' "$0"; exit 2; }
url=$1 width=$2 height=$3; shift 3
page=$(orca browser tab create --url "$url" --json | python -c "import sys,json;print(json.load(sys.stdin)['result']['browserPageId'])") || exit 1
js() { orca browser eval --page "$page" --expression "$1" --json | python -X utf8 -c "import sys,json;d=json.load(sys.stdin);print(d.get('result',{}).get('result',d.get('error')))"; }
saved=
finish() {
  [ -z "$saved" ] || js "(old => { localStorage.clear(); for (const [k, v] of Object.entries(old)) localStorage.setItem(k, v); })(JSON.parse(decodeURIComponent(atob('$saved'))))" >/dev/null
  orca browser tab close --page "$page" --json >/dev/null
}
trap finish EXIT
idle() {
  for _ in $(seq 40); do
    [ "$(js "String(document.readyState==='complete'&&document.body.getAttribute('aria-busy')!=='true'&&document.getElementById('find-musts')?.getAttribute('aria-busy')!=='true')")" = true ] && return
    sleep .3
  done
  echo "still busy after 12 s" >&2
}
orca browser viewport --page "$page" --width "$width" --height "$height" --json >/dev/null
saved=$(js "btoa(encodeURIComponent(JSON.stringify({...localStorage})))")
idle
for step in "$@"; do js "$step"; sleep .4; idle; done
sleep .6
orca browser screenshot --page "$page"
