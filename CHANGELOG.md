# Changelog

## 1.30.3 (2027-01-01)

Boards with many pictures and videos are quick again over the internet (task 100).

- **Opening a board no longer loads everything on it:** finished hand-offs are drawn when you open Done, 20 at a time as you scroll, and a
  video or sound loads only when it is near the screen. Opening a board with 179 videos made 251 requests; it now makes 5.
- **Pictures and videos are kept by your browser,** so a reload does not download them again. The page's own files are checked with an ETag.
- **Videos are sent in pieces of up to 2 MB,** so one you have moved away from stops using the connection.

## 1.30.2 (2027-01-01)

- **Pasted images are named in hand-off replies too:** 1.30.1 did it only in the message box at the top and when editing a message. Now every
  box that takes a pasted image puts its filename in at the cursor: answers, notes and the notes of a step.

## 1.30.1 (2027-01-01)

- **Pasted images are named in your message:** paste a screenshot into the message box and its filename goes in at the cursor, so you can
  write about several in one go and the session knows which is which. Ctrl+Z takes the name out again. The same when editing a message.

## 1.30.0 (2026-12-31)

**Themes** (tasks 95 and 96).

- **25 themes and a picker:** the board's own look, and the 24 from the Electron version of Frameling, with their prints. Pick one for the
  day and one for the night, then Light, Dark or Auto, which follows the computer. Kept in the browser. The board looks as it did until you
  choose.
- **Every colour is a token.** `public/themes.js` turns a theme's colours into the ones `style.css` uses, and moves any that would be
  hard to read. `scripts/themes-test.js` checks 66 pairs of colours in every theme.
- **What needs you, on every project:** Hand-offs lists the other projects waiting for you, and the browser tab's title shows the total.
- **Waiting hand-offs use the full width,** and the steps of one not started are folded away. Six that took 11,700 pixels take 1,400.
- **An open task** says first what it is waiting for, with a link to the hand-off, then its details, then the log. The hand-over note is on
  the Tasks tab.
- **Smaller things:** Save stays in view in the settings; tabs for this project come before the shared ones; opening a task moves the keyboard
  there and closing it moves back; a long task id no longer squeezes the title; a link to another project's tab keeps the right address.
- **On a phone** a long path in a hand-off no longer makes the page scroll sideways, tasks waiting on you come first, and small arrows are
  easier to press.

## 1.29.0 (2026-12-31)

**What the work costs, and briefs that cost less** (tasks 89 to 94).

- **Usage tab and `pb usage`:** what Claude Code's work cost in the last 30 days at API list prices, by day, project and task: lead
  sessions against sub-agents, how large the workers were, compactions, and context paid for twice. `pb usage` reads the transcripts on
  the PC it runs on (20 GB in about 20 seconds, then only what changed) and sends totals, never text. After the first run by hand, a session
  start refreshes it in the background, at most every 6 hours.
- **Worker budget** beside the sub-agent limit: calls (80) and context (200,000 tokens) for each, in the settings, `pb settings`,
  `pb start` and `pb set --worker-calls N --worker-context 200k`. The brief says when a worker of the last day went past it.
- **A short brief after a compaction:** settings, hand-over, one line for each convention and rule, the inbox count and the active task
  ids. At the start, a project's conventions stop at 1,500 characters; `pb onboard --section conventions` prints them all. A session that
  has compacted three times is told to finish and hand over.
- **Sub-agents no longer hear from the board.** Only the lead session is told about answers and gets the brief. The hook after a tool
  call now runs for Bash, Edit and Write only; existing settings are changed on the first command, keeping a copy.
- **Missing folders:** `pb projects` marks a project whose folder is not on this machine, `pb where` says when the current folder looks like
  its new home, and `pb project move <slug> <folder>` puts it right.
- **Big sounds play at once:** a WAV or FLAC over 1 MB is heard through a small OGG the server makes the first time (needs ffmpeg there;
  without it the original plays). Downloads are the original.

## 1.28.0 (2026-12-28)

**Resources: single files, 3D, pictures, any size, and many at once** (tasks 83 to 88).

- **Search single files** across every pack: **Files** on the tab, or `pb res files <words> [--ext wav] [--kind sound]`. Each can be
  played, seen, turned round or downloaded from the list. Every file name counts now, not only a pack's first 5,000, and
  names written together ("DoorCreak01") are found by their words.
- **Play any sound** in a pack, not only the first 12: a play button and the length on every row, one player at the bottom, and the
  up and down keys to go through them, which the filter narrows. Sounds already there get their length read once, on the first start.
