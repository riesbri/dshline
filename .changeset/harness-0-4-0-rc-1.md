---
'@dshline/dshline': minor
---

Adopt DeepSeek Harness `0.4.0-rc.1`. Node.js `^24.22.3 || >=26.13.1` is now
required. `/work` no longer shows workflows, because Harness removed them; it
still shows subagents and jobs. Changes to the models a subagent may use now
apply from the next delegation, in every session, instead of only in new ones.
