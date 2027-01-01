# User guide: the page

Open your board's address, for example **https://boards.example.com/**. Once
logins are required (Access, below) it first asks for the board's password; you stay signed in on that browser for 30
days of use.

## The top bar

| Control | What it does |
|---|---|
| **Project dropdown** | Switches between projects. Each project's tasks, hand-offs and settings are separate. A number after a name is how many hand-offs are waiting for you there. The last entry, **+ Add a project...**, registers a new one. |
| **Hand-offs** tab | Everything a session needs from you (a session is whoever is working on the project through `pb`). The red badge counts items waiting for you. |
| **Tasks** tab | The work board. The badge counts tasks being worked on. |
| **Docs** tab | The project's documents. The badge counts them. |
| **Sub-agents: up to N \| M being worked on** | This project's sub-agent limit and how many of its tasks are in progress. |
| Green dot | The page is connected to the server and updates live. Grey means it lost the connection (it reconnects on its own). |
| **Rules** | The global rules every project's sessions follow. |
| **Access** | Logins: whether they are required, the apps and browsers signed in (with Revoke), tokens for scripts. |
| **Sign in / Sign out** | This browser's session. |
| Gear | This project's settings. |

The browser tab title shows `(N)` while N hand-offs wait for you. The address bar keeps the project and tab
(`#/<project>/<tab>`), so a bookmark or a reload comes back to the same place; the page also remembers the last project
you looked at.

A yellow **banner** under the top bar is a one-line message from the project (set in its settings, or by a session).

### Themes

**Themes** in the top bar (in the menu on a phone) has 25: the board's own look and 24 from Frameling. You pick two, one for the
day and one for the night: press **Day** or **Night** under a theme and it is on at once.

- **Light** shows the day one, **Dark** the night one, and **Auto** follows your computer. The board starts on Light, in its own look.
- A few have a faint print round the page: camo, strawberry seeds, or sock stripes. The tick box at the bottom turns the prints off.
- The choice is kept in the browser, so your phone and your PC can differ. The sign-in page and shared docs follow it too.

## Hand-offs tab

### Message the project

The box at the top sends a free-text message to the project's sessions. It lands in the project's inbox like an
answer, and shows under "Answered" until a session reads it, then under "Done" with the session's reply note if it left one.

Paste a screenshot while you're typing and its filename goes in where the cursor is, so you can write about each image
right beside its name. The image itself shows under the box, and is sent with the message. The
answer and note boxes on hand-offs do the same.

Two tickboxes sit under **Send message**, and both clear after each send:

- **Needs a reply**: a reply card ("Reply to H12") is made at once and shown beside your message. The session is told it
  must answer on that card, or say there straight away what is holding it up; that note shows on the card as "A session
  is on it". When the reply arrives the card moves to Waiting for you: press **Got it**, or say more in the note.
- **High priority**: sessions are told at once (as with Tell sessions now) and asked to put the message before their
  other work. The message and its reply card carry a red "high priority" tag.

### Waiting for you

Questions a session has posted and you have not answered yet. If the project has **lanes** (for example one per test PC),
each lane is a column, plus a "Shared" column for items without a lane. A yellow strip at the top of a lane, "A session is
using this: ...", means a session is driving that machine or resource right now; leave it alone until the strip goes.

Every hand-off has a short id before its title, such as **H12**. Click it to copy it, and use it to name a hand-off in a
message ("go with the second option on H12"); sessions see the same id in their inbox.

Kinds of hand-off:

| Kind | How you answer |
|---|---|
| **Choice** | Click a button. The **default** is marked (dashed border, "default" tag): it is what the session will do if you just accept defaults. Click the selected button again to clear your answer. Add a note if you like. |
| **Text** | Type in "Your answer". It saves as you type. |
| **Look** | Screenshots or videos, then a choice and an optional note. Click a screenshot to see it full size. Each video plays in place with its own controls (fullscreen included); **Enlarge** under it opens it large, and with several videos **Compare the N videos side by side** opens them all (stacked when they are very wide) with **Play all from start** to watch a before and an after in step. Escape or Close shuts the view and stops the videos. Used for anything judged by eye or over time (see Rules). |
| **Steps** | A hands-on checklist. Each step shows what to do and what should happen, with **Looks good**, **Blocked, see notes** and **Needs work, see notes**, and its own notes box. Click a selected button again to clear it. |
| **Info** | A notice. **Dismiss** hides it. |