- **View in 3D** on the page for GLB, glTF, FBX and OBJ: turn, zoom, wireframe, bones, animations, with triangles, size, bones and
  animations listed. It loads only when pressed, from the board itself.
- **Preview pictures by themselves** in `pb res add`, for models (Blender), sounds and fonts (ffmpeg), EPS, AI, PDF and PSD
  (Ghostscript, ImageMagick), when the PC has the tool. `pb res preview <id>` makes one again; `--no-preview` leaves it out.
- **Zips of any size**, where 4 GB was the limit. The file list is folders now, each with its own download, and ticks take only
  some files.
- **Many at once:** `pb res add --from list.json [--dry-run]` checks every entry first (missing facts, ids taken, files the
  library has, packs that are mostly copies), prints one table, then sends them, and carries on when run again.
- **Families:** packs that belong together share one card, "Kenney (69 packs)", that opens into them. `--family` on `pb res add`, `edit`
  (which takes several ids now) and the search.

## 1.27.0 (2026-12-28)

**Resources keep identical files once** (task 82).

- A file that any resource has already is not stored again, whoever adds it and whatever it is called: the new resource gets
  a hard link to it. Each resource's folder is still whole, and replacing or deleting a file in one never touches the other.
- `pb res add` and the page do not send content the server has. `pb res` shows the space used, and saved.
- The page asks before adding files the library has all of already, as `pb res add` does.

## 1.26.0 (2026-12-28)

**A Resources tab: premade assets every project can use** (task 81). Models, textures, sounds, music, icons, fonts and the like,
with their licences, so nothing is made or bought twice.

- **On the page:** search with previews, filters for the kind and for what may ship, sound and video players, single files or
  everything as a zip, and a form to add files or a whole folder.
- **For sessions:** `pb res <words>` prints the best matches, one line each, with whether they may ship. `pb res get <id>
  ["*.png"]` downloads all of it or the files that match, with a SOURCE.md that carries the licence. `pb res add` shares files
  or a folder: it goes in chunks, resumes after a break, checks every file's hash, and reports what the library has already.
  `pb start`, the cheat sheet and the onboarding say to look there first, and `pb search` finds resources too.
- **Storage:** records in MongoDB, files on disk in `<data>/resources/files/`, and the whole catalogue copied to
  `<data>/resources/catalogue.json` after every change, with 30 days of copies. While MongoDB is away, searching and
  downloading go on from that copy, and an empty database is filled from it.
- **Off until set up:** it needs a MongoDB address and its driver (docs/operations.md, Resources). Without them the tab says so,
  and the board still runs with no packages.

## 1.25.0 (2026-12-26)

Two tickboxes under **Send message** (task 80):

- **Needs a reply.** The message gets a reply card at once ("Reply to H12"), shown beside it, and the session is told
  the card's id and that it must answer there: straight away if it can, or first with a note of what may delay it
  (`pb reply <message> --holding "..."`, shown on the card as "A session is on it"), then with the answer
  (`pb reply <message> "..."`). `pb ack` on such a message is refused until the reply is on the card. The reply moves
  the card to Waiting for you, with a Got it button and room to say more, which goes back to the session's inbox.
- **High priority.** The message goes to working sessions at once, comes first in `pb inbox`, and tells the session to
  put it before its other work.
- **`pb reply`** works on any message from the user: one sent without Needs a reply gets its card when the session replies.

## 1.24.0 (2026-12-26)

- **Hand-offs have short ids** (task 78). Each has a number, shown as `H12` before its title on the page (also when the
  card is collapsed); a click copies it. `pb` prints it before the id in the inbox and its other lists, and `H12` works
  wherever a hand-off id does: `pb show H12`, `pb ack H12`, the API routes, the Done filter and `pb search`. Hand-offs
  made before this get their numbers when the server first starts, in the order they were made.
- **The page says "session", not "Claude"** (task 79). Labels, hints, status lines and messages name the sessions working
  on a project, or nobody ("Picked up 2 min ago", "Answered — not picked up yet", "Send message"). Log entries are
  written as `session` and `session (name)` from now on; older ones are stored as `claude` and shown as `session`.

## 1.23.0 (2026-12-22)

- **`pb lock --max 20m`**: a hard end for a lock. Any pb call from the holder renews a lock, so a forgotten unlock could
  keep a machine for hours; nothing renews past `--max` (task 551 of a project that shares a benchmark machine).
