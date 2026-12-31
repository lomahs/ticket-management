# Team Tracker

Jira companion for a BA team: My Work, Function Matrix, Anken Overview, Planning (Gantt + capacity), Onboarding, Effort
(timesheet + analysis), Team Calendar (leave, holidays), and Settings. It implements the claude.ai/design project
"Team Tracker" (`Team Tracker.dc.html`) on the Atlassian design-system tokens.

```
backend/   Java 25 · Spring Boot 3 · JdbcClient/SQLite · Flyway · layered (domain → application → adapters → config)
frontend/  React · Vite · TypeScript · TanStack Router/Query · feature-sliced, typed client generated from OpenAPI
scripts/   setup.sh · demo.sh · dev.sh · prod.sh · check.sh (and a .ps1 of each for Windows)
```

## Quick start

```bash
scripts/demo.sh          # demo data on http://localhost:8000 — same code as the real app, simulated Jira
scripts/dev.sh           # development: API :8000 + Vite :5173, demo profile
scripts/dev.sh jira      # development against real Jira (set it up in Settings → Jira); sign in as breakglass / admin
scripts/prod.sh          # production build against real Jira on http://localhost:8000 (same database as dev.sh jira)
scripts/check.sh         # every automated check; add --e2e for the Playwright suite
```

`scripts/setup.sh` (run by the others) checks for a JDK 25 and installs `frontend/node_modules`; Maven comes with the
backend's wrapper (`backend/mvnw`). The original mock-data build is tagged: `git checkout ui-mock-v0 && scripts/demo.sh`.