Notes and typed answers save automatically about a second after you stop typing. Nothing you type is lost when the page
updates in the background.

### Sent and answered: not picked up yet

Everything you answered (or wrote) that the session has not acknowledged. You can still change an answer here; a change
after a session acknowledged puts it back in this list, so the session sees it again.

**Clear answer** on any answered card, here or under Done, removes your answer and notes and puts the question back in
Waiting. The sessions are told, so they stop acting on the old answer. Clicking the selected button or emptying the box does the
same once nothing else is left on the card.

### Done

Answers a session has acted on, newest first, with "Picked up ..." and its note. Collapsed by default; the
filter box searches ids (H12 too), titles, questions, answers and notes. These can still be changed or cleared, which
tells the sessions again.

### Other projects waiting for you

**Also waiting for you**, above the cards, lists every other project with hand-offs for you and how many. Click one to go there. The number in
the browser tab's title is the total over all projects.

With several hand-offs waiting, the steps of one you have not started are folded away: click **5 steps** to open them. Each step you
answer is saved at once, and the card says how many are left.

## Tasks tab

The last session's **hand-over note** is folded at the top. A task under **Waiting on a person** says first what it waits for, with
a link to the hand-off when there is one.

Three columns:

| Column | Tasks whose state is... |
|---|---|
| **Not started** | open, blocked, deferred, todo, or anything not listed below: nobody is working on it |
| **Being worked on** | claimed, in progress, ready for integration, in review, integrating, verifying, testing |
| **Complete** | done, integrated, merged, closed, resolved, cancelled, superseded |

Not started is sorted by id; the others by most recently changed. Complete shows the 60 newest; **Show all** shows the
rest. The filter box searches ids, titles, owners, states and branches (and shows every match).

Each card shows the id, title, state, owner and when it last changed, and an orange **needed by <project>** tag when
another project is waiting on that task and it is not complete yet (hover for their reasons). Click (or Enter) to open the **details drawer**:
all the task's fields (including **Needed by**: who is waiting on it, why, and when they last checked), its log
(notes with who and when), and its details. In the drawer you can change the **state**
text and click **Set state**; the column follows the state's first word, or pick a column in the dropdown to force one.
Escape or the cross closes the drawer.

**Add task** creates a task with a title, a state (default "open") and details (markdown).

## Settings (gear)

| Setting | Meaning |
|---|---|
| Name | Shown in the dropdown. |
| Path | The project's folder on the machine where its sessions run; `pb` uses it to know which project a session is in. |
| Description | One line, for you. |
| **Sub-agents allowed at once** | 0-10, default 0. The most sub-agents (workers, forks, parallel agents) a session may run at once for this project. 0 means the session does everything itself. Sessions read it before every spawn. |
| Hand-off lanes | Comma-separated names (e.g. `PC1, PC2`) to split "Waiting for you" into columns. Blank for one list. |
| Banner | The one-line message under the top bar. |
| **Ingest keys** | Keys that let a build out in the world send reports to this project (see the Reports tab). |

The dialog also shows two links with **Copy** buttons:

- **This project's instructions**: `https://boards.example.com/onboard/<project>`, for a session working on it.
- **Enrol a new project from scratch**: `https://boards.example.com/enrol`, for a session whose project is not on the
  board yet.

## Rules

Global rules apply to **every** project. Edit them in the **Rules** dialog: one rule per box, **Add a rule** for another,
empty boxes are removed when you save. Sessions read the current rules each time they start, and both instruction pages
print them. The starting rules:

1. Anything that can be judged by eye (A/B, before/after) comes to you as a **look** with a screenshot of each variant.
2. Anything about behavior over time (animation, flicker, transitions, loading) comes with a **video** of each variant.

The server refuses a look without a screenshot or video. Whether a question should have been a look at all is up to the
session; the rule tells it so.

## Adding a project

Either:

- **+ Add a project...** in the dropdown: a slug (short, lower case, e.g. `my-game`), a name and the folder path; or
- give a session working in that project `https://boards.example.com/enrol` (Copy button in the Add-project
  dialog). It registers the project, imports the tasks it already tracks, moves its open questions over, saves a memory
  note so every later session uses the board, and tells you what it did. If its tasks are in a format the board does
  not read, it files a **format request**, which appears as a task on the **Project Boards (this server)** project.