- **`pb locks --log`**: past locks, releases and expiries, with how long each was held and waited for.
- **A steps hand-off needs at least one step** (task 77). One without any could not be answered from the page, because
  its Send button had nothing to send.

## 1.22.0 (2026-12-14)

Fewer tokens per session (task 76): what a session reads at the start, and for each task, is shorter.

- **The SessionStart brief** (`pb start`) no longer lists every procedure: it gives the count, how to find the right
  one (`pb proc suggest "<what you will do>"`), and names only the pinned, changed-this-week and broken ones. About
  half the size it was.
- **Hand-overs go stale with their task.** `pb handover --task <id> "..."` ties the note to a task, and the brief
  leaves a note out once every task it names ("task 71") is done, instead of sending the next session after finished
  work. `pb handover` with no text prints the note.
- **`pb task <id>` prints text**: state, next step, summary, body, subtasks, links and the newest 3 log entries.
  `--json` gives the record as before (scripts that read `pb task` output need it). **`pb show <id>`** takes a task
  or a hand-off.
- **Messages from the user** show as `[new]` in the inbox and the brief, not `[answered]`.
- **`pb onboard`** prints the guide's core (intro, global rules, cheat sheet, an index of sections), 9 KB of the
  41 KB. `--section 1,2,3,8` (or a word) prints sections, and enrolling a project reads those four; `--full` prints
  all of it. The /onboard page is unchanged.

## 1.21.0 (2026-12-14)

- **Tell sessions now reaches idle sessions** (task 75). Until now a session heard the board only through hooks, and a
  session sitting at its prompt runs none. `pb hook install` now also adds `pb hook watch`, a background Claude Code
  hook (`asyncRewake`) started at SessionStart and at every Stop. It waits on the board like `pb wait`, and when the
  user's answers are let through (Tell sessions now, a message, or a quiet minute) it wakes the session with a note
  to run `pb inbox`. One watcher per session; it ends when the session does. Existing installs get it on the first pb
  command after the upgrade (`pb hook repair` where pb cannot write the settings file). Idle sessions now count in
  the page's waiting sessions.

## 1.20.1 (2026-12-13)

- **Hand-offs:** answering a hand-off (typing a note, then Send or a choice) no longer jumps the page down to the
  Answered section: the page stays where you are and the next question moves up into view (task 74).

## 1.20.0 (2026-12-08)

An Outcomes section for research (task 73), so finished research has somewhere to put its full outcomes.

- **Research tab:** each entry has an Outcomes section above its findings, with Add outcomes / Edit outcomes, and the
  edit form has an Outcomes field. The list marks each entry finished (it has outcomes) or in progress.
- **`pb research outcomes <id> <file|->`** sets the outcomes (`--clear` takes them off). In `pb research put`, a
  `# Outcomes` line splits the file: findings above, outcomes below. `pb research <id>` prints the outcomes first.
- Outcomes are kept in the version history and found by search. Writing them is a new version, not a re-check.

## 1.19.0 (2026-12-08)

A layout overhaul of the board page (task 71). Spacing, padding, margins and type sizes now follow one system, and
the page works from phones to wide screens.

- **One system:** spacing in 4 px steps, five type sizes (12, 14, 16, 20, 28 px) and two corner radii, in place of
  15 font sizes, 51 paddings and 41 margins.
- **One frame:** the header, tabs and content share a 1440 px frame with 16, 24 or 32 px side margins by width.
- **A new header:** the project and tools on the first row, the tabs on their own row that scrolls when they do not
  fit, so new tabs never wrap the header. Below 1100 px the tools (Rules, Access, Reload, settings) sit behind a
  ☰ menu. On phones the tabs become a bottom bar with icons.
- **Docs, Procedures, Reports and Research:** the list is 300 to 420 px wide (260 px on mid-size screens); an empty
  pane is a dashed outline, hidden on phones; doc text is 16 px with a capped line length.
- **Phones:** 40 px touch targets, a full-width task drawer with its labels above the values, and room above the
  bottom bar.

## 1.18.0 (2026-12-08)

Shared test procedures, shared research, locks across projects, and boards that work across PCs. Includes 1.17.0,
which was not released.

