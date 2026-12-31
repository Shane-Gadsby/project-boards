# Data model and storage

Everything but resources is plain JSON files under `data/` on the server (`the configured data folder`). Only the
server process writes them; it loads them all at start and keeps them in memory.

```
data/
  rules.json                      the global rules
  research/<id>.json              research entries (every project's), with <id>.history.jsonl; research-settings.json: the age limits
  mongo.json                      optional: {url, db} of the MongoDB that holds the resources
  resources/files/<id>/<path>     premade assets: the files
  resources/catalogue.json        every resource's record, a full copy of what MongoDB holds; backups/ has the last 30 days
  resources/listening/<sha256>.ogg  small copies of big sounds, for playing on the page; made again when missing
  usage/<machine>.json            what the work cost, as that PC last reported it (pb usage)
  resources/uploads/              files part way through coming in (dropped after 3 days)
  locks.json                      the held named locks (every project's)
  watchers.json                   who is waiting on which tasks (dependency checks with a `from`)
  auth-admin.json                 the password hash and the login mode (written by bin/pb-admin and the Access dialog)
  auth.json                       browser sessions and app tokens (hashes only; written by the server)
  shares.json                     docs' public share links: {token: {slug, id, created}}
  procedures/<id>.json            global procedures (the seeds load here when it is empty); <id>.history.jsonl the last 50
                                  versions, <id>.files/<name> the harness files attached to it
  projects/<slug>/
    project.json                  settings
    procedures/                   the project's own procedures, the same layout
    tasks/<id>.json               one file per task
    handoffs/<id>.json            one file per hand-off
    docs/<id>.json                one file per doc: its current version, content included
    docs/<id>.history.jsonl       the doc's last 50 versions, one JSON line each (content included)
    media/<time>-<name>           uploaded screenshots and videos
    events.jsonl                  every change, one JSON object per line, append-only
```

Each write goes to `<file>.tmp-<pid>` and is renamed over the target, so a crash never leaves half a file. A file that
does not parse at start is skipped with a message in the log, and the rest load. Ids are used as file names with any
character outside `A-Za-z0-9._-` replaced by `_`.

## Project

`project.json`:

| Field | Type | Meaning |
|---|---|---|
| `slug` | string | Id, `^[a-z0-9][a-z0-9-]{0,62}$`; the folder name. |
| `name`, `description` | string | Shown on the page. |
| `path` | string | The folder the project was registered with; `pb` matches it against the current directory when this machine has no entry in `paths`. |
| `paths` | object | Optional. `{<machine id>: {name, path}}`: each PC's own folder for the project (`pb register`, `pb set --path`). A PATCH merges it; `{"<id>": null}` forgets one. |
| `maxSubagents` | 0-10 | Sub-agents a session may run at once (default 0). |
| `workerBudget` | `{calls, context}` | What one sub-agent may use: tool calls (default 80) and peak context in tokens (default 200,000). |
| `lanes` | `[{id, name}]` | Hand-off columns; empty for one list. |
| `banner` | string | One line under the top bar. |
| `busy` | `{"<lane>|all": {text, since}}` | "A session is using this" strips. |
| `created`, `updated`, `version` | | Bookkeeping. |

`project-boards` is created at start if missing: the board's own project (format requests).

## Task

`tasks/<id>.json`:

| Field | Type | Meaning |
|---|---|---|
| `id` | string | `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`. Assigned as the next number after the highest numeric prefix when omitted. |
| `title` | string | One line. |
| `state` | string | Free text from the project ("ready-for-integration (results in ...)"). Its first word picks the column. |
| `status` | `todo` \| `active` \| `done` | The column: Not started, Being worked on, Complete. |
| `statusLocked` | bool | `status` was set explicitly and no longer follows `state`. |
| `owner`, `claimed`, `branch`, `results`, `needs`, `priority`, `source`, `summary` | string | Shown on the card or in the drawer. |
| `file` | string | Path of the task's spec file (set by `import-md`). |
| `body` | string | Markdown details (for `import-md`: the file without its title and header lines). |
| `tags` | string[] | e.g. `format-request`. |
| `log` | `[{at, by, text}]` | Notes appended with `note`. |
| `created`, `updated`, `version` | | Bookkeeping. |

