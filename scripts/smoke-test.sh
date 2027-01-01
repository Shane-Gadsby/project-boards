#!/bin/sh
# Starts a throwaway server and drives pb against it, including self-update from a fake release. Needs Node 18+ and curl.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
WORK=$(mktemp -d)
PORT=${PB_TEST_PORT:-4797}
REL=$((PORT + 1))
BASE="http://127.0.0.1:$PORT"
PIDS=""
trap 'kill $PIDS 2>/dev/null || true; rm -rf "$WORK"' EXIT
export XDG_CONFIG_HOME="$WORK/config"
# pb puts Claude Code hooks right by itself (~/.claude): never on the machine running the test.
export HOME="$WORK/home"
mkdir -p "$HOME"

check() { # <what> <command...>
	what=$1; shift
	if "$@" >"$WORK/out" 2>&1; then echo "ok   $what"; else echo "FAIL $what"; cat "$WORK/out"; exit 1; fi
}
has() { # <what> <text>
	if grep -q -- "$2" "$WORK/out"; then echo "ok   $1"; else echo "FAIL $1: no \"$2\" in:"; cat "$WORK/out"; exit 1; fi
}

for f in "$ROOT"/server.js "$ROOT"/lib/*.js "$ROOT"/public/*.js; do node --check "$f"; done
sh -n "$ROOT/packaging/rhel/install.sh"
for f in "$ROOT"/seeds/procedures/files/*.sh; do bash -n "$f"; done
for f in "$ROOT"/seeds/procedures/files/*.mjs; do cp "$f" "$WORK/check.mjs" && node --check "$WORK/check.mjs"; done
sh -n "$ROOT/packaging/rhel/install-server.sh"
cp "$ROOT/bin/pb" "$WORK/pb.check.js" && node --check "$WORK/pb.check.js" && rm "$WORK/pb.check.js"

PB_AUTH=off PB_HOST=127.0.0.1 PB_PORT=$PORT PB_DATA="$WORK/data" PB_PUBLIC_URL=$BASE node "$ROOT/server.js" >"$WORK/server.log" 2>&1 &
PIDS="$!"
i=0; until curl -fsS "$BASE/api/health" >/dev/null 2>&1; do i=$((i + 1)); [ $i -lt 50 ] || { cat "$WORK/server.log"; exit 1; }; sleep 0.1; done

check "install" sh -c "curl -fsSL $BASE/install | sh -s -- $WORK/bin"
PB="$WORK/bin/pb"
check "windows installer" sh -c "curl -fsSL $BASE/install.ps1 | grep -qF \"\$Base = '$BASE'\""
check "windows install command" sh -c "curl -fsSL $BASE/api/pb | grep -qF 'irm $BASE/install.ps1 | iex'"
# Stale hooks from an older install: a pb named by its path, and an old start script that ran the board ritual.
mkdir -p "$HOME/.claude/hooks"
printf '#!/bin/sh\n# .project-boards.json\npb inbox\n' > "$HOME/.claude/hooks/pb-start.sh"
printf '{"model":"x","hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"$HOME/.claude/hooks/pb-start.sh"}]}],"Stop":[{"hooks":[{"type":"command","command":"\\"/gone/pb\\" hook"}]}]}}' > "$HOME/.claude/settings.json"
check "hook repair" env PATH="$WORK/bin:$PATH" "$PB" hook repair
check "hooks run the bare pb hook" sh -c "grep -q '\"pb hook\"' \"$HOME/.claude/settings.json\" && ! grep -q '/gone/pb' \"$HOME/.claude/settings.json\" && ! grep -q 'pb-start.sh\"' \"$HOME/.claude/settings.json\""
check "old start script set aside, settings kept" sh -c "test -f \"$HOME/.claude/hooks/pb-start.sh.replaced-by-pb\" && grep -q '\"model\": \"x\"' \"$HOME/.claude/settings.json\""
mkdir -p "$WORK/repo/sub"; cd "$WORK/repo"
check "stamped with its server" grep -q "^const DEFAULT_SERVER = '$BASE';" "$PB"
check "ensure" "$PB" ensure
check "register" "$PB" register demo --name Demo --path "$WORK/repo"
check "add a task" "$PB" add --title "first task"
check "pb use" "$PB" use "$BASE" --project demo
cd sub
check "tasks from a subfolder" "$PB" tasks
has "the task is listed" "first task"
check "summary" "$PB" update 1 --summary "where it stands" --note "noisy step"
check "task shows summary" "$PB" task 1
has "summary is there" "where it stands"
# Uploads: kept by the browser, checked by ETag, and an open-ended range gets a piece, not the whole rest of the file.
head -c 3000000 /dev/zero > "$WORK/clip.mp4"
MEDIA=$BASE$(curl -fsS --data-binary @"$WORK/clip.mp4" "$BASE/api/projects/demo/media?name=clip.mp4" | sed -n 's/.*"url": *"\([^"]*\)".*/\1/p')
check "media headers" curl -fsS -o /dev/null -D - "$MEDIA"
has "media may be kept" "private, max-age=31536000, immutable"
TAG=$(sed -n 's/^ETag: *\(.*\)\r$/\1/p' "$WORK/out")
code() { curl -sS -o /dev/null -w '%{http_code} %{size_download}' "$@"; }
check "media unchanged is a 304" test "$(code -H "If-None-Match: W/$TAG" "$MEDIA")" = "304 0"
check "open-ended range is capped" test "$(code -H 'Range: bytes=0-' "$MEDIA")" = "206 2097152"
check "the rest of it" test "$(code -H 'Range: bytes=2097152-' "$MEDIA")" = "206 902848"
check "a closed range is as asked" test "$(code -H 'Range: bytes=0-2999999' "$MEDIA")" = "206 3000000"
check "the last bytes" test "$(code -H 'Range: bytes=-100' "$MEDIA")" = "206 100"
check "a range past the end" test "$(code -H 'Range: bytes=3000000-' "$MEDIA" | cut -c1-3)" = "416"
check "an old If-Range gets it all" test "$(code -H 'Range: bytes=5-' -H 'If-Range: "old"' "$MEDIA")" = "200 3000000"
ENTRY=$("$PB" task 1 --json | sed -n 's/.*"id": "\([0-9a-f]\{6\}\)".*/\1/p' | head -1)
check "hide a log entry" "$PB" log hide 1 "$ENTRY"
check "hidden entry is left out" sh -c "! \"$PB\" task 1 | grep -q noisy"
check "edit it" "$PB" log edit 1 "$ENTRY" "tidied step"
check "remove it" "$PB" log rm 1 "$ENTRY"
check "withdraw hand-offs" sh -c "\"$PB\" ask --id old --title Old --question 'still?' >/dev/null && \"$PB\" handoffs withdraw --all-pending"
has "one withdrawn" "withdrew 1 hand-off"
# Waiting on a person, subtasks and links, search, stale, the short sheet.
check "subtask" "$PB" add --title "second task" --state in-progress --parent 1
check "wait on the user" "$PB" wait-on-user 2 "a check on a phone"
check "waiting is its own column" sh -c "\"$PB\" tasks --status waiting | grep -q 'a check on a phone'"
check "link" "$PB" link 1 2 --rel blocks
check "children and links" sh -c "\"$PB\" task 1 --json | grep -q '\"children\"' && \"$PB\" task 1 --json | grep -q '\"related\"'"
check "task as text" sh -c "\"$PB\" task 1 | grep -q '^1: first task \\[' && \"$PB\" task 1 | grep -q '^summary: where it stands'"
check "pb show finds a task" sh -c "\"$PB\" show 2 | grep -q '^2: second task'"
check "pb show finds a hand-off" sh -c "\"$PB\" show old | grep -q 'old (choice\\|old (text\\|old (info'"
check "hand-over on a live task is shown" sh -c "\"$PB\" handover --task 2 'carry on' >/dev/null && \"$PB\" start | grep -q 'Hand-over.*Task 2: carry on'"
check "hand-over on a done task is left out" sh -c "\"$PB\" handover 'Task 3 nearly done' >/dev/null && \"$PB\" add --title third >/dev/null && \"$PB\" done 3 'finished' >/dev/null && \"$PB\" start | grep -q 'Hand-over.*left out, since task 3' && \"$PB\" handover | grep -q 'Task 3 nearly done'"
check "onboard prints its core and an index" sh -c "\"$PB\" onboard | grep -q 'pb onboard --section 1,2,3,8' && \"$PB\" onboard --section 1 | grep -q '^## 1\\.' && \"$PB\" onboard --full | grep -q '^## 8\\.'"
check "a loop is refused" sh -c "! \"$PB\" update 1 --parent 2"
check "search" "$PB" search phone
has "search finds the waiting note" "second task"
check "stale" "$PB" stale --days 0
has "stale lists it" "waiting on: a check on a phone"
check "short sheet" "$PB" help --short
has "short sheet has the commands" "pb wait-on-user"
check "where" "$PB" where
has "marker chosen" ".project-boards.json"
cd ..