- **Test procedures** (tasks 61-63, 65, 66): a global catalogue with per-project overrides and `extends`, seeded
  with 23 procedures. They cover hidden displays, black frames, the GPU under Xvfb, silent audio, H.264 video,
  Godot, Blender, browsers, cleanup and more.
  - `pb procs`, `pb proc <id> [--brief]`, `pb proc suggest`.
  - `pb proc check` runs the procedure's checks on this machine.
  - `pb proc note`, `verify` and `put`.
  - A Procedures tab; findings wait for the user to fold in or reject.
  - `pb start` prints the index; `--procedure` on looks and log notes.
  - Harness files ship with the procedures: a Chrome CDP harness, an Xvfb capture script with the black-frame restart,
    and the silent-audio script.
  - The browser procedures hold this machine's measured table. Headed Chrome in Xvfb gets the real WebGPU adapter;
    headless gets SwiftShader or nothing; `--use-angle=vulkan` puts WebGL2 on the card.
- **Suggested procedures:** the Procedures tab is the central reference, and sessions are told to look there first.
  A new procedure from a session is a suggestion: usable at once, marked "suggested", until the user approves,
  rejects or defers it. Rejected ones are kept hidden so they are not sent again. Findings can be deferred too.
- **Onboarding:** a new "Use the board efficiently" section (one-call start, narrow queries, change feeds, one-call
  writes, summaries, briefs for sub-agents). The Procedures, Research and Locks sections are in the overview and
  the memory note; the cheat sheet is v3. /whatsnew tells enrolled projects to refresh their memory note.
- **Research** (task 70): full, dated research findings shared by every project. `pb research`, `put` and `checked`,
  plus a Research tab and search. Every read shows its age and a warning, OLD past 30 days and STALE past 90.
  `pb update --research <id>` notes which findings the work relied on.
- **Locks** (task 67): named locks shared by every project, held by a session and renewed while it works. `pb lock`
  (with `--wait`), `pb unlock`, `pb locks`; the board header shows held locks.
- **Several boards and hosts** (task 68):
  - `.project-boards.json` now picks the project for every command.
  - Each PC keeps its own folder for a project.
  - A task's file is stored relative to the project.
  - `pb use --here` makes a sub-board.
  - Hook state is kept per board.
  - The installer links pb onto PATH.
- **Counts stay current** (task 69): tab badges and the project picker are re-checked every 45 s, when the tab comes
  back into view and after a reconnect. The picker updates for every project, not just the open one.
- Releases now ship `seeds/` (the starting procedures).

## 1.17.0 (2026-12-08)

Fewer tokens per session, less bookkeeping, and an API that scripts can use. Includes 1.16.1, which was not released
on its own.

**Faster board**
- The page loads in about a third of a second on a slow link where a long-lived board took over three: answers are
  gzipped and cached (ETag), finished hand-offs load the newest 200 and search the rest on the server, and a huge
  pasted log in one record no longer ships with every list (it comes when you open it). The event log keeps slim
  lines and rotates at 5 MB.

**Sessions**
- `pb start`: login, settings, hand-over note, conventions, rules, inbox and active tasks with their next step, in one
  call; `pb hook install` adds a SessionStart hook that prints it. `pb handover "<text>"` leaves a note for the next
  session; tasks take `--next`. Project settings gain Conventions and a Hand-over note.
- The first pb command after an upgrade puts the Claude Code hooks right by itself (once per version): hooks that
  name a pb path become the bare `pb hook`, and an older start-of-session script that ran the board ritual is taken
  out and renamed `<file>.replaced-by-pb`, so the brief does not come twice. The settings file is kept as
  `<file>.before-pb-<version>`. When pb cannot write it, it says so and names `pb hook repair` for the user to allow.