On Windows, run the PowerShell version of each script (same options, PowerShell style):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\demo.ps1            # -Port 8100 for another port
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1             # or: scripts\dev.ps1 jira
powershell -ExecutionPolicy Bypass -File scripts\prod.ps1            # -Port 8100 for another port
powershell -ExecutionPolicy Bypass -File scripts\check.ps1           # -E2E for the Playwright suite
```

## Modes

| Spring profile | Jira | Writes | "Today" | Database |
|---|---|---|---|---|
| `demo` | simulated site with the design's data | admins, reviewed and logged; Planning push too | 2026-10-07 | `.tmp/demo/tracker.db` and the simulated site, kept between starts (`scripts/demo.sh --reset` starts over) |
| none (default) | your Jira Cloud site | admins, reviewed and logged (ticket panel, new functions); Planning push stays off | real date (Asia/Ho_Chi_Minh) | `backend/data/tracker.db` |

Other settings (environment variables): `SPRING_DATASOURCE_URL` (JDBC URL), `TRACKER_TODAY` (pin the date),
`TRACKER_SECRET_KEY` (key that encrypts the stored Jira token; otherwise `backend/data/secret.key` is created),
`TRACKER_STATIC_DIR` (built frontend to serve), `PORT`. See `backend/README.md`.

### Connecting a real Jira site (phase 1: read)

1. `scripts/dev.sh jira`, open Settings → Jira, enter the site URL, the service account e-mail and an
   [API token](https://id.atlassian.com/manage-profile/security/api-tokens), **Test connection**, **Save**.
2. Add the epics to track. Each epic is an anken; its children are Tasks (a fixed set under every epic), whose
   sub-tasks are the work items.
3. Field mapping: the custom field ids for Planned Start / Planned End and the effort field; **Check** against a ticket.
4. Phases & tasks: the phases in project order, and one row per Task of the fixed set — the Task name (matched against
   the Task Summary, ignoring case; `*` matches any text), its phase, the prefix its sub-tasks use (`{sub_phase_prefix}`), and
   whether its sub-tasks follow the 5-step review workflow (turn it off for Q&A, Work Request, Change Request…). The
   "Tasks in Jira" table shows how the synced Tasks are classified before you save. A Task no row matches takes its
   phase from a leading `[Phase]` in its Summary. Functions are grouped per Task, so the Function Matrix shows one Task
   at a time.
5. Name rules, two patterns. **Phase** is the Task pattern, default `[{anken_prefix}][{os_task}] {sub_phase}`: Onboarding
   names the Tasks it creates by it, and Estimation lists the Tasks that match it. **Sub-task** is the Sub-task pattern,
   how sub-task Summaries encode the function and the step, default `[{anken_prefix}][{os_task}][{sub_phase_prefix}]_{function}_{step?}`,
   with the step aliases (`Create`, `BALReview`, `FixCommentBAL`, `JMReview`, `FixCommentJM`…). `{os_task}` is
   `LocalTask`; `{sub_phase}` is the template Task's name without its leading `[...]` and `*`; `{sub_phase_prefix}` is the
   template Task's prefix; `{anken_prefix}` is the one entered at Onboarding, else read from the parent Task's Summary by the
   Task pattern; `{anken_name}` is the epic's title. The function name identifies the function; the first alias of each step
   is used when the tracker creates sub-tasks. The preview shows how many synced sub-tasks match.

   Steps 4 and 5 are set per anken: pick the anken in the **Settings for** picker at the top of each page. The picker only
   affects Settings; it does not change the sidebar anken switcher. **Default for new anken** is the template: it is
   copied into every new epic you add (re-adding an epic you removed restores its earlier settings; use **Copy from…**
   Default to reset it), and at start-up into every tracked epic that has no settings yet (so an upgrade
   starts each anken from the current settings). **Copy from…** copies the phases & tasks and the name rules of the
   Default or of another anken into the selected one. Saving or copying reclassifies cached Tasks and sub-tasks immediately.
   Invalid saves leave the current settings intact.
6. Status mapping (after the first sync): which Jira statuses count as NYS / WIP / Resolved / Closed.
7. Members appear as they are seen on issues; give them a role (BA / BAL / JM) and country.

The API syncs on the chosen interval and from the Sync button: it reads the issues updated since the last sync and those
whose parent in Jira is not the stored one. **Full sync** in Settings → Jira reads every issue again and removes those no
longer in Jira. Adding an epic validates its key and imports just
that epic in the background. Removing it clears its cached Jira data. Changing field IDs or status mappings starts
a background full sync. The top bar shows progress and screens refresh when the sync finishes. An idle browser
picks up syncs started elsewhere on its next metadata refresh.

The Jira token is stored encrypted and never returned by the API.

## Sign-in and access

Everyone signs in with their company (LDAP / Active Directory) account. The identity is the account's `mail`
attribute, lowercased, matched to the member's e-mail. Passwords are never stored or logged. A person with no access
yet lands on a page where they can send an access request; an admin approves it (and picks a role) or rejects it in
**Users**. Sessions live in the server's memory (HttpOnly cookie, idle timeout 8 hours), so **a restart signs everyone out**.

| Variable | Meaning |
|---|---|
| `SPRING_LDAP_URLS` | directory URL, e.g. `ldaps://ad.company.local:636` |
| `SPRING_LDAP_BASE` | search base, e.g. `dc=company,dc=local` |
| `SPRING_LDAP_USERNAME` / `SPRING_LDAP_PASSWORD` | bind account that searches for the user |
| `TRACKER_LDAP_USER_FILTER` | filter for the typed username, `{0}` is the username (default `(\|(uid={0})(sAMAccountName={0})(mail={0}))`) |
| `TRACKER_LDAP_MAIL_ATTRIBUTE` / `TRACKER_LDAP_NAME_ATTRIBUTE` | attributes with the e-mail and the display name (default `mail`, `displayName`) |
| `TRACKER_LDAP_AD_DOMAIN` | Active Directory **without** a bind account: see below |
| `TRACKER_ADMINS` | comma-separated e-mails of the bootstrap admins: always admin and active |
| `TRACKER_BREAKGLASS_PASSWORD_HASH` | bcrypt hash of an emergency password for the user `breakglass`; **off unless set** (`scripts/dev.sh jira` alone defaults it to the password `admin`) |

Active Directory example:

```bash
SPRING_LDAP_URLS=ldaps://ad.company.local:636
SPRING_LDAP_BASE=dc=company,dc=local
SPRING_LDAP_USERNAME='cn=svc-tracker,ou=service,dc=company,dc=local'
SPRING_LDAP_PASSWORD=...
TRACKER_LDAP_USER_FILTER='(sAMAccountName={0})'
TRACKER_ADMINS=lead@company.com
```

Active Directory without a bind account: the app binds as `username@company.local` (the user principal name; a
username typed with `@company.local` is kept as it is) and reads the user's own entry, found by `userPrincipalName`, over
the user's connection. `SPRING_LDAP_USERNAME`, `SPRING_LDAP_PASSWORD` and `TRACKER_LDAP_USER_FILTER` are then not used.
`SPRING_LDAP_BASE` is optional: unset, it comes from the domain (`dc=company,dc=local`). Set it when the principal name
suffix is not the directory's domain.

```bash
SPRING_LDAP_URLS=ldaps://ad.company.local:636
TRACKER_LDAP_AD_DOMAIN=company.local
TRACKER_ADMINS=lead@company.com
```

Make the break-glass hash with `htpasswd -bnBC 12 "" 'the-password' | tr -d ':\n'` and pass the output as
`TRACKER_BREAKGLASS_PASSWORD_HASH` (quote it: it contains `$`). The server does not start when the value is set but is
not a bcrypt hash.

**Anken access:** an anken (a Jira epic) is visible to the people who are its members. Memberships are seeded once,
at the first start of this version, from who had already worked on each epic's sub-tasks in whatever was synced at
that time; the seed never runs again. After that the PM, PIM or an admin manages them in the **Members** panel of the
anken detail page, which also lists people working there who are not members, with *Add to anken*. An epic added in
Settings → Jira after the first start begins with **no members**: its BAs and BALs see nothing of it until a PM or PIM
adds them. Each user has an **Anken scope** (admins set it in **Users**; an admin always sees every anken): *default*
(PM and PIM see every tracked anken, others see the ones they belong to), *all*, or *members* (only the ones they
belong to). Every screen and API call is limited to the visible anken, and an anken that is hidden answers 404 like one
that is not tracked. The sidebar switcher ("All my anken" or one anken) narrows every screen and is remembered per
browser until sign-out; `?anken=` in the URL wins. Everyone always sees their own My Work and their own leave. The Team
Calendar has a row for each member of the visible anken, so a PM or PIM who is a member of no anken has a row only on
their own calendar, and nobody else sees their leave: add them to their anken. **Users → Merge…** joins a duplicate
member into another one (two members with different Jira accounts are two people and cannot be merged).

**Allocation:** how many hours a day a member gives each anken. The PM, PIM or an admin sets it in the **Allocation…**
dialog of the Members panel: pick a *From* date and the hours for each anken, and Save adds a step to the history; saving
again on the same *From* date replaces that step. The fields start from the hours in force on the *From* date, the history
marks the step in force today *current* and later ones *scheduled*, and a blank field is not saved (that anken keeps no
allocation). The latest step on or before a day gives the hours for that day; 0 means off that anken from then on. The total
over all anken may not exceed the working hours per day (Settings → Hours), on the *From* date and on every later date
where a step takes effect, or the save is refused. Allocations count only on tracked anken the member belongs to: rows of an
anken they leave stay in the history and count again if they are added back. A day's allocation follows the calendar: leave and holidays give 0 and
a half-day leave gives half. The **Timesheet** compares each day's logged hours with the working hours of the day (see
`docs/rules.md` › Timesheet: over and under working hours). **Capacity**
in Planning is the sum of the allocation per week; a member with none shows *no allocation*, and a 0h allocation with planned
work is over capacity. The demo seeds allocations from 2026-09-01 (`an` 5h PAY-1100 and 3h PAY-1300, the others 8h on the anken
with most of their open sub-tasks).