# Leases and automations: a busy lane names its session, a claim is taken once, slots stop at the limit, an answer to a
# linked hand-off lands in the task's log, and a webhook address must be http(s).
check "set the sub-agent limit" "$PB" set --max-subagents 1
check "busy names the session" "$PB" busy PC1 "GPU run" --ttl 30m --session smoke-a
check "busy shows the holder" sh -c "$PB settings | grep -q '\"session\": \"smoke-a\"'"
check "claim a task" "$PB" claim 1 --session smoke-a
check "a second session cannot claim it" sh -c "! $PB claim 1 --session smoke-b"
check "take the one slot" "$PB" slot take "sub" --session smoke-a
check "no slot left" sh -c "! $PB slot take other --session smoke-b"
check "release the slot" "$PB" slot release --session smoke-a
check "ask linked to a task" "$PB" ask --id lq --title "Linked" --question "ok?" --choice yes --task 1
check "the user answers" curl -fsS -X POST -H 'Content-Type: application/json' -H 'X-PB-Actor: user' -d '{"answer":"yes"}' "$BASE/api/projects/demo/handoffs/lq/answer"
check "the answer is in the task log" sh -c "$PB task 1 | grep -q 'was answered: yes'"
# Hand-offs have a short number (H12) that works wherever their id does.
HN=$(curl -fsS "$BASE/api/projects/demo/handoffs/lq" | sed -n 's/.*"num": \([0-9][0-9]*\).*/\1/p')
check "a hand-off has a short number" test -n "$HN"
check "pb lists it before the id" sh -c "$PB handoffs --all | grep -q 'H$HN lq '"
check "the api takes the short number" sh -c "curl -fsS $BASE/api/projects/demo/handoffs/h$HN | grep -q '\"id\": \"lq\"'"
check "pb show takes the short number" sh -c "$PB show H$HN | grep -q 'H$HN lq '"
check "search finds it by the short number" sh -c "$PB search H$HN | grep -q 'H$HN lq'"
check "ack by the short number" "$PB" ack "H$HN" --note seen
check "which acknowledged that hand-off" sh -c "curl -fsS $BASE/api/projects/demo/handoffs/lq | grep -q '\"ackNote\": \"seen\"'"
check "an unknown short number is a 404" sh -c "! curl -fsS $BASE/api/projects/demo/handoffs/H99999"
check "a webhook url is kept" "$PB" set --webhook http://127.0.0.1:9/hook
check "only http(s) webhooks" sh -c "! $PB set --webhook file:///etc/passwd"
check "webhooks can be cleared" "$PB" set --no-webhook

# Global locks (every project shares them) and global research (full findings with an age and a standing warning).
check "take a lock" "$PB" lock gpu --ttl 30m "bench" --session smoke-a
check "locks lists the holder" sh -c "$PB locks | grep -q 'smoke-a.*bench'"
check "another session cannot take it" sh -c "! $PB lock gpu --session smoke-b"
check "waiting gives up at the timeout" sh -c "! $PB lock gpu --wait --timeout 2s --session smoke-b"
check "another session cannot unlock it" sh -c "! $PB unlock gpu --session smoke-b"
check "pb start shows the lock" sh -c "$PB start | grep -q 'Locks held.*gpu'"
check "queue for it" sh -c "(sleep 1; $PB unlock gpu --session smoke-a) & PB_LOCK_POLL_SEC=1 $PB lock gpu --wait --timeout 1m 'next' --session smoke-b"
check "the waiter holds it now" sh -c "$PB locks | grep -q 'smoke-b.*next'"
check "force lets go" "$PB" unlock gpu --force
check "no locks left" sh -c "$PB locks | grep -q 'no locks held'"
# A hard end is not renewed by the holder's calls, or by asking again; without one the same calls do renew.
check "a lock with a hard end" "$PB" lock hard --ttl 5s --max 5s --session smoke-a
check "a lock without one" "$PB" lock soft --ttl 5s --session smoke-a
for _ in 1 2 3; do sleep 2; PB_SESSION=smoke-a "$PB" locks >/dev/null; [ "$_" = 1 ] && "$PB" lock hard --ttl 5s --max 1h --session smoke-a >/dev/null; done
check "the hard end came" sh -c "! $PB locks | grep -q '^hard'"
check "the other was renewed" sh -c "$PB locks | grep -q '^soft'"
check "let go of it" "$PB" unlock soft --session smoke-a
check "taking it again notes the old one ran out" "$PB" lock hard --session smoke-b
check "and let go" "$PB" unlock hard --session smoke-b
check "the lock log" sh -c "$PB locks --log > $WORK/locklog; grep -q 'unlock *gpu .*held' $WORK/locklog && grep -q 'forced *gpu' $WORK/locklog && grep -q 'smoke-b.*waited' $WORK/locklog && grep -Eq 'expired *hard .*held 0.1' $WORK/locklog || { cat $WORK/locklog; false; }"
check "a steps hand-off needs a step" sh -c "! $PB ask --kind steps --title 'no steps' --question q"
check "with one it is taken" "$PB" ask --kind steps --title 'one step' --step 'do this|it works'
cat >"$WORK/r1.md" <<'MD'
---
title: Smoke research
question: does it keep the whole thing?
sources:
  - https://example.org/a
tags: gpu, smoke
---
The findings, in full: alpha beta gamma.
MD
check "research put" "$PB" research put "$WORK/r1.md" --session smoke-a
check "research lists it with age and tags" sh -c "$PB research | grep -q 'Smoke research.*gpu, smoke'"
check "research shows it in full with the warning" sh -c "$PB research 1 | grep -q 'alpha beta gamma' && $PB research 1 | grep -q 'WARNING: Findings can go stale'"
check "same title is a new version" sh -c "$PB research put $WORK/r1.md | grep -q 'version 2'"
check "research checked" "$PB" research checked 1 --note "reran it"
check "research --grep" sh -c "$PB research --grep gamma | grep -q 'Smoke research' && ! $PB research --grep nonesuch | grep -q 'Smoke research'"
check "search finds research" sh -c "$PB search gamma | grep -q 'research 1'"
check "a task cites research" "$PB" update 1 --research 1 --note "built from it"
check "new research reads as in progress" sh -c "$PB research | grep -q 'open.*Smoke research' && $PB research 1 | grep -q 'Outcomes: none yet'"
printf 'We chose delta.\n' >"$WORK/o1.md"
check "research outcomes" sh -c "$PB research outcomes 1 $WORK/o1.md | grep -q 'reads as finished'"
check "outcomes shown, entry finished" sh -c "$PB research 1 | grep -q 'We chose delta' && $PB research | grep -q 'finished.*Smoke research'"
check "a put without # Outcomes keeps them" sh -c "$PB research put $WORK/r1.md >/dev/null && $PB research 1 | grep -q 'We chose delta'"
printf -- '---\ntitle: Smoke research\n---\nalpha beta gamma\n\n# Outcomes\n\nWe chose epsilon.\n' >"$WORK/r2.md"
check "# Outcomes in a put file" sh -c "$PB research put $WORK/r2.md >/dev/null && $PB research 1 --json | grep -q '\"outcomes\": \"We chose epsilon' && ! $PB research 1 --json | grep -q '\"findings\": \"[^\"]*epsilon'"
check "search finds outcomes" sh -c "$PB search epsilon | grep -q 'research 1'"
check "outcomes --clear" sh -c "$PB research outcomes 1 --clear | grep -q 'in progress'"
check "the log says which research" sh -c "$PB task 1 | grep -q 'used research 1 (dated'"
check "pb start counts research" sh -c "$PB start | grep -q '1 research entries: pb research'"
check "limits are set by the user" curl -fsS -X PUT -H 'Content-Type: application/json' -H 'X-PB-Actor: user' -d '{"warnDays":0,"staleDays":0}' "$BASE/api/research/settings"
check "a past-limit entry warns hard" sh -c "$PB research 1 | grep -q 'STALE WARNING'"
check "claude cannot change the limits" sh -c "! curl -fsS -X PUT -H 'Content-Type: application/json' -d '{\"warnDays\":1}' $BASE/api/research/settings"
check "claude cannot delete" sh -c "! curl -fsS -X DELETE $BASE/api/research/1"
check "the user deletes" curl -fsS -X DELETE -H 'X-PB-Actor: user' "$BASE/api/research/1"
check "gone" sh -c "$PB research | grep -q '(0 research entries'"
check "limits back" curl -fsS -X PUT -H 'Content-Type: application/json' -H 'X-PB-Actor: user' -d '{"warnDays":30,"staleDays":90}' "$BASE/api/research/settings"
check "the onboarding names research and locks" sh -c "curl -fsS $BASE/onboard/demo | grep -q 'pb research' && curl -fsS $BASE/onboard/demo | grep -q 'pb lock gpu'"