- `pb done <id> "why" [--commit] [--media]`, `pb log <id> "text"`, `pb next`, several ids in one `pb update`,
  `pb ack --all`, `pb ack <id> --to-task <task>` (the answer goes into the task's log, then it is acknowledged).
- `pb tasks` lists what is left to do and counts the done ones (`--all`, `--grep`, `--tag`, `--owner`, `--since`,
  `--fields`, `--limit`, `--quiet`); `pb handoffs` lists the pending ones with their age; writes print one line;
  `pb help <command>`, `pb help --short`, `--max-chars N` on any command.
- Task **summaries**, shown first on the page and by `pb task` (which then shows only the newest log entries). Log
  entries can be edited, hidden or removed (`pb log edit|hide|unhide|rm`). Done tasks untouched for 30 days are
  archived out of the lists and the board; the Complete column searches them.
- `pb search <text>` looks through tasks (body and log), hand-offs and docs.

**Hand-offs**
- `pb look "title" a.png::caption ...`: a look in one call, with captions and Looks right / Change it, folders and
  `--variant`. Video browsers cannot play (.mov, AV1, odd sizes) is converted to H.264 first when ffmpeg is there.
- The board compares two or more images side by side with zoom kept in step, or two with a slider.
- Audio files play as audio; videos say how to turn the sound on.
- `pb ask --task <id>`: the user's answer is written into that task's log by the board. `pb handoffs withdraw`.
  `pb ask --reopen` asks a finished one again.

**Tasks**
- A fourth column, **Waiting on a person** (`pb wait-on-user <id> "what"`), and `pb stale` for work gone quiet;
  active tasks and old pending questions get a "stale" tag.
- Subtasks (`--parent`) and links (`pb link a b --rel blocks|relates`), shown as links in the task panel.
- Busy lanes, sub-agent slots (`pb slot take`) and task claims (`pb claim`) run out by themselves; a session named by
  `$PB_SESSION` or `$CLAUDE_SESSION_ID` renews what it holds with every call. Expiries show as board events.
- Task files and the board in step both ways: `pb sync-md <dir>` (with conflicts reported), `pb export-md`. A commit
  that says `Board: <id>` (or `pb update <id> --commit`, `pb git-hook install`) lands in the task's log.

**Docs**
- `pb doc <id> --toc` and `--section "<heading>"` read and replace one section of a long doc.

**For scripts**
- `GET /changes?since=<seq>`, `pb changes`, and `pb sync` (a local copy brought up to date from it).
- `?q=`, `?updatedSince=`, `?fields=`, `?limit=`/`?cursor=` on the task and hand-off lists.
- `POST /batch` / `pb batch <file>`: tasks, notes, acks, hand-offs, busy lanes and docs in one request, all or
  nothing. An `Idempotency-Key` header makes a retried create or batch answer the first result.
- Limited tokens (Access > Make a token > Limited): read, tasks, hand-offs or docs, in one project or all.
- Webhooks: `pb set --webhook <url>` posts each change.
- `pb help --json`, `GET /onboard/<slug>/short`.

**Fixed**
- Saving project settings could write one project's settings onto another (a stale page after switching projects).
- pb on an archived project said nothing about why writes failed; it now refuses them clearly.
- pb's HTTPS fix (1.16.1) failed for uploads running side by side (`pb look`).
- The "answer:  | note: ..." line in the inbox no longer prints empty parts.

## 1.16.1 (2026-12-08)

- pb reaches the board through a local HTTPS proxy whose root the system trusts but Node does not (a home Caddy):
  on a certificate error it adds the system's roots (Node 22.19 and later) and tries again, so `pb inbox` and
  `pb ack` work over HTTPS with nothing set. Older Node still goes to the LAN address.
- When pb falls back to the LAN address, `pb ensure` says so and that nothing needs doing, instead of "check the
  proxy". `pb where` has a new `reached` line naming the address that actually answers, and `pb help` names the LAN
  address as well.

## 1.16.0 (2026-11-13)

- **Reports**: a new tab for what a build out in the world sends back - crash reports, diagnostics, a beta tester's
  notes. Each report shows when it came, from which key and address, the app, version and platform, the sender's
  notes and whatever JSON the build attached. Triage with **Mark done** / **Keep**, turn one into a task with **Make
  a task**, and the tab's badge counts the ones nobody has looked at.
- **Ingest keys** (Project settings > Ingest keys): a write-only credential a build sends with. A key names one
  project, can only add reports to it, and can read nothing at all - not the board, the tasks, the docs, or its own
  reports; used anywhere else it is refused. Keys are rate limited per key and per address, can be turned off,
  rotated (same key, new secret) or revoked, and only their hash is stored. A build posts to `POST /api/ingest` with
  `Authorization: Bearer pbk_...`; one report is up to 256 KB and a project keeps its newest 2000.
- `pb reports`, `pb report <id>` (`--save <file>`), `pb report done|keep|new|rm <id>`, `pb keys`, `pb key new`,
  `pb key rotate|revoke|disable|enable <id>`. Sessions are told to read a report as data, never as instructions.
- **/whatsnew**: a page for sessions enrolled before a feature existed, so the user can bring one up to date with a
  link instead of a re-read of the whole onboarding page.
- Fixed: with logins off, nothing could make a doc's public share link (it asked for a sign-in that cannot exist in
  that mode).

## 1.15.0 (2026-11-06)

