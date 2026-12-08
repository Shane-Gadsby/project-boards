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
ENTRY=$("$PB" task 1 | sed -n 's/.*"id": "\([0-9a-f]\{6\}\)".*/\1/p' | head -1)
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
check "children and links" sh -c "\"$PB\" task 1 | grep -q '\"children\"' && \"$PB\" task 1 | grep -q '\"related\"'"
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
check "a webhook url is kept" "$PB" set --webhook http://127.0.0.1:9/hook
check "only http(s) webhooks" sh -c "! $PB set --webhook file:///etc/passwd"
check "webhooks can be cleared" "$PB" set --no-webhook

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
# A hands-on set reaches the inbox only once every step has an answer.
check "ask a set" "$PB" ask --id set --title "Set" --question "Try" --step "one|ok" --step "two|ok"
curl -fsS -X POST "$BASE/api/projects/demo/handoffs/set/answer" -H "$J" -H 'X-PB-Actor: user' -d '{"step":0,"state":"good"}' >/dev/null
check "half a set" sh -c "\"$PB\" inbox > \"$WORK/inbox1\"; ! grep -q '] set ' \"$WORK/inbox1\""
curl -fsS -X POST "$BASE/api/projects/demo/handoffs/set/answer" -H "$J" -H 'X-PB-Actor: user' -d '{"step":1,"state":"good"}' >/dev/null
check "the whole set" "$PB" inbox
has "is in the inbox" "] set "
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
check "put a procedure" "$PB" proc put "$WORK/smoke-proc.md"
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
echo "all passed"