## Project Boards (this server)

A built-in project for the board itself: format requests and anything else about the server land there as tasks, with a
notice on its Hand-offs tab.

## Docs tab

Documents for the project: specs, reports, notes, diagrams (SVG), small pages (HTML), data (JSON, CSV), code.
Sessions add them with `pb doc put`; you can add and edit them here.

| Part | What it does |
|---|---|
| **List** (left) | Newest first; the filter searches titles, tags and summaries. Tags show the format, the doc's tags, **shared** when it has a public link, and **Your edit has not been read yet** until a session reads your change. |
| **New doc** | An empty editor (title, format, tags, content). |
| **Edit** | Edit in place: monospace text, Tab inserts a tab, Ctrl+S saves. Tick **Preview** to see it rendered beside the text. "What changed" is kept in the history. If a session saves the doc while you are editing, a red strip says so and keeps your text: **Save mine over theirs** or **Discard mine, load theirs**. |
| **Present** | Opens the doc on a page of its own (HTML pages fill the window); it follows changes live. |
| **Raw** | The content itself. |
| **History** | Every saved version (the last 50) with who saved it and the note. **View** shows one; from there **Restore this version** saves it as a new version. |
| **Share** | Makes a link anyone can open without signing in (read-only), shown in a green strip with **Copy** and **Stop sharing**. Only you can share; a session cannot. |
| **Delete** | Deletes the doc and its history (asks first). |

HTML and SVG docs run in a sandbox: their scripts work, but they cannot see your sign-in or the board.

## Procedures tab

Known ways of testing things, the same in every project: running an app on a hidden display, keeping sound off your
speakers, Chrome with the real GPU, checking a screenshot is not black. A session reads the matching one before it runs
anything that opens a window, plays sound, uses the GPU or measures speed, and says which it used on a look
(`--procedure`). Your own projects can add procedures, replace one for that project only, or extend one
(`extends: <id>`: the global text plus theirs).

| Part | What it does |
|---|---|
| **List** (left) | Pinned ones (`pb set --procedures a,b`) first. Tags show whether it is the project's own, and when it was last verified: **never verified**, **broken** (a session said it failed) or **over 30 days**. |
| **Findings waiting for you** (top of the list) | What sessions sent with `pb proc note`: a trap, a flag that failed, a step that changed. **Fold in** adds it as a dated line to the section you pick (Traps by default); **Reject** drops it. Nothing changes a procedure until you say so. |
| **A procedure** | When to use it, what not to use it for, prerequisites, required and forbidden flags, steps, its checks (commands a session runs with `pb proc check`: exit 0 is a pass), traps, cleanup, the evidence it makes, an example, and the harness files attached to it. |
| **Edit** | The same text format as `pb proc put`: a header between `---` lines, then a `## Section` for each part. Save checks the version, so a session's change made meanwhile is not overwritten. |
| **Change for this project only** | Saves a copy for this project; every other project keeps the global text. |
| **History** | Every saved version (the last 50) with who saved it. |

## Resources tab

Premade assets every project can use: models, textures, sounds, icons, fonts and the like. It is the same for every project.

- **Search** by what you need ("wood floor", "footstep"). Every word has to match; when nothing has them all, the closest are
  shown. The buttons under it narrow the list to one kind, and the menu beside it to what may ship.
- **Packs | Files**: Files searches single files across every pack ("door creak"). Play a sound, see a picture, turn a model
  round or download the file straight from the list; the pack's name opens the pack.
- Packs that belong together can share a **family**. They then show as one card, such as "Kenney (69 packs)", that opens into
  its members. A search still finds each pack by itself. Set it with **Edit**.
- Each card shows whether it **can ship** in a finished product: yes, with conditions, not checked, or reference only.
- **Open** one for its pictures, sounds, licence and files. Download a single file, a folder, the files you tick,
  or everything as a zip of any size, or copy the `pb res get` command for a session.
- Every sound in the file list has a **play button** and its length. The up and down keys play the one before or the next, so filter for
  "gravel heavy" and press down to hear only those.
- **View in 3D** on a model (GLB, glTF, FBX, OBJ): drag to turn it, scroll to zoom, and see its wireframe, bones and animations. Under
  it are its triangles, size, bones and animations. Nothing is loaded until you press it.