# A newer pb, released with its server line empty like the real one.
NEW=9.9.9
mkdir -p "$WORK/rel"
sed "s/^const VERSION = '.*';/const VERSION = '$NEW';/" "$ROOT/bin/pb" >"$WORK/rel/pb"
(cd "$WORK/rel" && sha256sum pb >pb.sha256)
cat >"$WORK/rel/latest" <<JSON
{"tag_name":"v$NEW","html_url":"http://x/","body":"new things",
 "assets":[{"name":"pb","browser_download_url":"http://127.0.0.1:$REL/pb"},{"name":"pb.sha256","browser_download_url":"http://127.0.0.1:$REL/pb.sha256"}]}
JSON
node -e "require('http').createServer((q,r)=>{try{r.end(require('fs').readFileSync('$WORK/rel'+q.url))}catch{r.statusCode=404;r.end()}}).listen($REL,'127.0.0.1')" &
PIDS="$PIDS $!"
sleep 0.5
export PB_RELEASES_URL="http://127.0.0.1:$REL/latest"
check "self-update --check" "$PB" self-update --check
has "offers the release" "pb $NEW is available"
check "no terminal: stops" sh -c "\"$PB\" self-update </dev/null"
has "asks for approval" "Ask the user"
check "not installed yet" sh -c "\"$PB\" version --local | grep -qv $NEW"
echo tampered >>"$WORK/rel/pb"
if "$PB" self-update --yes >"$WORK/out" 2>&1; then echo "FAIL a bad checksum was accepted"; exit 1; fi
has "bad checksum refused" "does not match"
sed -i '$d' "$WORK/rel/pb"
check "self-update --yes" "$PB" self-update --yes
check "now the new version" sh -c "\"$PB\" version --local | grep -q $NEW"
check "kept its home server" grep -q "^const DEFAULT_SERVER = '$BASE';" "$PB"
check "pb still runs" "$PB" tasks
# Archive and delete.
unset PB_RELEASES_URL
J='Content-Type: application/json'
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
same() { # <what> <want> <got>
	if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: wanted $2, got $3"; exit 1; fi
}
cd "$WORK/repo"
check "add a project to remove" "$PB" register gone --name Gone
same "share a doc" 201 "$(code -X POST "$BASE/api/projects/gone/docs" -H "$J" -d '{"id":"d","title":"D","format":"text","content":"x"}')"
check "archive" "$PB" archive --project gone
check "hidden from the list" sh -c "! \"$PB\" projects | grep -q '^gone'"
check "listed with --all" sh -c "\"$PB\" projects --all | grep -q 'archived.*gone'"
if "$PB" add --title nope --project gone >"$WORK/out" 2>&1; then echo "FAIL wrote to an archived project"; exit 1; fi
has "writes refused" "is archived"
same "still readable" 200 "$(code "$BASE/api/projects/gone/tasks")"
check "restore" "$PB" unarchive --project gone
check "writes work again" "$PB" add --title back --project gone
same "delete refused without the user" 403 "$(code -X DELETE "$BASE/api/projects/gone" -H "$J" -d '{"confirm":"gone"}')"
same "delete refused without the slug" 400 "$(code -X DELETE "$BASE/api/projects/gone" -H "$J" -H 'X-PB-Actor: user' -d '{"confirm":"nope"}')"
same "own project cannot go" 400 "$(code -X DELETE "$BASE/api/projects/project-boards" -H "$J" -H 'X-PB-Actor: user' -d '{"confirm":"project-boards"}')"
same "delete" 200 "$(code -X DELETE "$BASE/api/projects/gone" -H "$J" -H 'X-PB-Actor: user' -d '{"confirm":"gone"}')"
same "gone" 404 "$(code "$BASE/api/projects/gone")"
# The page asks GET /api/projects every 45 s for the counts: an unchanged answer is a 304, a change moves the numbers.
TAG=$(curl -s -D - -o /dev/null "$BASE/api/projects" | tr -d '\r' | sed -n 's/^[Ee][Tt]ag: //p')
check "the project list has an ETag" test -n "$TAG"
same "unchanged list is a 304" 304 "$(code -H "If-None-Match: $TAG" "$BASE/api/projects")"
WAITING=$(curl -fsS "$BASE/api/projects" | node -e "console.log(JSON.parse(require('fs').readFileSync(0)).find((p) => p.slug === 'demo').counts.waiting)")
check "a new hand-off" "$PB" ask --id counts-1 --title "Counts" --question "ok?" --kind text
same "a new hand-off is not a 304" 200 "$(code -H "If-None-Match: $TAG" "$BASE/api/projects")"
same "and moves the waiting count" "$((WAITING + 1))" "$(curl -fsS "$BASE/api/projects" | node -e "console.log(JSON.parse(require('fs').readFileSync(0)).find((p) => p.slug === 'demo').counts.waiting)")"
check "its folder is gone" sh -c "[ ! -e \"$WORK/data/projects/gone\" ]"
same "updates need a signed-in browser" 401 "$(code "$BASE/api/update" -H 'X-PB-Actor: user')"
same "and so does installing one" 401 "$(code -X POST "$BASE/api/update" -H "$J" -H 'X-PB-Actor: user' -d '{"version":"9.9.9"}')"

