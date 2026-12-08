---
id: process-cleanup
title: Sweep stale Xvfb, Electron and Chrome you started
tags: cleanup, process, hygiene
triggers: cleanup, stale, leftover, kill, pkill, still running, xvfb, electron, chrome, orphan, before calling the machine idle, done testing
source: task 61 log (frameling-54: an Electron tree ran 6 h under a deleted worktree); godotwebgpu memory feedback_pkill_self_match
---
## Use when

At the end of any run that started a display, a browser or an app, and before saying the machine is idle. Xvfb, Electron and Chrome outlive their agents.

## Steps

1. List them: `ps -eo pid,etime,args | grep -E "[X]vfb|[e]lectron|[c]hrome"` (the bracket stops the grep matching itself).
2. Stop only the ones you started: record `$!` at launch and `kill <pid>` it; or find them by the port or folder you gave them (`ss -ltnp | grep <port>`, a `--user-data-dir` under your scratch folder).
3. Xvfb needs `kill -9`.
4. Delete your throwaway folders (profiles, state, frames).
5. Check again before you say you are done.

## Forbidden flags

- Never `pkill -f <pattern>` or `killall <name>`: they kill other sessions' and the user's own processes, and if the pattern is in your own command line the Bash tool's shell matches itself and dies (exit 144; happened twice on 2026-10-18).

## Checks

### no Xvfb left from this run

```sh
n=$(ps -eo args | grep -c "^[X]vfb"); [ "$n" = 0 ] && echo "no Xvfb is running" || { echo "$n Xvfb server(s) running: check which are yours (ps -eo pid,etime,args | grep '[X]vfb'); another session may own them"; exit 1; }
```
Fix: kill -9 <pid> for the ones you started; leave the others.

## Traps

- One Electron tree ran 6 hours under a deleted worktree (frameling-54).
- xvfb-run exits cleanly only if its child ends cleanly: a killed script leaves Xvfb behind.
- Several sessions share this machine: a process with no owner you can name is not yours.

## Cleanup

This is the cleanup procedure: end with the list from step 1 showing none of yours.

## Brief

Kill only the PIDs you started (record `$!`, or find them by your own port or `--user-data-dir`). Never `pkill -f` or `killall`: it hits other sessions and can kill your own shell. Before saying you are done: `ps -eo pid,etime,args | grep -E "[X]vfb|[e]lectron|[c]hrome"`; Xvfb needs `kill -9`.