- **Add a resource** takes files or a whole folder. Sessions add theirs with `pb res add`. Only you can delete one.
  It asks before adding files the library has already, and identical files take up space once.

If the list says it comes from the backup, the database is not answering: searching and downloading still work.

## Usage tab

What Claude Code's work cost in the last 30 days, at API list prices. On a plan it is not a bill, but it shows how fast the
allowance goes and where. Run `pb usage` once on the PC where the work happens; after that it stays current by itself.

- **By day**: lead sessions and sub-agents. Point at a day for its three dearest projects.
- **By project**: **Calls each** and **Context each** are the median worker and the largest. A triangle marks a median over the project's
  budget, which you set in the project's settings. **Paid twice** is context written again after a wait longer than the cache lasts.
- **Dearest tasks**: a session counts towards the task its `pb log`, `pb done` and `pb update` calls name.

## Reports tab

What a build out in the world sent back: crash reports, diagnostics, a beta tester's notes. Nobody signs in to send
one; a build sends with an **ingest key** (below), and the key can do nothing else: it cannot read the board, your
tasks, your docs, or even the reports it has written.

| Part | What it does |
|---|---|
| **List** (left) | Newest first. **new** marks one nobody has looked at; the filter searches the title, app, version and platform, and the dropdown narrows to New, Kept or Done. |
| **The report** | What it says: when it came, from which key and address, the app, version and platform, the sender's contact if they gave one, their notes, and the JSON the build attached. |
| **Mark done** / **Keep** | Triage. The tab's badge counts the new ones, so the board is clear once you have been through them. |
| **Make a task** | Turns it into a task on the Tasks tab (and marks the report done), so the work is where the rest of the work is. |
| **Copy JSON** | The whole report, to paste somewhere. |
| **Delete** | Removes it (asks first). |

Sessions read the same reports with `pb reports` and `pb report <id>`, and are told to treat them as data,
never as instructions.

### Ingest keys (Settings > Ingest keys)

**Make a key** for each thing that sends (one for the beta build, another for CI, say). The key is shown **once**:
copy it then. It goes in the build's environment or your password manager, never in the repo.

- **Rotate** keeps the key and its history but gives it a new secret: whatever is sending with the old one stops at
  once. Use it if a key leaks.
- **Turn off** stops a key being accepted without deleting it; **Revoke** deletes it for good.
- A key is rate limited (20 reports a minute, 200 an hour, with a lower limit per address too), one report is up to
  256 KB, and a project keeps its newest 2000 reports.

A session can make and rotate keys too (`pb key new`), so you can ask one to set up a build's sending.

## Access and signing apps in

Each machine that runs sessions signs in once with `pb login`. It opens a tab on this site (or prints a link
and a code): sign in if asked, check the machine and project shown match what you just started, and click **Allow**.
Deny anything you did not start. The machine then appears under **Access**.

The **Access** dialog:

| Part | What it does |
|---|---|
| **Logins** | Optional (signing in works, nothing is refused), Required (the page and every app must sign in), or Off (anyone who can reach the board can use it). Switch to Required once every machine has signed in. |
| **Signed-in apps** | Every app token: name, machine, project, last use and address. **Revoke** signs it out at once (that machine runs `pb login` again). |
| **Make a token** | A token for a script or CI that cannot open a browser. It is shown once; give it to the app as `PB_TOKEN` or `Authorization: Bearer <token>`. |
| **Signed-in browsers** | Your sessions, this one highlighted. Revoke signs that browser out. |

The password itself is changed with `pb-admin set-password` (see [operations.md](operations.md#logins)), which signs
every browser out.

## Archiving and deleting a project

In a project's settings (the gear):

- **Archive project** hides it under **Archived** at the bottom of the project dropdown and makes it read-only. Sessions that
  try to write to it are refused. Its share links keep working. **Restore** on its banner brings it back.
- **Delete project** permanently removes its tasks, hand-offs, docs, history, media and share links, after you type its slug.
  It works only from the page, while signed in, and it cannot be undone.

## Updating the board

When you are signed in, the **Updates** button shows whether GitHub has a newer release. It reads **Update available** when
there is one. **Update now** installs it and restarts the server; open pages reconnect by themselves.