Not stored, added when tasks are read: `neededBy` (`[{from, ref, why, until, first, lastCheck}]`, only when another
project is waiting on the task; see [Watchers](#watchers)).

### Status (columns)

`lib/status.js` lower-cases the state, takes its first word (split at spaces, commas, semicolons, colons and `(`), and
strips markdown characters:

| First word | Column |
|---|---|
| done, integrated, merged, closed, complete, completed, finished, resolved, shipped, wontfix, won't-fix, cancelled, canceled, superseded, abandoned, retired, dropped, duplicate | `done` (Complete) |
| claimed, in-progress, inprogress, in, working, active, ready-for-integration, ready, review, in-review, integrating, verifying, testing, started, wip, doing, running | `active` (Being worked on) |
| anything else (open, todo, blocked, deferred, reopened, ...) | `todo` (Not started) |

A task in Complete also has a **resolution** (`resolutionOf` in `lib/status.js`, reported by dependency checks):
`dropped` when the first word is wontfix, won't-fix, cancelled, canceled, superseded, abandoned, retired, dropped or
duplicate, else `completed`. A project waiting on a dropped task is told so instead of being told it is done.

## Hand-off

`handoffs/<id>.json`:

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Made from the title when omitted (`fog-default`, `fog-default-2`...). |
| `num` | number | The short number, given by the server in the order hand-offs are made. Shown as `H12` on the card and in `pb`, and `H12` works wherever an id does. Hand-offs from before 1.24.0 get theirs when the server first loads them. |
| `kind` | `choice` \| `text` \| `look` \| `steps` \| `info` \| `message` | See below. |
| `title`, `question`, `context` | string | What is asked and why. |
| `choices` | `[{label, detail}]` | Buttons (`choice`, `look`). |
| `default` | string | The label the session will go with if the user accepts defaults. |
| `media` | `[{url, kind: image|video, caption}]` | Screenshots and videos (`look`). URLs are usually `/media/<slug>/<file>`; imported history may have an empty URL. |
| `steps` | `[{do, expect}]` | The checklist (`steps`). |
| `lane` | string | Lane id, if the project has lanes. |
| `order` | number | Sort key (creation time by default). |
| `visible` | bool | `false` hides it from Waiting (Dismiss, `ack --hide`). |
| `source`, `ref`, `tags` | | Where it came from. |
| `answer` | string | The user's choice or typed answer. For `steps`, set to `all good` or `needs attention` once every step is answered. |
| `note` | string | The user's note. |
| `stepAnswers` | `{"<index>": {state: good|blocked|work|null, note, at}}` | Per-step answers (`steps`). |
| `answeredAt`, `userUpdatedAt` | time | When the user last answered or edited a note. Clearing everything removes `answeredAt` and moves `userUpdatedAt`. |
| `ackedAt`, `ackNote` | time, string | When a session acknowledged it, and what it said. |
| `priority` | `high` | On a message the user ticked High priority for, and on its reply card. |
| `reply`, `replyNum` | string, number | On a message: the id and short number of its reply card. |
| `replyTo`, `replyToNum` | string, number | On a reply card: the message it answers. |
| `holding` | `{text, at}` | On a reply card: the session's note that an answer is coming and what may delay it. |
| `repliedAt` | time | On a reply card: when the reply (its `question`) was put on it. |
| `created`, `updated`, `version` | | Bookkeeping. |

Kinds: `choice` (buttons + note), `text` (typed answer + note), `look` (media + buttons + note; must have media),
`steps` (hands-on checklist, each step good / blocked / needs work + note), `info` (a notice; Dismiss hides it),
`message` (written by the user from the page's message box), `reply` (the card a session answers a message on: made by
the server when the user ticks Needs a reply, or by the first `pb reply`; once it has the reply it is answered like a
`choice` with one button, Got it).

### Derived state and the inbox

| State | When | Where on the page |
|---|---|---|
| `pending` | the user has not answered, or has cleared everything they said (for `info`: not acknowledged) | Waiting for you |
| `answered` | `userUpdatedAt` is set and later than `ackedAt` (or there is no `ackedAt`); a `message` until acknowledged; a `reply` card until it has its reply | Answered: not picked up yet |
| `acted` | `ackedAt` is at or after `userUpdatedAt` | Done |

**Inbox** = every hand-off with `userUpdatedAt` later than `ackedAt`. An answer changed after a session acknowledged it
re-enters the inbox, and so does one the user cleared: the hand-off is `pending` again but stays in the inbox, with
nothing in it, until acknowledged, because the session may be acting on the old answer. `pb` prints these as
`[withdrawn]`. (This replaced a `told` flag that the old artifact pages set when the user answered, which hid new
answers from sessions that filtered on it.)

## Rules

`data/rules.json`: `{rules: [{id, text}], updated, version, by}`. Created with the two default rules (screenshots for
visual A/B, videos for anything over time) when missing.

## Research

`data/research/<id>.json`: `{id, title, question, findings, outcomes, outcomesAt, outcomesBy, sources: [link], tags, projects, producedBy, created,
createdBy, updated, lastChecked, lastCheckedBy, checks: [{at, by, note}], version}`; ids count up from 1. Not under a
project: every project's sessions read the same entries. `<id>.history.jsonl` keeps the last 50 versions, findings
included. `data/research-settings.json`: `{warnDays, staleDays}` (30 and 90 unless changed on the Research tab, or
`PB_RESEARCH_WARN_DAYS` / `PB_RESEARCH_STALE_DAYS` before the first change). Reads add `ageDays`, `checkedDays`, `level`
(`fresh`, `old`, `stale`, counted from `lastChecked`) and `warning`; they are not stored.
## Resources

MongoDB, database `project-boards` (or `PB_MONGO_DB`), collection `resources`, one document each: `{_id, title, kind, tags,
description, licence: {name, ship, note}, source, author, project, family, preview, files: [{path, size, sha256, crc32, at, seconds?}], created,
createdBy, updated, version}`. The files are on disk in `resources/files/<_id>/<path>`;
identical ones are hard links to one copy (where the disk has them), so copy the folder with `rsync -aH` or `cp -a` to keep that. Packs with the same `family` (letter case aside) share a card on the page. The server is the only writer; it keeps
the records in memory and searches them there.

After every change (within seconds) `resources/catalogue.json` is rewritten with every record, `_id` as `id`. The copy from the
start of each day goes to `resources/backups/`. The server reads it when MongoDB is away, and fills an empty database from it.

## Locks

`data/locks.json`: `{<name>: {what, session, since, ttlMin, expires}}`. A lease like a busy lane (lib/automations.js): the
holder's calls renew it, the sweep lets it go when it runs out (`PB_LOCK_TTL_MIN`, default 60). `until` is a hard end that
no renewal passes.

`data/locks.jsonl`: one line per event, `{at, event: lock|unlock|forced|expired, name, session, what, heldMin, waitedMin}`.

## Watchers

`data/watchers.json`: `{"<project>": {"<selector>": {"<from>": {why, until, first, lastCheck}}}}`, where the selector is
a task id, `tag:<tag>` or `*`. A dependency check (`/api/deps`) with a `from` adds or refreshes an entry; the file is
rewritten when an entry is new or its `why`/`until` changed, and otherwise at most every 10 minutes (so `lastCheck` can
lag by that much after a restart). Entries not checked for 30 days stop showing in `neededBy`; `DELETE /api/deps`
removes one. Watchers of `*` never show on a task. Losing the file loses only who is waiting, and the next checks
rebuild it.

## Doc

`docs/<id>.json`: `{id, title, format, language, summary, tags, content, size, source, created, createdBy, updated,
updatedBy, version, userUpdatedAt?, seenAt?, share?}` (fields in [api.md](api.md#docs)). `<id>.history.jsonl` lines:
`{version, at, by, note, title, format, language, content}`, appended on every save and trimmed to the last 50.

## Report

`reports/<id>.json`: `{id, received, status: "new"|"kept"|"done", key: {id, name}, from, title, kind, summary, app,
version, platform, contact, text, data, size, statusAt?, statusBy?}` (fields in
[api.md](api.md#reports-and-ingest-keys)). The id is `<yyyymmddhhmmss>-<4 hex>`, so the files sort by arrival. A
project keeps its newest `PB_REPORTS_MAX` (2000) reports; over that, the oldest go, done ones first.

`data/ingest-keys.json`: `{<id>: {hash, slug, name, created, createdBy, disabled, rotated?, lastUsed, lastIp, count}}`.
`id` is 16 hex characters and `hash` the SHA-256 of the secret part of `pbk_<id>_<secret>`; the secret itself is never
stored. `lastUsed`/`count` are written at most every 5 minutes (and when a key changes, or the server stops), so a
flood of reports does not rewrite the file each time. Deleting the file revokes every key.

## Logins

`auth-admin.json`: `{password: {algo: "scrypt", N, r, p, salt, hash, set}, mode: "off"|"optional"|"required"}`. `set`
is when the password last changed; sessions created before it are invalid.

`auth.json`: `{sessions: {<id>: {hash, created, lastUsed, lastIp, agent}}, tokens: {<id>: {hash, name, client, machine,
project, via: "device"|"page", created, lastUsed, lastIp}}}`. `id` is 16 hex characters, `hash` the SHA-256 of the
secret part (`<id>.<secret>` in the cookie, `pbt_<id>_<secret>` as a token). Deleting the file signs everything out;
deleting `auth-admin.json` removes the password and returns the mode to `optional`.

## Events

`events.jsonl` lines: `{seq, at, type, action, actor, id?, record?}`, the same objects the page receives live.
`seq` restarts at 0 when the server restarts. The file grows forever; it is history, not state, and can be truncated or
rotated while the server runs.

## Backup and restore

Copy `data/` (with the server running is fine: every file is written whole by rename). To restore, stop the app
(`systemctl stop project-boards`, or however you run it), put the folder back, start it again.