# pb hook: a working session is told about a message, once; installing it writes the project's local settings.
cd "$WORK/repo"
curl -fsS -X POST "$BASE/api/projects/demo/message" -H "$J" -H 'X-PB-Actor: user' -d '{"text":"hook test"}' >/dev/null
check "hook after a tool call" sh -c "echo '{\"session_id\":\"t1\",\"hook_event_name\":\"PostToolUse\"}' | \"$PB\" hook"
has "it passes the message on" "hook test"
check "hook again" sh -c "echo '{\"session_id\":\"t1\",\"hook_event_name\":\"Stop\"}' | \"$PB\" hook > \"$WORK/hook2\""
check "told only once" sh -c "[ ! -s \"$WORK/hook2\" ]"
# A sub-agent hears nothing: not after a tool call, not when it compacts; the lead still gets the message afterwards.
curl -fsS -X POST "$BASE/api/projects/demo/message" -H "$J" -H 'X-PB-Actor: user' -d '{"text":"for the lead"}' >/dev/null
check "hook in a sub-agent" sh -c "echo '{\"session_id\":\"t2\",\"agent_id\":\"a1\",\"hook_event_name\":\"PostToolUse\"}' | \"$PB\" hook > \"$WORK/hook3\"; [ ! -s \"$WORK/hook3\" ]"
check "a sub-agent that compacted" sh -c "echo '{\"session_id\":\"t2\",\"transcript_path\":\"/x/t2/subagents/agent-1.jsonl\",\"source\":\"compact\",\"hook_event_name\":\"SessionStart\"}' | \"$PB\" hook > \"$WORK/hook3\"; [ ! -s \"$WORK/hook3\" ]"
check "hook in its lead" sh -c "echo '{\"session_id\":\"t2\",\"hook_event_name\":\"Stop\"}' | \"$PB\" hook"
has "the lead is told" "for the lead"
# The worker budget, and the brief: long conventions are cut at the start, and one line each after a compaction.
check "worker budget" "$PB" set --max-subagents 3 --worker-calls 60 --worker-context 150k
check "pb settings has the budget" sh -c "\"$PB\" settings 2>\"$WORK/budget\" | node -e \"const b=JSON.parse(require('fs').readFileSync(0)).workerBudget; process.exit(b.calls === 60 && b.context === 150000 ? 0 : 1)\"; grep -q '60 calls and 150,000 tokens' \"$WORK/budget\""
check "long conventions" "$PB" set --conventions "$(node -e "console.log('FIRST rule of all.\n' + 'Always do this one thing properly. '.repeat(60) + '\nLAST rule of all.')")"
check "start" "$PB" start
has "the brief has the budget" "sub-agents up to 3, 60 calls and 150,000 tokens of context for each"
has "the brief cuts long conventions" "pb onboard --section conventions"
cp "$WORK/out" "$WORK/brief"
check "the cut part is not in it" sh -c "grep -q 'FIRST rule' \"$WORK/brief\" && ! grep -q 'LAST rule' \"$WORK/brief\""
check "conventions in full" "$PB" onboard --section conventions
has "with the end" "LAST rule of all"
printf '{"type":"system","subtype":"compact_boundary"}\n{"type":"system","subtype":"compact_boundary"}\n{"type":"system","subtype":"compact_boundary"}\n' > "$WORK/t3.jsonl"
check "brief after a compaction" sh -c "echo '{\"session_id\":\"t3\",\"source\":\"compact\",\"transcript_path\":\"$WORK/t3.jsonl\",\"hook_event_name\":\"SessionStart\"}' | \"$PB\" hook"
has "it is the short one" "after a compaction"
has "with every convention" "LAST rule of all"
has "and says the session is long" "compacted 3 times"
cp "$WORK/out" "$WORK/brief2"
check "without the long parts" sh -c "grep -q 'Procedures (' \"$WORK/brief\" && ! grep -q 'Procedures (' \"$WORK/brief2\""
"$PB" set --conventions "" --max-subagents 0 >/dev/null
# A project whose folder is gone, and putting it right.
mkdir -p "$WORK/lost" "$WORK/lost-master"
"$PB" register lost --name Lost --path "$WORK/lost" >/dev/null 2>&1; rmdir "$WORK/lost"
check "pb projects" "$PB" projects
has "marks a missing folder" "folder missing here: pb project move lost"
check "pb where in its new home" sh -c "cd \"$WORK/lost-master\" && \"$PB\" where"
has "says so" "new home of lost"
check "project move" "$PB" project move lost "$WORK/lost-master"
check "found from there" sh -c "cd \"$WORK/lost-master\" && \"$PB\" where | grep -q 'project  lost' && ! \"$PB\" projects | grep -q 'folder missing'"
check "only to a folder that is there" sh -c "! \"$PB\" project move lost \"$WORK/nowhere\""
# pb usage: transcripts of a lead session and one worker, each call once, priced by model, tied to the task pb log names.
U="$WORK/claude/projects/-repo"; mkdir -p "$U/s1/subagents"
node -e "
const fs = require('fs');
const at = (min) => new Date(Date.now() - 3600000 + min * 60000).toISOString();
const say = (id, min, model, u, content = []) => JSON.stringify({ type: 'assistant', cwd: process.argv[2], timestamp: at(min), message: { id, model, usage: u, content } });
const opus = { input_tokens: 0, cache_creation_input_tokens: 100000, cache_read_input_tokens: 0, output_tokens: 10000, cache_creation: { ephemeral_1h_input_tokens: 100000 } };
fs.writeFileSync(process.argv[1] + '/s1.jsonl', [say('m1', 0, 'claude-opus-5-6', { ...opus, output_tokens: 1 }), say('m1', 0, 'claude-opus-5-6', opus, [{ type: 'tool_use', name: 'Bash', input: { command: 'cd /x && pb log 1 \"done\"' } }]), JSON.stringify({ type: 'system', subtype: 'compact_boundary' })].join('\n') + '\n');
const w = (n) => ({ input_tokens: 0, cache_creation_input_tokens: n, cache_read_input_tokens: 0, output_tokens: 0 });
fs.writeFileSync(process.argv[1] + '/s1/subagents/agent-a.jsonl', [say('w1', 1, 'claude-sonnet-5-6', w(200000)), say('w2', 11, 'claude-sonnet-5-6', w(200000))].join('\n') + '\n');
" "$U" "$WORK/repo"
check "pb usage" env CLAUDE_CONFIG_DIR="$WORK/claude" "$PB" usage --json
cp "$WORK/out" "$WORK/usage"
# 100,000 written for an hour at \$8 and 10,000 out at \$20 = \$1.00; twice 200,000 written at \$2.50 = \$1.00, the second time only because 10 minutes had passed.
check "it adds up" node -e "
const r = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8').replace(/^[^{]*/, '')), p = r.projects[0], near = (a, b) => Math.abs(a - b) < 1e-6;
const ok = p.project === 'demo' && near(p.main, 1) && near(p.sub, 1) && p.workerCalls === 2 && p.workerContext === 200000 && p.again === 200000 && p.compactions === 1 && r.tasks[0].task === '1' && near(r.tasks[0].cost, 2);
if (!ok) { console.log(JSON.stringify(r)); process.exit(1); }" "$WORK/usage"
check "the board has it" sh -c "curl -fsS $BASE/api/usage | grep -q '\"demo/1\": *\"first task\"'"
check "a worker over the budget is in the brief" sh -c "\"$PB\" start | grep -q 'Over the worker budget in the last day: 1 sub-agent '"
same "a report needs a machine" 400 "$(code -X POST "$BASE/api/usage" -H "$J" -d '{"projects":[]}')"
# A hands-on set reaches the inbox only once every step has an answer.
check "ask a set" "$PB" ask --id set --title "Set" --question "Try" --step "one|ok" --step "two|ok"
curl -fsS -X POST "$BASE/api/projects/demo/handoffs/set/answer" -H "$J" -H 'X-PB-Actor: user' -d '{"step":0,"state":"good"}' >/dev/null
check "half a set" sh -c "\"$PB\" inbox > \"$WORK/inbox1\"; ! grep -q ' set (steps)' \"$WORK/inbox1\""
curl -fsS -X POST "$BASE/api/projects/demo/handoffs/set/answer" -H "$J" -H 'X-PB-Actor: user' -d '{"step":1,"state":"good"}' >/dev/null
check "the whole set" "$PB" inbox
has "is in the inbox" " set (steps)"
# A message that needs a reply: its card is made at once, ack waits for the reply, and pb reply puts it on the card.
check "a message that needs a reply" sh -c "curl -fsS -X POST $BASE/api/projects/demo/message -H 'Content-Type: application/json' -H 'X-PB-Actor: user' -d '{\"text\":\"when is it ready?\",\"reply\":true,\"priority\":\"high\"}' > \"$WORK/msg.json\""
MID=$(sed -n 's/.*"id": "\(message[^"]*\)".*/\1/p' "$WORK/msg.json" | head -1)
RN=$(sed -n 's/.*"replyNum": \([0-9][0-9]*\).*/\1/p' "$WORK/msg.json")
check "its reply card is made at once" sh -c "curl -fsS $BASE/api/projects/demo/handoffs/H$RN | grep -q '\"kind\": \"reply\"'"
check "high priority comes first in the inbox, with the card to reply on" sh -c "\"$PB\" inbox | head -1 | grep -q 'HIGH PRIORITY, reply wanted on H$RN'"
check "ack waits for the reply" sh -c "! \"$PB\" ack $MID"
check "a holding note" "$PB" reply "$MID" --holding "building, ten minutes"
check "is on the card" sh -c "curl -fsS $BASE/api/projects/demo/handoffs/H$RN | grep -q 'building, ten minutes'"
check "the reply is still owed" sh -c "! \"$PB\" ack $MID"
check "the reply" "$PB" reply "$MID" "ready at five"
has "acknowledges the message" "the message is acknowledged"
check "the message has left the inbox" sh -c "! \"$PB\" inbox | grep -q ' $MID '"
check "the card now waits on the user" sh -c "curl -fsS $BASE/api/projects/demo/handoffs/H$RN | grep -q '\"state\": \"pending\"'"
check "the user answers the reply" curl -fsS -X POST -H 'Content-Type: application/json' -H 'X-PB-Actor: user' -d '{"answer":"Got it","note":"thanks"}' "$BASE/api/projects/demo/handoffs/H$RN/answer"
check "which comes to the inbox" sh -c "\"$PB\" inbox | grep -q 'H$RN reply-to-'"
check "and is acknowledged" "$PB" ack "H$RN"
check "a plain message" sh -c "curl -fsS -X POST $BASE/api/projects/demo/message -H 'Content-Type: application/json' -H 'X-PB-Actor: user' -d '{\"text\":\"fyi\"}' > \"$WORK/plain.json\""
PN=$(sed -n 's/.*"num": \([0-9][0-9]*\).*/\1/p' "$WORK/plain.json")
check "can be replied to as well" "$PB" reply "H$PN" "noted"
check "a session cannot post a reply card" sh -c "! \"$PB\" ask --kind reply --title x --question y"
check "hook install" "$PB" hook install
check "settings written" grep -q '"command": "pb hook"' "$WORK/repo/.claude/settings.local.json"