**Onboarding a new anken** (Onboarding, admins only) takes an anken from its epic to its master schedule in five steps, each
saved so the PIM can stop and resume: 1 look the epic up in Jira and wait for its initial import; 2 Setting Phase: create the missing template
Tasks, named by the Task pattern with the anken prefix (a name its template would not recognise is flagged); 3 the estimation,
each row under a Task of the epic that matches the Task pattern (its phase and subphase are the Task's; the import file has
the columns Task (a Jira key), Function, Steps, Effort (h)); 4 the members and their
hours a day on the anken (allocations from today); 5 the master schedule from one Start date, each phase starting the
working day after the previous one ends, with a Gantt by phase, then Finish onboarding, which opens the anken's Planning →
Detail plan (the detail plan is Planning's alone). The
overview lists the ankens in progress at the furthest step reached; Discard drops the progress and the rows not in Jira,
and the epic stays tracked.

An anken whose epic does not exist yet starts from its name instead (step 1 → "No, not yet"). It is saved under a draft key
(`draft-1`, never a Jira key), shows in Onboarding and, for admins, in the anken switcher under "Draft · no epic" (screens of
Jira data say it has no epic yet; Planning → Master schedule and Detail plan plan it), and is planned the same way: its Tasks are the template's, named with
the anken prefix; its members' hours are weighed against their other anken but never count on them. Settings cannot pick a
draft, so its own Phases & tasks are set in Setting Phase (the default for new anken until saved; a template Task that
estimation rows are under cannot be dropped). Creating Tasks, pushing and Finish onboarding wait for the epic: Link epic (step 1) tracks
it and moves everything under it, its Phases & tasks included (replacing the epic's own, if it saved any), and the estimation
rows take the Tasks created in Setting Phase.

**Building a plan** (Onboarding steps 3 and 5; Planning → Master schedule and Detail plan; admins
write, Planning readers look). The estimation of an anken has one row per function (Create effort, 3 or 5 steps) or per
ticket without steps (its effort). Settings → Step weights (per anken or the default) gives each step its weight
(× Create), its **PIC** (who Jira assigns the sub-task to at push: the function's BA or BAL) and its **effort shares**
(the percent of its planned hours the function's BA and BAL carry; by default Create 100 % BA, BAL Review 100 % BAL, the
Fix comment steps 70 % BA / 30 % BAL, JM Review nobody). The shares are the planned-effort rule of the whole app: Effort,
Capacity (Effort and Planning), budgets and the master schedule; logged hours still count for their author. A phase's BA effort
is Σ each step's hours × its BA share, plus the tickets. The master schedule gives each phase its members and Start; its
End is the later of the day the allocations of the members other than BALs use up the BA effort, and the day the longest
function's reviews end after the Creates (one working day per step). Every save is a version, the first being the
baseline; in Planning each phase has its own Start, so phases may overlap. The detail plan lists one line
per sub-task (named by Settings → Name rules) with Phase, Effort, the function's BA and BAL (each with the hours they
carry), its JM, Plan start and Plan end. Auto allocate or the admin picks the people; Effort and the dates can be set by
hand (kept by Auto allocate), a step can be removed and restored, and Add function / Add task write new rows to the
estimation. Each member's day is filled up to their allocation from the phase's Start, steps one after the other; a step
with dates set by hand spreads its hours between them; JM Review lasts its hours over the working hours of a day. A
section shows each member's planned / allocated hours per day. A member of the anken over their budget in a phase
(allocation × the phase's days in the master schedule, against the planned hours and their sub-tasks of the phase in Jira
that are not Closed) blocks the push; the plan shows a matrix of what the member is allocated to on each anken. A day
planned above a member's allocation is only a warning: the push asks to confirm it. The push
creates the sub-tasks under each row's Task through the reviewed batch, assigned and reported by Settings › Step weights
(by default the PIM reports Create and BAL Review, the BAL the others).

On Planning → Detail plan the lines show planning figures only (`docs/glossary.md`): Plan Estimation (the Original
Estimate), Planned and Not yet plan, red while the hours do not add up. Save version there needs the plan in Jira and up to
date with it; the first such version is the anken's **Baseline plan**, drawn as a third line on Effort → Burndown
(`docs/rules.md`). The sync keeps Original Estimate changes from Jira's changelog (after a full sync); an approved change
counts on the burndown from the first day.

**Schedule state:** the Anken Overview judges every sub-task on its own planned dates. *Start* is early, late or on time (a
sub-task not started is *late start* only after its planned start day, and one without a recorded start date but past
Not Yet Started counts as started on time), or *not due* / *no plan*. *Finish* is early, late or on time once Resolved
or Closed (a finished sub-task is never late), *overdue* while open past its planned end, or *open*. *Effort* compares
the hours logged with the plan to date: *under burn*, *over burn* or *on plan*, with the tolerance set in Settings →
Alerts → "Effort deviation (hours)" (default 1h). *Overdue* is the one late rule: My Work, Q&A, the matrix and the
ticket panel use it, and Planning's bar shows overdue or late finish; Planning's function panel compares the actual span
with a pending plan edit. Each anken card shows its state (done, late, not started, early, on
track), effort against plan and an "Overdue n" link; each phase row shows plan to date, actual and chips that count
late/early starts and finishes. A count opens the list of those sub-tasks (`/anken/{epic}/tickets?label=&phase=`), and
a row opens the ticket panel with its Schedule section.

**HTTPS or a reverse proxy:** set `server.servlet.session.cookie.secure=true` (`SERVER_SERVLET_SESSION_COOKIE_SECURE=true`)
and `server.forward-headers-strategy=native` (or `framework`; `SERVER_FORWARD_HEADERS_STRATEGY`). The login throttle (5
failures for one username within 15 minutes lock it for 15 minutes) counts per username and client address; behind a
proxy without forwarded headers every client shares the proxy's address.

**Demo profile:** an embedded LDAP server with `minh` (BAL, admin), `an`, `binh`, `chi` and `dung` (BA, active:
read-only on every feature except Members; `an` belongs to PAY-1100 and PAY-1300 only, to show the separation), `lan`
(no access yet: use her to try the request flow) and `khach` (a visitor without access). The password is `demo` for all
of them.

**Upgrading an existing install:** set `TRACKER_ADMINS` before you deploy this version, so someone can approve the
others. Everyone else starts without access and must request it (or be activated in **Users** by an admin). Members
that had the old Admin flag become real admins once they are activated. When nobody can approve requests (no
`TRACKER_ADMINS`, no break-glass and no active admin), the server logs a warning at start-up.

**Who sees and changes what** (the role defaults; an admin can override each feature per person, and admins can do everything):

| Role | Every feature except Members | Members |
|---|---|---|
| PM, PIM | read and write | read and write |
| BAL, BA, or no role | read only | none |

Testing is the exception: only a PIM (and admins) writes it, a PM reads it, and an override cannot give write to another role.

In this phase every active user sees every anken.

## Testing (test case files)

The **Testing** tab tracks the Excel test case files of each anken, as the `test-management` app did. Each anken has its
own folder of `.xlsx` files on the machine that runs Team Tracker (the admin's or the PIM's): **Browse** opens that
machine's folder dialog (macOS and Windows; elsewhere, type the path).

**Manage scope** in Tool defaults to on per anken. Turn it off to use rows with a filled No. and group uploaded cases under All immediately. Load again before workbook actions.

1. **Tool › Load** reads every workbook in the folder and its subfolders and shows what changed; nothing is sent yet.
2. **Create TOOL_DATA** writes immediately for each valid file missing the sheet. **Check TOOL_DATA** reads the current
   workbook and reports differences without writing. The progress panel shows success or a specific failure for each file.
   **Update TOOL_DATA** checks differing files again and replaces their metadata, removing obsolete entries only when
   the remaining layout is complete. A test case sheet needs a Test No. header followed by Scope on the same row when managed.
   With scope off, Test No. needs at least one configured result column label on that row or the row below.
   A missing device or result column blocks the entire file. **Clear results** still requires a preview and **Apply**.
3. **Upload results** sends the loaded results to the server, where everyone with Testing read sees them on Summary,
   Burndown, Daily and Detail. Link a file to a function of the Detail plan to put it on the Burndown and on the Function
   matrix.
4. **Tool › ⋯ › Delete** removes uploaded results and the link, then skips the file until **Track again** or a folder change. The Excel file stays untouched.

Admins and PIMs load, link and upload (feature `testing`, write); PM, BA and BAL read; only admins change **Config** (how a
sheet is read). The demo copies three sample workbooks next to the demo database for PAY-1100.

## Architecture

**Backend** (`backend/src/main/java/tracker`, details in `backend/README.md`)

- `domain/` — plain Java rules: working-day calendar, flags (late, over, tone, held days, review rounds), scheduling,
  naming rules, capacity, timesheet, analysis, anken roll-ups, Q&A, leave import validation.
- `application/` — ports (`JiraReader`, `JiraWriter`, repositories, `SecretBox`), `SyncService`, settings, and one
  `@Service` per screen returning read models.
- `adapters/` — Spring MVC (`/api/v1`, Bean Validation, RFC 9457 problem details, springdoc), `@Repository` classes on
  `JdbcClient` + Flyway, the Jira Cloud REST v3 reader, the simulated Jira for the demo profile, token encryption, the
  scheduled sync.
- `config/` — `TrackerProperties`, the clock and encryption, the demo and Jira-site configurations.

Layer rules are enforced by ArchUnit (part of the test suite). The API serves raw values (ISO dates, hours, enums); the
browser formats them. The OpenAPI document is committed at `frontend/src/shared/api/openapi.json`; a backend test fails
when it drifts — run `npm run gen:api` in `frontend/`.

**Frontend** (`frontend/src`)

- `app/` — router (every screen, tab and dialog has a URL; `?ticket=KEY` opens the ticket panel anywhere), shell.
- `shared/` — design-system components, typed API client, formatting, small UI pieces.
- `features/<screen>/` — `api.ts` (the only place that calls HTTP), `model/` (pure display logic with tests),
  `components/`, `index.ts`.

Import boundaries are checked by `src/architecture.test.ts`.

| URL | Screen |
|---|---|
| `/my-work?member=&backlog=` | My Work |
| `/anken`, `/anken/$epic` | Anken Overview |
| `/anken/$epic/matrix?task=&q=&members=&status=&prog=&sort=&r0…r4=` | Function Matrix (one Task at a time); the old `…/matrix/new` opens it (functions are added in Detail plan) |
| `/tickets`, `/tickets/$epic` | Tickets: an anken's Tasks and sub-tasks; admins edit and create them in one reviewed commit to Jira, anyone can open a selection in Jira or export it |
| `/planning?start=&weeks=&hide=` | Planning: the Gantt by member and capacity |
| `/planning/schedule`, `/planning/detail?anken=` | Updating a running anken's plan: master schedule (versions, the first is the baseline), detail plan (the same matrix as Onboarding's last step) |
| `/onboarding`, `/onboarding/new`, `/onboarding/$epic/$step` | Onboarding a new anken (admins): the overview, then the steps `epic`, `tasks`, `estimation`, `members`, `schedule`, `detail` |
| `/effort/timesheet?view=&from=&month=`, `/effort/analysis?anken=` | Effort |
| `/calendar?month=`, `/calendar/leave/new`, `/calendar/leave/$id`, `/calendar/import/$step` | Team Calendar |
| `/settings/$tab` (`?for=` an anken key or `default`) | Settings (jira, field-mapping, status-mapping, structure, name-rules, step-weights, members, holidays, hours, extra-days, alerts, jira-log) |

## Tests

`scripts/check.sh` runs: the backend tests (domain, services, persistence, Jira reader against REST v3 fixtures, API,
characterization against the mock's numbers, layer rules, OpenAPI drift), the generated-type check, `tsc`, ESLint,
Vitest (display models, import boundaries, screens rendered with recorded API responses).

- `./mvnw test -Dgroups=jira_live -DexcludedGroups=` in `backend/` reads a real site (set `TRACKER_JIRA_URL`, `_EMAIL`,
  `_TOKEN`, `_EPIC`).
- `scripts/check.sh --e2e` runs Playwright against a demo server (needs a browser installed for Playwright).