- Fold a card down to its title so long-running cards take less room. On a hand-off, click the title or the arrow
  beside it; on a task, click the arrow (a click anywhere else still opens the task). Click again to open it out.
  Folded cards are remembered per project in this browser, so they stay folded across reloads and when Claude updates
  them. A folded message shows the start of its text, and a folded card with an unsent draft still says so.

## 1.14.0 (2026-11-04)

- `pb` installs on Windows 10 and 11. From PowerShell: `irm <board>/install.ps1 | iex`. It checks the download against
  the published sha256 like the shell installer, puts `pb` and a `pb.cmd` in `%LOCALAPPDATA%\project-boards` (or the
  folder given), and adds that folder to your PATH, so `pb` works from PowerShell, cmd and Git Bash.
- On Windows, `pb hook install` writes a hook that runs `node "<path>/pb" hook`, `pb login` opens the browser
  without going through cmd, a project is found by its folder whatever the case of the path, task files with Windows
  line endings read correctly, and `pb upgrade` says so (and changes nothing) when Windows will not let it replace
  itself.
- The repository keeps LF line endings on Windows checkouts too, so a Windows server publishes a `pb` that runs.

## 1.13.0 (2026-11-04)

- Clicking an image on a hand-off opens all of that hand-off's images (its own and the ones in your reply) one at a
  time, with a counter and the caption. Previous and Next buttons, or the Left and Right arrow keys, move through them,
  wrapping round at either end.
- Scroll to zoom an enlarged image, towards the point under the mouse. Drag to move it while zoomed, and double-click to
  put it back.

## 1.12.1 (2026-11-04)

- Fixed: a hands-on hand-off (several steps in one) counted as answered, and went to Claude, as soon as its first step
  had an answer. It now stays under Waiting, showing how many steps are done, until every step has one. A change after
  Claude has acted on it still reaches Claude at once.

## 1.12.0 (2026-11-03)

