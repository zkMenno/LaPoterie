#!/bin/bash
# Stop hook: Claude may only finish a session when .claude/check.sh passes.
# Why: prompts and skills can be skipped or lost after compaction; a hook runs every time.
# Cloud sessions only: hooks run outside the sandbox, and local runs are checked by hand and CI.
# Exit 0 = pass (Claude may stop). Exit 2 = fail (Claude reads stderr and keeps working).
# After 3 failed tries in a row it lets Claude stop, so an impossible check can't loop forever;
# CI and review still catch that case.
[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 2

# Nothing changed and nothing unpushed: nothing to check.
if [ -z "$(git status --porcelain 2>/dev/null)" ] && [ -n "$(git branch -r --contains HEAD 2>/dev/null)" ]; then
  exit 0
fi

tries="/tmp/claude-check-tries-$(printf '%s' "$CLAUDE_PROJECT_DIR" | md5sum | cut -c1-8)"
log="$(mktemp)"
if bash .claude/check.sh >"$log" 2>&1; then
  rm -f "$tries" "$log"
  exit 0
fi

n=$(( $(cat "$tries" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$tries"
if [ "$n" -ge 3 ]; then
  rm -f "$tries"
  exit 0
fi
echo "Checks failed (try $n of 3). Fix the cause; don't weaken the check. Last lines of .claude/check.sh:" >&2
tail -40 "$log" >&2
rm -f "$log"
echo "Checks failed" >&2
exit 2