# Reports and ingest keys: a key can only add reports, to its own project, and nothing else.
cd "$WORK/repo"
check "make an ingest key" sh -c "\"$PB\" key new --name 'beta build' > \"$WORK/key.out\""
KEY=$(grep -o 'pbk_[A-Za-z0-9_-]*' "$WORK/key.out" | head -1)
check "the key is printed once" sh -c "[ -n \"$KEY\" ]"
check "listed without its secret" sh -c "\"$PB\" keys | grep -q 'beta build'; ! \"$PB\" keys | grep -q \"$KEY\""
same "the key checks out" 200 "$(code "$BASE/api/ingest" -H "Authorization: Bearer $KEY")"
same "a report arrives" 201 "$(code -X POST "$BASE/api/ingest" -H "$J" -H "Authorization: Bearer $KEY" -d '{"title":"Crash","kind":"crash","app":"Demo","data":{"a":1}}')"
same "a made-up key is refused" 401 "$(code -X POST "$BASE/api/ingest" -H "$J" -H 'Authorization: Bearer pbk_0000000000000000_aaaaaaaaaaaaaaaaaaaaaa' -d '{}')"
same "a key cannot read tasks" 403 "$(code "$BASE/api/projects/demo/tasks" -H "Authorization: Bearer $KEY")"
same "a key cannot read reports" 403 "$(code "$BASE/api/projects/demo/reports" -H "Authorization: Bearer $KEY")"
same "a key cannot make keys" 403 "$(code -X POST "$BASE/api/projects/demo/keys" -H "$J" -H "Authorization: Bearer $KEY" -d '{"name":"no"}')"
check "the report is listed" "$PB" reports
has "with its title" "Crash"
RID=$(sed -n '1s/ .*//p' "$WORK/out")
check "read it in full" sh -c "\"$PB\" report $RID"
has "with its payload" '"a": 1'
check "triage it" sh -c "\"$PB\" report done $RID"
check "and it is done" sh -c "! \"$PB\" reports --status new | grep -q $RID"
KID=$("$PB" keys | sed -n '1s/ .*//p')
check "rotate the key" sh -c "\"$PB\" key rotate $KID > \"$WORK/key2.out\""
same "the old key stops working" 401 "$(code -X POST "$BASE/api/ingest" -H "$J" -H "Authorization: Bearer $KEY" -d '{"title":"no"}')"
KEY2=$(grep -o 'pbk_[A-Za-z0-9_-]*' "$WORK/key2.out" | head -1)
same "the new one works" 201 "$(code -X POST "$BASE/api/ingest" -H "$J" -H "Authorization: Bearer $KEY2" -d '{"title":"after rotating"}')"
check "revoke it" "$PB" key revoke "$KID"
same "and it is refused" 401 "$(code -X POST "$BASE/api/ingest" -H "$J" -H "Authorization: Bearer $KEY2" -d '{"title":"no"}')"
check "what's new reads" sh -c "curl -fsS $BASE/whatsnew | grep -q 'ingest key'"

# Procedures: seeded from seeds/procedures, read, briefed, checked, noted, verified, extended per project.
check "procedures are seeded" sh -c "\"$PB\" procs | grep -q '^hidden-display'"
check "one procedure in full" "$PB" proc hidden-display
has "it has its checks" "## Checks"
check "its brief" "$PB" proc hidden-display --brief
has "the brief has the forbidden flags" "Forbidden flags"
check "suggest" "$PB" proc suggest "measure WebGPU frame time in chrome"
has "suggests the browser one" "browser-gpu"
check "harness files are written" "$PB" proc browser-gpu --files "$WORK/pfiles"
check "the Chrome launcher is there" test -f "$WORK/pfiles/chrome-harness.mjs"
printf -- '---\nid: smoke-proc\ntitle: A smoke procedure\ntags: smoke\ntriggers: smoke words\n---\n## Use when\nIn the smoke test.\n\n## Checks\n\n### passes\n```sh\necho fine\n```\n\n### fails\n```sh\necho nope; exit 1\n```\nFix: make it fine\n' > "$WORK/smoke-proc.md"
check "put a procedure" sh -c "\"$PB\" proc put \"$WORK/smoke-proc.md\" | grep -q 'a suggestion until the user'"
check "a session's new procedure is a suggestion" sh -c "\"$PB\" procs --match smoke | grep -q 'suggested: not yet approved'"
check "a session cannot approve it" sh -c "! curl -fsS -X POST -H 'Content-Type: application/json' -d '{\"decision\":\"approved\"}' $BASE/api/procedures/smoke-proc/review"
check "the user defers it" sh -c "curl -fsS -X POST -H 'X-PB-Actor: user' -H 'Content-Type: application/json' -d '{\"decision\":\"deferred\"}' $BASE/api/procedures/smoke-proc/review | grep -q deferred"
check "the user approves it" sh -c "curl -fsS -X POST -H 'X-PB-Actor: user' -H 'Content-Type: application/json' -d '{\"decision\":\"approved\"}' $BASE/api/procedures/smoke-proc/review | grep -q approved && ! \"$PB\" procs --match smoke | grep -q suggested"
check "seeded procedures need no approval" sh -c "! \"$PB\" procs | grep -q 'not yet approved'"
check "its checks run" sh -c "\"$PB\" proc check smoke-proc > \"$WORK/chk.out\"; test \$? -eq 1 && grep -q '^PASS passes: fine' \"$WORK/chk.out\" && grep -q 'fix: make it fine' \"$WORK/chk.out\""
check "a finding is noted" "$PB" proc note smoke-proc "a trap found while testing"
check "and shows as waiting" sh -c "\"$PB\" procs --match smoke | grep -q '1 finding'"
check "verify it broke" "$PB" proc verify smoke-proc --broke "step 2 failed"
check "broken shows in pb start" sh -c "\"$PB\" start | grep -q 'Broken when last used: smoke-proc'"
check "and in pb stale" sh -c "\"$PB\" stale | grep -q 'procedure smoke-proc'"
check "verify it worked" "$PB" proc verify smoke-proc --ok
printf -- '---\nid: smoke-child\ntitle: A project extension\nextends: smoke-proc\n---\n## Cleanup\nStop what it started.\n' > "$WORK/smoke-child.md"
check "a project procedure that extends" "$PB" proc put "$WORK/smoke-child.md" --here
check "it carries the parent's checks" sh -c "\"$PB\" proc smoke-child | grep -q 'passes'"
check "pin one" "$PB" set --procedures smoke-child
check "pinned ones come first in pb start" sh -c "\"$PB\" start | grep -A1 '^Procedures' | tail -1 | grep -q 'smoke-child'"
check "the user answers a finding" sh -c "N=\$(curl -fsS $BASE/api/procedures/smoke-proc | sed -n 's/.*\"id\": \"\([0-9a-f]\{6\}\)\".*/\1/p' | head -1); curl -fsS -X PATCH -H 'X-PB-Actor: user' -H 'Content-Type: application/json' -d '{\"status\":\"folded\",\"foldInto\":\"traps\"}' $BASE/api/procedures/smoke-proc/notes/\$N | grep -q folded"
check "a session cannot answer one" sh -c "! curl -fsS -X DELETE $BASE/api/procedures/smoke-proc"
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' | base64 -d > "$WORK/smoke.png"
check "a look without a procedure warns" sh -c "\"$PB\" look \"smoke look\" \"$WORK/smoke.png\" 2>&1 | grep -q 'no --procedure'"
check "update records the procedure" "$PB" update 1 --note "timed it" --procedure smoke-proc
check "in the task log" sh -c "\"$PB\" task 1 | grep -q '\[procedure smoke-proc\] timed it'"