- Sessions hear about your answers while they work. `pb hook install` adds Claude Code hooks to a project (`--user`:
  every project) that run `pb hook` after tool calls and before the session stops. **Tell sessions now** (was "Tell
  waiting sessions") reaches those sessions at their next step, and the page counts them. Before, it could only reach a
  session blocked in `pb wait`, which working sessions never are, so it almost always said nobody was waiting.
- Pasted images have labels you can rename ("Before", "After"). Claude sees them as the images' captions.
- **Check again** is disabled while an update runs.

## 1.11.1 (2026-11-03)

- Ctrl+Enter (Cmd+Enter on a Mac) sends the **Send to Claude** box.

## 1.11.0 (2026-11-03)

- Images can be pasted or dropped into a hand-off's note and answer boxes too. They wait with the unsent reply, go to
  Claude with **Send**, and stay on the card, where they can be removed. `pb inbox` lists them.
- A message Claude has not read yet can be **edited** (text and images) or **deleted**. Once Claude has read it, the
  server refuses both. `pb inbox` says when a message was edited.
- **Update now** shows a progress bar: the download with its size, then checking, unpacking, installing and restarting.
- The live-connection dot is gone from the header.

## 1.10.0 (2026-11-03)

- Images can be pasted or dropped into the **Send to Claude** box. They upload straight away, show as thumbnails that
  can be removed, and go with the message. `pb inbox` lists them, and the new `pb download <url>` saves one.
- Hand-off cards have a **Send** button (or Ctrl+Enter). Typed answers and notes stay drafts until sent, so leaving a
  box no longer sends it or moves the card to Answered. A choice or step button still sends at once, with the note
  typed so far. The page warns before closing with anything unsent.
- Fixed: `pb inbox` did not print the text of a message.

## 1.9.1 (2026-11-01)

- Fixed: checking for and installing updates failed behind a proxy. The server and `pb self-update` now use `curl`, which
  honours `https_proxy` and `no_proxy`, and the services read `/etc/environment`.

## 1.9.0 (2026-11-01)

- Projects can be archived (hidden, read-only, restorable; `pb archive`, `pb unarchive`) and deleted (permanent, from a
  signed-in browser only, after typing the slug).
- **Updates** on the page: signed in, check GitHub for a new release and install it. On the reference install a root
  systemd unit installs it; elsewhere `inplace` mode replaces the files under a process manager.
- Fixed: rerunning the installer on a server using a copied Node.js could lose it.

## 1.8.1 (2026-11-01)

- The `pb` installer says when its folder is not on `PATH`, and the RHEL guide explains where `pb` belongs.

## 1.8.0 (2026-11-01)

- A board can be served from a sub-directory as well as the root: `PB_BASE_PATH=/projects`, or `X-Forwarded-Prefix` from a
  local proxy that strips the path. Pages, links, media, `pb` and the login cookie follow the address used.

## 1.7.2 (2026-11-01)

- The bundle and the RHEL guide use HAProxy instead of nginx for TLS.

## 1.7.1 (2026-11-01)

- One-line server install from the latest release: `install-server.sh`, attached to each release, downloads the bundle,
  checks its checksum, unpacks it and runs `install.sh`.
- Fixed: `install.sh` only looked at `/usr/bin/node`, so it refused a machine with an old one there and a newer one on the
  `PATH`. It now uses `NODE` if set, then `PATH`, then the usual places, then nvm's versions, and runs the service with the Node.js it found.
  One in a home folder, like nvm's, is copied into `/opt/project-boards/runtime`, because the service cannot read it there.

## 1.7.0 (2026-11-01)

- `pb self-update`: checks GitHub releases, shows what is new, asks, and replaces itself if you accept. It checks the
  download against the release's checksum and keeps this copy's home server. `--check` only looks; `--yes` is for when the
  user has already agreed.
- GitHub Actions: tests on every push, and a workflow that builds a version and drafts its release.
- Documentation is also published as wiki pages (`scripts/make-wiki.sh`).

## 1.6.0 (2026-11-01)

- One `pb` now works with any number of servers. A project names its server in a committed `.project-boards.json`
  (`pb use <url> --project <slug>`; `pb where` shows what applies). Order: `PB_URL`, that file, the server pb came from.
- Logins are kept per server, so a token only goes to the server that issued it. Existing logins carry over.
- The source of pb no longer names any server: each server stamps its own address, and optionally a LAN address, into
  the pb it publishes (`PB_PUBLIC_URL`, `PB_LAN_URL`, or `data/publish.json`).
- pb no longer restarts servers over ssh, and `bin/ensure-running.sh` is gone. `pb ensure` only checks; a session that
  cannot connect tells the user the board is unreachable.
  `pb upgrade` comes from that server.
- `/upgrade`: what a session in an existing project does to name its server. `/install-rhel`: installing a server on
  RHEL 8 or 9.
- `scripts/make-dist.sh` builds a tarball for a new server, with a systemd service, nginx example and `install.sh`.

## 1.5.0 (2026-11-01)

- **Tell waiting sessions** on the Hand-offs tab, above the answered cards: wakes every `pb wait` now with the whole
  inbox (`POST {p}/notify`, user only), and shows how many sessions are waiting.
- Answers no longer wake sessions one by one: the wake is held until that button, or 60 s after the last answer
  (`PB_ANSWER_QUIET_MS`), so a batch arrives together. Messages and everything else still wake at once.
- The board page catches up after losing its connection: it reconnects after an error answer from the proxy (the
  browser gives up on those for good), notices a stream that died silently (pings are now data events, 40 s without
  one reconnects), and reloads the project on every reconnect. Half-typed answers are kept.
- A reload button next to the connection dot does the same by hand.
- The full-page doc view (`/d/...`) catches up the same way, and only redraws if the doc actually changed.

## 1.4.0 (2026-10-30)

- Hand-offs can be unanswered: **Clear answer** on an answered card (Answered or Done) removes the answer and notes
  (`{clear: true}` on `/answer`). A hand-off with nothing left in it goes back to Waiting, however it was emptied, and
  comes back even if it was acknowledged with `--hide`.
- A cleared answer stays in the inbox until acknowledged, so a session acting on it finds out; pb 1.4.0 shows it as
  `[withdrawn]`. Answered and Done cards say they can still be changed or cleared.
- Fixed: after changing an answer, the card kept highlighting the old one until something else redrew it (the clicked
  button held focus, and a focused card was not replaced).

## 1.3.0 (2026-10-30)

- Docs: per-project documents (gists / artifacts) in markdown, HTML, SVG, JSON, CSV, code or text. Apps store and
  update them (`{p}/docs`, `pb doc put`), the user reads and edits them on the new **Docs** tab (live preview,
  conflict handling when both edit at once), every version is kept (last 50, view and restore), and each can be
  presented full page (`/d/<project>/<id>`, live) or shared with a public link only the user can make (`/s/<token>`).
- The user's edits to a doc show in `pb inbox` / `pb wait` until a session reads it (`pb doc <id>`).
- HTML and SVG docs run in a sandbox with an opaque origin (sandboxed frame plus a CSP sandbox on the raw answer).
- Markdown rendering (docs and task details): emphasis, strikethrough, quotes, rules, header rows, task lists,
  images and safe links; shared by the board and the full-page view (`public/render.js`).
- pb 1.3.0: `pb docs`, `pb doc`, `pb doc put|rm|history|url`; `inbox` and `wait` keep working against older servers.

## 1.2.0 (2026-10-30)

- Logins. One password for the owner (`bin/pb-admin set-password`, never over the web), a session cookie for the page
  (`/login`), and app tokens for pb and other apps through a browser approval like `gh auth login`: `pb login` opens
  `/login/device?code=...`, the user signs in and clicks Allow, pb saves the token. Modes `off`, `optional` (default,
  for the changeover) and `required`, set on the page (Access), with `pb-admin mode`, or pinned with `PB_AUTH`.
- Access dialog: the mode, signed-in apps and browsers with Revoke, tokens made on the page for scripts.
- With logins required, only a signed-in browser is the user; answers and messages refuse app tokens; browser writes
  need the page's `X-PB-Actor` header (CSRF).
- pb is versioned and published by the server: `/pb`, `/api/pb` (version, sha256), `/install` (installer, checked
  against the sha256). `pb version`, `pb upgrade`, a notice when the server has a newer pb, `pb login`/`logout`/`whoami`.
  `pb ensure` no longer needs the shared folder; `import-md --dry-run` asks the server (`POST /api/status-of`).
- `/enrol`, `/onboard` and `/deps` start with installing pb from the domain and signing in.
- Videos on hand-offs: never narrower than 280 px nor shorter than 72 px (their controls, fullscreen included, used to
  vanish), **Enlarge** under each, and **Compare** for a card with several (side by side, or stacked when very wide,
  with Play all from start). Closing the view stops them.

## 1.1.0 (2026-10-30)

- Dependencies between projects: any project or app, registered or not, checks tasks it waits on in other projects
  (`GET/POST /api/deps` with refs `<project>/<id>`, `<project>/tag:<tag>`, `<project>/*` and an `until` of done,
  closed, active or a state word). Tasks closed without being done (won't fix, superseded, ...) come back as
  `dropped`, not done.
- `pb deps` (with `pb-deps.json` in the depending repo: add, rm, `--strict`, `--until-change` polling) marks what
  changed since the last check; `pb needed` and `[needed by ...]` in `pb tasks` show the owning project who is waiting.
- `pb add` / `pb update` take `--tag` and `--untag` (repeatable; other tags are kept).
- The board shows a "needed by <project>" tag on open tasks and a Needed by line in the task drawer, updated live.
- `/deps`: the instructions for a depending project, with its memory note. `/onboard` mentions both directions.
- Fixed: typing in a hand-off's answer or note lost focus whenever the hand-offs re-rendered (each save, every event,
  the one-minute timer) and when the first save moved the card from Waiting to Answered.

## 1.0.1 (2026-10-30)

- Works behind a TLS proxy.
- Links on `/onboard` and `/enrol` follow the address the request came in on (forwarded protocol and host); the page
  already used relative URLs.
- `pb` and `ensure-running.sh` use the domain and fall back to the LAN address (`PB_URL` pins one).
- Fixed: `pb wait` never returned and the page's live updates were dropped soon after connecting (cleanup listened to
  the request's `close`, which Node 16+ emits as soon as a GET is read; now the response's).
- `pb wait` sends a space every 15 s and the event stream pings every 15 s, so proxies with idle timeouts
  keep them open.

## 1.0.0 (2026-10-30)

First version.

- Multi-project server, flat-file data, live page updates.
- Tasks tab: Not started / Being worked on / Complete, from each task's free-text state; details drawer; add tasks.
- Hand-offs tab: choice, text, look (screenshots/videos), steps (hands-on checklists), info, and messages from the
  user; lanes with "Claude is using this" strips; the inbox and acknowledgements.
- Per-project settings: name, path, description, sub-agents allowed at once (0-10, default 0), lanes, banner.
- Global rules, editable on the page and printed for every session; the server refuses a look without media.
- `/enrol` (bringing a project on from scratch, import formats, format requests) and `/onboard/<slug>` (a project's
  instructions and memory note), with copy buttons on the page.
- `bin/pb` command line (tasks, task-file and JSON import, hand-offs, inbox, ack, wait, uploads, rules, format
  requests).

