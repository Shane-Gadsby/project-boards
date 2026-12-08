---
id: throwaway-config
title: Point an app's config and state at a throwaway folder
tags: gui, isolation, config
triggers: config, settings, preferences, user data, profile, first run, recovery, xdg, user-data-dir, saved state
source: ~/.claude/notes/gui-screenshots.md; Umber capture.sh (UMBER_CONFIG_DIR); Frameling (FRAMELING_CONFIG_DIR); doc test-procedures
files: xvfb-capture.sh
---
## Use when

Any test or capture of an app that keeps settings, recovery files or caches: so a test never touches the user's real settings, and first-run tips show as they would for someone new.

## Prerequisites

Know the app's own config variable if it has one (`UMBER_CONFIG_DIR`, `UMBER_RECOVERY_DIR`, `FRAMELING_CONFIG_DIR`), else use the XDG variables.

## Steps

1. `export STATE=$(mktemp -d)`.
2. Use the app's own variable if it has one: `export UMBER_CONFIG_DIR=$STATE/config`.
3. Otherwise `export XDG_CONFIG_HOME=$STATE/config XDG_DATA_HOME=$STATE/data XDG_STATE_HOME=$STATE/state XDG_CACHE_HOME=$STATE/cache`. `xvfb-capture.sh` (hidden-display) does this by default (`ISOLATE_XDG=0` turns it off).
4. For a browser: `--user-data-dir=$(mktemp -d)` (browser-headless).
5. Delete the folder afterwards.

## Checks

### config is under the temp folder

```sh
d="${APP_STATE:-${STATE:-}}"; case "$d" in /tmp/*|"${TMPDIR:-/tmp}"/*) echo "the app state folder is $d" ;; *) echo "no throwaway state folder: APP_STATE/STATE is '$d'"; exit 1 ;; esac
```
Fix: STATE=$(mktemp -d); export APP_STATE=$STATE, and point the app's config variable at it.

## Traps

- A test that uses the real config can leave "unsaved work" on the real welcome card, or change the user's saved preferences.
- Recovery copies have their own folder in some apps (Umber): set it too.

## Cleanup

`rm -rf "$STATE"` (only the folder you made).

## Brief

Run the app with its config and state in `mktemp -d` folders (its own config variable, else XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CACHE_HOME), and delete them afterwards. Never let a test touch the user's real settings.