# A sub-path, alongside the root.
SUB=$((PORT + 2))
PB_AUTH=off PB_HOST=127.0.0.1 PB_PORT=$SUB PB_DATA="$WORK/data2" PB_BASE_PATH=/projects node "$ROOT/server.js" >"$WORK/sub.log" 2>&1 &
PIDS="$PIDS $!"
i=0; until curl -fsS "http://127.0.0.1:$SUB/projects/api/health" >/dev/null 2>&1; do i=$((i + 1)); [ $i -lt 50 ] || exit 1; sleep 0.1; done
check "page under the sub-path" sh -c "curl -fsS http://127.0.0.1:$SUB/projects/ | grep -q 'src=\"/projects/app.js\"'"
check "page at the root" sh -c "curl -fsS http://127.0.0.1:$SUB/ | grep -q 'src=\"/app.js\"'"
check "assets under the sub-path" curl -fsS "http://127.0.0.1:$SUB/projects/app.js"
mkdir -p "$WORK/subrepo"; cd "$WORK/subrepo"
check "pb use with a sub-path" "$PB" use "http://127.0.0.1:$SUB/projects" --project sub
check "register there" "$PB" register sub --name Sub --path "$WORK/subrepo"
check "add a task there" "$PB" add --title "sub task"
check "list it" "$PB" tasks
has "the task is listed" "sub task"
# Several hosts, several boards, several PCs. The path functions first, checked with Windows paths as well (no Windows needed).
check "every theme is readable and complete" node "$ROOT/scripts/themes-test.js"
check "the login page gets its theme" sh -c "curl -fsS $BASE/themes.js | grep -q boardTokens && curl -fsS $BASE/themes.css | grep -q theme-print"
check "path functions, POSIX and Windows" node "$ROOT/scripts/paths-test.js"
# Two folders on two servers (the root server and the sub-path one), a sub-board inside a repo: each marker names its own.
rm -rf "$WORK/pcA"; mkdir -p "$WORK/pcA/repo/sub/deep" "$WORK/pcA/repo/docs"
cd "$WORK/pcA/repo"
check "marker for the first server" "$PB" use "$BASE" --project demo
cd sub
check "the sub-board has its own marker" "$PB" use "http://127.0.0.1:$SUB/projects" --project sub --here
check "the parent's marker is untouched" grep -q "\"server\": \"$BASE\"" "$WORK/pcA/repo/.project-boards.json"
cd deep
check "the nearest marker wins" "$PB" where
has "second server chosen" "http://127.0.0.1:$SUB/projects"
has "second project chosen" "project  sub (from"
check "tasks come from the sub-board's server" "$PB" tasks
has "its own task" "sub task"
cd "$WORK/pcA/repo"
check "tasks come from the parent's server" "$PB" tasks
has "the first server's task" "first task"
# Hook and inbox follow the folder, with their own state for the one session.
check "hook brief, first board" sh -c "echo '{\"hook_event_name\":\"SessionStart\",\"session_id\":\"two\"}' | \"$PB\" hook > \"$WORK/h1\"; grep -q 'Project Boards: demo' \"$WORK/h1\""
check "hook brief, second board" sh -c "cd sub && echo '{\"hook_event_name\":\"SessionStart\",\"session_id\":\"two\"}' | \"$PB\" hook > \"$WORK/h2\"; grep -q 'Project Boards: sub' \"$WORK/h2\""
check "one state file per board" sh -c "[ \$(ls \"\$XDG_CONFIG_HOME/project-boards/hook\" | grep -c '^two-') = 2 ]"
check "inbox in each" sh -c "\"$PB\" inbox && cd sub && \"$PB\" inbox"
# Tokens never cross: two stub servers log the Authorization header they get.
node -e '
const http = require("http"), fs = require("fs");
for (const [port, file] of [[process.argv[1], process.argv[3]], [process.argv[2], process.argv[4]]]) {
	http.createServer((req, res) => {
		fs.appendFileSync(file, `${req.headers.authorization || "none"}\n`);
		res.setHeader("Content-Type", "application/json");
		res.end(req.url === "/api/health" ? "{\"ok\":true,\"app\":\"project-boards\",\"version\":\"1.0.0\"}" : "[]");
	}).listen(Number(port), "127.0.0.1");
}' $((PORT + 3)) $((PORT + 4)) "$WORK/stubA.log" "$WORK/stubB.log" &
PIDS="$PIDS $!"
i=0; until curl -fsS "http://127.0.0.1:$((PORT + 4))/api/health" >/dev/null 2>&1; do i=$((i + 1)); [ $i -lt 50 ] || exit 1; sleep 0.1; done
mkdir -p "$WORK/pcA/one" "$WORK/pcA/two"
printf '{"server":"http://127.0.0.1:%s","project":"x"}' $((PORT + 3)) > "$WORK/pcA/one/.project-boards.json"
printf '{"server":"http://127.0.0.1:%s","project":"y"}' $((PORT + 4)) > "$WORK/pcA/two/.project-boards.json"
printf '{"servers":{"http://127.0.0.1:%s":{"token":"tok-one"},"http://127.0.0.1:%s":{"token":"tok-two"}}}' $((PORT + 3)) $((PORT + 4)) > "$XDG_CONFIG_HOME/project-boards/credentials.json"
check "inbox with the first token" sh -c "cd \"$WORK/pcA/one\" && \"$PB\" inbox"
check "inbox with the second token" sh -c "cd \"$WORK/pcA/two\" && \"$PB\" inbox"
check "the first server saw only its token" sh -c "grep -q 'Bearer tok-one' \"$WORK/stubA.log\" && ! grep -q 'tok-two' \"$WORK/stubA.log\""
check "the second server saw only its token" sh -c "grep -q 'Bearer tok-two' \"$WORK/stubB.log\" && ! grep -q 'tok-one' \"$WORK/stubB.log\""
check "where says which login" sh -c "cd \"$WORK/pcA/two\" && \"$PB\" where | grep -q '^login    yes'"
# Another PC: the repo elsewhere, another OS layout. The marker names the project, so it needs no registered folder.
mkdir -p "$WORK/pcB/some/where/else/x"
cp "$WORK/pcA/repo/.project-boards.json" "$WORK/pcB/some/where/else/"
cd "$WORK/pcB/some/where/else/x"
check "the marker alone finds the project" "$PB" tasks
has "on the other PC" "first task"
# And without the project named: only a folder this PC registered can find it.
printf '{"server":"%s"}' "$BASE" > "$WORK/pcB/some/where/else/.project-boards.json"
check "no folder, no project" sh -c "! PB_MACHINE=pcb \"$PB\" tasks"
check "this PC saves its folder" env PB_MACHINE=pcb "$PB" set --project demo --path "$WORK/pcB/some/where/else"
check "now it finds it" env PB_MACHINE=pcb "$PB" tasks
check "the other PC's folder is still there" sh -c "curl -fsS $BASE/api/projects/demo | grep -q \"$WORK/repo\""
check "the board keeps a folder per machine" sh -c "curl -fsS $BASE/api/projects/demo | grep -q '\"pcb\"'"
# A task's file is kept relative to the marker's folder, and read back against this PC's.
cd "$WORK/pcA/repo"
check "add a task with a file" "$PB" add --title "has a file" --file "$WORK/pcA/repo/docs/a.md"
TID=$("$PB" tasks | sed -n 's/^[a-z]* *\([0-9]*\) .*has a file$/\1/p')
check "stored relative, with forward slashes" sh -c "curl -fsS $BASE/api/projects/demo/tasks/$TID | grep -q '\"file\": \"docs/a.md\"'"
cd "$WORK/pcB/some/where/else/x"
printf '{"server":"%s","project":"demo"}' "$BASE" > "$WORK/pcB/some/where/else/.project-boards.json"
check "read back against this PC's root" "$PB" task "$TID" --json
has "fileHere is this PC's" "\"fileHere\": \"$WORK/pcB/some/where/else/docs/a.md\""
check "a file outside the project stays as given" sh -c "$PB add --title outside --file /etc/hostname >/dev/null && curl -fsS $BASE/api/projects/demo/tasks | grep -q '\"file\": \"/etc/hostname\"'"
check "pb hook install writes the bare command" sh -c "cd \"$WORK/pcA/repo/sub\" && \"$PB\" hook install && grep -q '\"command\": \"pb hook\"' .claude/settings.local.json && ! grep -q \"$WORK\" .claude/settings.local.json"
# The installer links pb onto PATH from a folder of the user's own, and an upgrade through the link keeps the link.
check "installer links pb onto PATH" sh -c "mkdir -p \"$HOME/.local/bin\" && curl -fsSL $BASE/install | PATH=\"$HOME/.local/bin:\$PATH\" sh -s -- \"$WORK/bin2\" && test -L \"$HOME/.local/bin/pb\" && PATH=\"$HOME/.local/bin:\$PATH\" pb version --local"
check "upgrade through the link" sh -c "PATH=\"$HOME/.local/bin:\$PATH\" pb upgrade --force && test -L \"$HOME/.local/bin/pb\" && test -f \"$WORK/bin2/pb\""
rm -f "$HOME/.local/bin/pb"
# Resources (premade assets). Off until a MongoDB is set; the rest runs when the test is given one:
#   PB_TEST_MONGO_URL=mongodb://127.0.0.1:27017 PB_TEST_MONGO_DRIVER=<a folder where npm install mongodb@6 was run>
cd "$WORK"
check "resources are off without a database" sh -c "curl -fsS '$BASE/api/resources?facets=1' | grep -q '\"state\": *\"off\"'"
check "pb says so" sh -c "! \"$PB\" res wood >\"$WORK/off\" 2>&1; grep -q 'not set up' \"$WORK/off\""
if [ -n "${PB_TEST_MONGO_URL:-}" ]; then
	RP=$((PORT + 5)); RB="http://127.0.0.1:$RP"; RDB="pb-smoke-$$"; RD="$WORK/rdata"
	mkdir -p "$RD"; ln -s "$PB_TEST_MONGO_DRIVER/node_modules" "$RD/node_modules"
	resup() { # <mongo url>: a server with resources, waited for
		PB_AUTH=off PB_HOST=127.0.0.1 PB_PORT=$RP PB_DATA="$RD" PB_MONGO_URL=$1 PB_MONGO_DB=$RDB node "$ROOT/server.js" >>"$WORK/res.log" 2>&1 &
		RPID=$!; PIDS="$PIDS $RPID"
		i=0; until curl -fsS "$RB/api/resources" 2>/dev/null | grep -q "\"state\": *\"$2\""; do i=$((i + 1)); [ $i -lt 100 ] || { cat "$WORK/res.log"; exit 1; }; sleep 0.1; done
	}
	resdown() { kill "$RPID"; wait "$RPID" 2>/dev/null || true; }
	export PB_URL="$RB"
	resup "$PB_TEST_MONGO_URL" ready
	mkdir -p "$WORK/pack/textures/.hidden" "$WORK/got"
	printf 'albedo' >"$WORK/pack/textures/oak_albedo.png"; printf 'normal' >"$WORK/pack/textures/oak_normal.png"; printf 'mesh' >"$WORK/pack/floor plank.glb"
	printf 'secret' >"$WORK/pack/textures/.hidden/x"; : >"$WORK/pack/empty.txt"
	check "res add a folder" "$PB" res add "$WORK/pack" --title "Oak floorboards, seamless" --kind textures --licence "CC BY 4.0" --tag "wood, floor" --desc "Worn boards" --source https://example.org/oak
	has "one line back, licence read" "oak-floorboards-seamless  texture  ship: conditions (CC BY 4.0)  4 files"
	check "res add needs its facts" sh -c "! \"$PB\" res add \"$WORK/pack\" --title x"
	check "the same files are not added twice" sh -c "! \"$PB\" res add \"$WORK/pack\" --title Again --kind texture --licence CC0"
	has "and it says where they are" "oak-floorboards-seamless"
	head -c 70000000 /dev/urandom >"$WORK/big.wav"
	check "res add a file in chunks" "$PB" res add "$WORK/big.wav" --title "Footsteps on gravel" --kind sound --licence unknown --tag foley
	check "res finds by words" sh -c "\"$PB\" res oak floor | grep -q '^oak-floorboards-seamless' && ! \"$PB\" res oak floor | grep -q footsteps"
	check "by plural, synonym and file name" sh -c "\"$PB\" res wooden floors | grep -q '^oak' && \"$PB\" res sfx | grep -q '^footsteps' && \"$PB\" res normal | grep -q '^oak'"
	check "close matches are marked" sh -c "\"$PB\" res oak dragon | grep -q 'the closest'"
	check "filters" sh -c "\"$PB\" res --ext glb | grep -q '^oak' && \"$PB\" res --shippable | grep -q '1 of 1' && \"$PB\" res --kind music | grep -q 'nothing matches'"
	check "pb search finds it" sh -c "PB_URL=$RB \"$PB\" register shelf --name Shelf --path \"$WORK/pack\" >/dev/null && \"$PB\" search floorboards --project shelf | grep -q 'resource oak-floorboards-seamless'"
	check "pb start names the shelf" sh -c "\"$PB\" start --project shelf | grep -q '2 premade assets'"
	check "res show" sh -c "\"$PB\" res show oak-floorboards-seamless | grep -q 'textures/oak_albedo.png'"
	check "hidden files stay home" sh -c "! \"$PB\" res show oak-floorboards-seamless --files | grep -q hidden"
	cd "$WORK/got"
	check "res get by pattern" "$PB" res get oak-floorboards-seamless '*_normal.png'
	check "only that, with its licence" sh -c "test \"\$(find . -type f | wc -l)\" -eq 2 && grep -q 'CC BY 4.0' oak-floorboards-seamless/SOURCE.md && grep -q normal oak-floorboards-seamless/textures/oak_normal.png"
	check "res get everything" "$PB" res get footsteps-on-gravel --out fs
	check "byte for byte" cmp fs/big.wav "$WORK/big.wav"
	check "a second get has nothing to do" sh -c "\"$PB\" res get footsteps-on-gravel --out fs | grep -q '1 there already'"
	cd "$WORK"
	check "the zip opens" sh -c "curl -fsS $RB/api/resources/oak-floorboards-seamless/zip -o z.zip && node -e '
		const b = require(\"fs\").readFileSync(\"z.zip\"), n = b.readUInt16LE(b.length - 12), at = b.readUInt32LE(b.length - 6);
		if (n !== 4 || b.readUInt32LE(at) !== 0x02014b50) process.exit(1);' && if command -v unzip >/dev/null; then unzip -tq z.zip; fi"
	zipped() { # <file> <entries>: opens, and holds that many
		node -e 'const b = require("fs").readFileSync(process.argv[1]); if (b.readUInt16LE(b.length - 12) !== Number(process.argv[2])) process.exit(1);' "$1" "$2" && { ! command -v unzip >/dev/null || unzip -tq "$1"; }
	}
	curl -fsS "$RB/api/resources/oak-floorboards-seamless/zip?path=textures/" -o folder.zip
	check "one folder as a zip" zipped folder.zip 2
	PICK=$(curl -fsS -X POST -H 'Content-Type: application/json' -d '{"paths":["textures/oak_normal.png","empty.txt"]}' "$RB/api/resources/oak-floorboards-seamless/zip" | sed -n 's/.*"url": *"\([^"]*\)".*/\1/p')
	curl -fsS "$RB$PICK" -o pick.zip
	check "chosen files as a zip" zipped pick.zip 2
	check "a choice belongs to its resource" sh -c "test \"\$(curl -s -o /dev/null -w '%{http_code}' '$RB/api/resources/footsteps-on-gravel/zip?${PICK#*\?}')\" = 410"
	check "no zip from outside the folder" sh -c "! curl -fsS '$RB/api/resources/oak-floorboards-seamless/zip?path=../footsteps-on-gravel'"
	check "a zip over 4 GB" node "$ROOT/scripts/zip64-test.js"
	check "add to it" sh -c "echo rough >\"$WORK/oak_rough.png\" && \"$PB\" res add \"$WORK/oak_rough.png\" --id oak-floorboards-seamless | grep -q '5 files'"
	check "no silent overwrite" sh -c "echo other >\"$WORK/oak_rough.png\" && ! \"$PB\" res add \"$WORK/oak_rough.png\" --id oak-floorboards-seamless && \"$PB\" res add \"$WORK/oak_rough.png\" --id oak-floorboards-seamless --replace"
	# Identical files are kept once, and never at the cost of the resource that had them first.
	inode() { node -p "require('fs').statSync(process.argv[1]).ino" "$1"; }
	mkdir -p "$WORK/mix"; cp "$WORK/pack/textures/oak_albedo.png" "$WORK/mix/copy.png"; echo new >"$WORK/mix/new.txt"; echo new >"$WORK/mix/new-again.txt"
	check "a pack that overlaps goes in" "$PB" res add "$WORK/mix" --title "Mixed bag" --kind other --licence CC0
	has "and says what it shared" "identical file"
	check "the shared file is one file on disk" test "$(inode "$RD/resources/files/mixed-bag/copy.png")" = "$(inode "$RD/resources/files/oak-floorboards-seamless/textures/oak_albedo.png")"
	check "twins inside one pack too" test "$(inode "$RD/resources/files/mixed-bag/new.txt")" = "$(inode "$RD/resources/files/mixed-bag/new-again.txt")"
	check "without a hash as well" sh -c "printf albedo | curl -fsS -X PUT --data-binary @- '$RB/api/resources/mixed-bag/files?path=raw.png&size=6&offset=0' | grep -q '\"shared\": *true'"
	check "content the server lacks is asked for" sh -c "test \"\$(curl -s -o /dev/null -w '%{http_code}' -X PUT '$RB/api/resources/mixed-bag/files?path=no.txt&size=3&offset=0&link=1&sha256=$(printf '%064d' 0)')\" = 409"
	check "replacing one leaves its twin" sh -c "mkdir -p \"$WORK/rep\" && echo changed >\"$WORK/rep/copy.png\" && \"$PB\" res add \"$WORK/rep/copy.png\" --id mixed-bag --replace && test \"\$(cat \"$RD/resources/files/oak-floorboards-seamless/textures/oak_albedo.png\")\" = albedo && test \"\$(cat \"$RD/resources/files/mixed-bag/copy.png\")\" = changed"
	check "pb res says what that saves" sh -c "\"$PB\" res | grep -q 'saved by keeping identical files once'"
	check "deleting one leaves its twin" sh -c "curl -fsS -X DELETE -H 'X-PB-Actor: user' $RB/api/resources/mixed-bag && \"$PB\" res get oak-floorboards-seamless oak_albedo.png --out \"$WORK/got/twin\" && test \"\$(cat \"$WORK/got/twin/textures/oak_albedo.png\")\" = albedo"
	check "nothing left behind in uploads" sh -c "test -z \"\$(ls \"$RD/resources/uploads\")\""
	check "one file in any pack" sh -c "\"$PB\" res files oak normal | grep -q '^oak-floorboards-seamless  textures/oak_normal.png' && \"$PB\" res files --ext glb | grep -q '1 of 1 files'"
	check "a pack's name alone is not every file in it" sh -c "\"$PB\" res files seamless plank | grep -q 'floor plank.glb' && ! \"$PB\" res files seamless | grep -q albedo"
	check "names written together are found" sh -c "echo creak >\"$WORK/DoorCreak01.txt\" && \"$PB\" res add \"$WORK/DoorCreak01.txt\" --id footsteps-on-gravel >/dev/null && \"$PB\" res files creak door | grep -q '^footsteps-on-gravel  DoorCreak01.txt'"
	check "a family on several" sh -c "\"$PB\" res edit oak-floorboards-seamless footsteps-on-gravel --family 'Test  House' && \"$PB\" res --family 'test house' | grep -q '2 of 2'"
	check "one card for it" sh -c "curl -fsS '$RB/api/resources?group=1&facets=1' | tr -d ' \n\t' | grep -q '\"total\":1,\"items\":\[{\"family\":\"TestHouse\",\"count\":2'"
	check "a search still finds each" sh -c "curl -fsS '$RB/api/resources?group=1&q=oak' | tr -d ' \n\t' | grep -q '\"id\":\"oak-floorboards-seamless\"'"
	mkdir -p "$WORK/many/one" "$WORK/many/two"; echo 1 >"$WORK/many/one/a.txt"; echo 2 >"$WORK/many/two/b.txt"; cp "$WORK/pack/textures/oak_albedo.png" "$WORK/many/"
	printf '{"defaults":{"kind":"other","licence":"CC0","family":"Many"},"resources":[{"files":"one","title":"First of many"},{"files":"two","title":"Second of many","tags":["b"]},{"files":"oak_albedo.png","title":"Had already"}]}' >"$WORK/many/list.json"
	printf '[{"files":"one","title":"First of many"},{"files":"gone","title":"No such","kind":"noise","licence":"CC0"}]' >"$WORK/many/bad.json"
	check "a list with mistakes adds nothing" sh -c "! \"$PB\" res add --from \"$WORK/many/bad.json\" >\"$WORK/many/out\" 2>&1 && grep -q 'no kind; no licence' \"$WORK/many/out\" && grep -q 'no such file' \"$WORK/many/out\" && ! \"$PB\" res show first-of-many"
	check "a dry run adds nothing" sh -c "\"$PB\" res add --from \"$WORK/many/list.json\" --dry-run | grep -q '2 to add, 1 left out' && ! \"$PB\" res show first-of-many"
	check "a list goes in" sh -c "\"$PB\" res add --from \"$WORK/many/list.json\" | grep -q '2 of 2  added second-of-many' && \"$PB\" res show second-of-many | grep -q 'family: Many'"
	echo 3 >"$WORK/many/two/c.txt"
	check "run again, it carries on" sh -c "\"$PB\" res add --from \"$WORK/many/list.json\" | grep -q '1 to carry on with, 1 there already' && \"$PB\" res show second-of-many | grep -q '^2 files'"
	check "and they can be deleted" sh -c "for i in first-of-many second-of-many; do curl -fsS -X DELETE -H 'X-PB-Actor: user' $RB/api/resources/\$i || exit 1; done"
	if command -v ffmpeg >/dev/null; then
		ffmpeg -v error -y -f lavfi -i sine=d=1 "$WORK/beep.wav"
		check "a sound gets a picture" sh -c "\"$PB\" res add \"$WORK/beep.wav\" --title Beep --kind sound --licence CC0 && curl -fsS $RB/api/resources/beep | grep -q '\"preview\": *\"_preview.jpg\"' && \"$PB\" res preview beep"
		check "and its length" sh -c "\"$PB\" res show beep | grep -q 'beep.wav  1.0 s'"
		# A big WAV is heard through a small OGG, made once; a small one is played as it is; the copy goes when the sound does.
		ffmpeg -v error -y -f lavfi -i sine=d=30 -ac 2 "$WORK/long.wav"
		check "a big sound" "$PB" res add "$WORK/long.wav" --title Long --kind sound --licence CC0
		check "is heard as a small OGG" sh -c "curl -fsS $RB/api/resources/long/listen/long.wav -o \"$WORK/l.ogg\" && test \"\$(head -c 4 \"$WORK/l.ogg\")\" = OggS && test \$(wc -c <\"$WORK/l.ogg\") -lt 1000000"
		check "kept for the next time" sh -c "test \$(ls \"$RD/resources/listening\" | wc -l) = 1 && curl -fsS -H 'Range: bytes=0-3' $RB/api/resources/long/listen/long.wav | grep -q OggS"
		check "the download is the original" sh -c "curl -fsS '$RB/api/resources/long/file/long.wav?dl=1' | cmp - \"$WORK/long.wav\""
		check "a small one as it is" sh -c "curl -fsS $RB/api/resources/beep/listen/beep.wav | cmp - \"$WORK/beep.wav\""
		check "a broken one as it is" sh -c "curl -fsS $RB/api/resources/footsteps-on-gravel/listen/big.wav | cmp - \"$WORK/big.wav\""
		check "the copy goes with the sound" sh -c "curl -fsS -X DELETE -H 'X-PB-Actor: user' $RB/api/resources/long && test -z \"\$(ls \"$RD/resources/listening\")\""
		check "and no more when not wanted" sh -c "curl -fsS -X DELETE -H 'X-PB-Actor: user' $RB/api/resources/beep && \"$PB\" res add \"$WORK/beep.wav\" --title Beep --kind sound --licence CC0 --no-preview && curl -fsS $RB/api/resources/beep | grep -q '\"preview\": *\"\"' && curl -fsS -X DELETE -H 'X-PB-Actor: user' $RB/api/resources/beep"
	fi
	check "edit" sh -c "\"$PB\" res edit footsteps-on-gravel --ship yes --licence-note 'own recording' && \"$PB\" res footsteps | grep -q 'ship: yes'"
	SUM=$(printf 'abcdef' | sha256sum | cut -d' ' -f1); UP="$RB/api/resources/footsteps-on-gravel/files?path=r.txt&size=6&sha256=$SUM"
	check "an upload that broke off resumes" sh -c "printf abc | curl -fsS -X PUT --data-binary @- '$UP&offset=0' | grep -q '\"have\": *3' && printf abc | curl -sS -X PUT --data-binary @- '$UP&offset=0' | grep -q '\"have\": *3' && printf def | curl -fsS -X PUT --data-binary @- '$UP&offset=3' | grep -q '\"done\": *true'"
	check "a damaged upload is refused" sh -c "! printf zzzzzz | curl -fsS -X PUT --data-binary @- '$RB/api/resources/footsteps-on-gravel/files?path=bad.txt&size=6&offset=0&sha256=$SUM'"
	check "no way out of the folder" sh -c "! printf x | curl -fsS -X PUT --data-binary @- '$RB/api/resources/footsteps-on-gravel/files?path=..%2F..%2Fx&size=1&offset=0' && ! curl -fsS '$RB/api/resources/footsteps-on-gravel/file/..%2F..%2F..%2Fcatalogue.json'"
	check "stored pages cannot run as the board" sh -c "printf '<script>1</script>' >\"$WORK/p.html\" && \"$PB\" res add \"$WORK/p.html\" --id footsteps-on-gravel >/dev/null && curl -fsS -D - -o /dev/null $RB/api/resources/footsteps-on-gravel/file/p.html | grep -qi '^content-disposition: attachment'"
	check "a session cannot delete" sh -c "! curl -fsS -X DELETE $RB/api/resources/oak-floorboards-seamless"
	resdown
	check "the backup is beside the files" sh -c "grep -q '\"count\": 2' \"$RD/resources/catalogue.json\" && test -f \"$RD/resources/files/oak-floorboards-seamless/floor plank.glb\""
	# MongoDB away: the backup answers. MongoDB emptied: the backup fills it again.
	resup mongodb://127.0.0.1:9 readonly
	check "searching goes on without MongoDB" sh -c "\"$PB\" res oak | grep -q '^oak' && rm -rf \"$WORK/got/d\" && \"$PB\" res get oak-floorboards-seamless --out \"$WORK/got/d\""
	check "adding is refused with the reason" sh -c "echo fresh >\"$WORK/new.txt\"; ! \"$PB\" res add \"$WORK/new.txt\" --id oak-floorboards-seamless >\"$WORK/ro\" 2>&1; grep -q 'MongoDB' \"$WORK/ro\""
	resdown
	dropdb() { node -e "const { MongoClient } = require('$PB_TEST_MONGO_DRIVER/node_modules/mongodb'); (async () => { const c = await new MongoClient('$PB_TEST_MONGO_URL').connect(); await c.db('$RDB').dropDatabase(); await c.close(); })()"; }
	check "lose the database" dropdb
	resup "$PB_TEST_MONGO_URL" ready
	check "it is filled from the backup" sh -c "\"$PB\" res | grep -q '^2 premade assets' && \"$PB\" res edit oak-floorboards-seamless --tag wood,floor,oak"
	check "the user deletes" curl -fsS -X DELETE -H 'X-PB-Actor: user' "$RB/api/resources/oak-floorboards-seamless"
	check "its files go too" sh -c "! test -e \"$RD/resources/files/oak-floorboards-seamless\" && \"$PB\" res | grep -q '^1 premade asset'"
	resdown
	dropdb
	unset PB_URL
else
	echo "skip resources with a database (PB_TEST_MONGO_URL is not set)"
fi
echo "all passed"
