#!/usr/bin/env bash
# usage: dev/T-shots.sh <game> <wait-seconds> [suffix] [extra-query]
set -e
export AGENT_BROWSER_SESSION=T
g=$1; w=${2:-7}; suf=${3:-}; extra=${4:-}
for v in "820 1180 portrait" "1180 820 landscape" "390 844 iphone"; do
  set -- $v
  agent-browser set viewport $1 $2 >/dev/null
  agent-browser open "http://localhost:5180/dev/T-harness.html?game=$g&autoplay$extra" >/dev/null
  sleep $w
  echo "$3: $(agent-browser eval 'JSON.stringify({e:__T.errors,h:__T.hud,f:__T.finished})')"
  agent-browser screenshot dev/shots/T-$g-$3$suf.png >/dev/null
done
