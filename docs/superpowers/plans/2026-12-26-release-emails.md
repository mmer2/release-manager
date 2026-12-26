# Release Emails Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Email one list of addresses, and the release owner, when a release is created, ready, back in planning or cancelled.

**Architecture:** The list is a column on the `system_settings` row. A release route writes the emails inside its transaction, commits, then hands them to a FastAPI background task that sends them one at a time and records one no-actor history event. Content is a pure module; recipients, sending and recording are a second one.

**Tech Stack:** FastAPI, SQLAlchemy 2, Alembic, PostgreSQL, pytest; React, TanStack Query, Vitest, MSW; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-release-emails-design.md`

## Global Constraints

- `AGENTS.md` rules apply. Each route still writes exactly one audit event; `release.email_sent` is written by the background task, with no actor.
- An email problem never stops, slows or undoes a change to a release.
- Empty list: nothing sent, nothing recorded, the owner's email included.
- One message per address. Full addresses never reach release history or logs: use `mask_email` (`s***@example.com`).
- No database session is held open while sending.
- Planned dates are plain dates: "12 Jan 2027", or "No date yet".
- At most 50 addresses.
- Placeholder people and addresses only (`sam.okafor`, `sam@example.com`).
- Backend tests run with `-W error`. No model identifiers in commits.
- Do not open a pull request. Push the branch, give local test steps, and wait for the user's OK.

## Review Focus

1. A list pasted from Outlook or Excel, separated by commas or semicolons: each address is taken separately (Task 5). "Sam <sam@example.com>" is refused by name, not saved broken (Task 1).
2. Two Administrators editing the list at once: the second is refused, even after the page has refreshed itself behind the open form (Task 5).
3. Three refused addresses at the top of the list: the good ones after them are still emailed (Task 3).
4. The release changes again before the background task runs, for example ready then straight back to planning: each email says what was true when it was triggered (Task 4).
5. A component name, person's name or cancel reason containing `<b>` or `&`: shown as typed, never as markup (Task 2).

## File Structure

| File | Responsibility |
|---|---|
| `backend/alembic/versions/0021_release_emails.py` | the column |
| `backend/src/release_manager/services/system_settings.py` | validating and saving the list |
| `backend/src/release_manager/services/release_email_content.py` (new) | words and HTML; no database |
| `backend/src/release_manager/services/release_emails.py` (new) | recipients, preparing, sending, recording |
| `backend/src/release_manager/services/{email,ses}.py` | errors say why they failed |
| `backend/src/release_manager/api/{releases,system_settings}.py` | wiring |
| `frontend/src/admin/settings/ReleaseEmailsSection.tsx` (new) | the settings section |
| `frontend/src/admin/audit/describe.ts` | history wording |

---

### Task 1: The list in System settings (server)

**Files:**
- Create: `backend/alembic/versions/0021_release_emails.py`, `backend/tests/test_release_emails_setting.py`, `backend/tests/test_release_emails_migration.py`
- Modify: `models/system_settings.py`, `services/system_settings.py`, `domain/audit_actions.py`, `api/system_settings.py`, `api/schemas/system_settings.py`, `backend/tests/test_audit_coverage.py`, `frontend/src/api/openapi.json`, `frontend/src/api/schema.ts`, and the `configured` fixture in `frontend/src/admin/settings/SystemSettingsPage.test.tsx`

**Interfaces:**
- Produces:
  - `SystemSettings.release_emails: Mapped[list[str]]`
  - `system_settings.update_release_emails(db: Session, actor: User, *, emails: Sequence[str], row_version: int) -> SystemSettings`
  - `PUT /api/v1/system-settings/release-emails`, body `ReleaseEmailsRequest {emails: list[str], row_version: int}` (`extra="forbid"`, `emails` `max_length=200`), returning `SystemSettingsOut`
  - `SystemSettingsOut.release_emails: list[str]`
  - `audit_actions.RELEASE_EMAILS_UPDATED = "release_emails.updated"`, changes `{"added": [...], "removed": [...]}`

- [ ] **Step 1: Write the failing tests** in `test_release_emails_setting.py`, signing in with `admin_login` and sending `csrf_headers`. `put(emails, row_version=1)` stands for the request.

```python
def test_list_starts_empty             # GET: body["release_emails"] == []
def test_saves_trimmed_lowercase_unique_sorted
    # put([" Support@Example.com ", "sam@example.com", "SAM@example.com", ""]) -> 200
    # release_emails == ["sam@example.com", "support@example.com"], row_version == 2
    # one release_emails.updated event, changes == {"added": [both], "removed": []}
def test_clearing_the_list             # put([]) after a save -> [], "removed" names both
def test_same_addresses_in_another_order_change_nothing
    # row_version unchanged, no new audit event
@pytest.mark.parametrize("bad", ["support@", "Sam <sam@example.com>", "<sam@example.com>",
                                 "sam@example.com,pat@example.com", "a" * 250 + "@example.com"])
def test_bad_address_is_named(bad)
    # 422, fields == [{"field": "emails", "message": f"“{bad}” isn't an email address."}]; list unchanged
def test_more_than_50_is_refused       # 51 unique -> 422 on "emails": "Enter up to 50 addresses."
def test_stale_row_version             # 409, code "stale_row_version", list unchanged
def test_only_administrators           # a release_admin gets 403
```

In `test_release_emails_migration.py`, follow `test_release_ready_migration.py`'s scratch database: upgrading 0020 → 0021 leaves the existing settings row with `release_emails == []`, and downgrading removes the column and keeps the row.

Add a `RouteCase` with id `update-release-emails`, payload `{"emails": ["sam@example.com"], "row_version": 1}`, status 200, to `MUTATING_ROUTES`.

- [ ] **Step 2: Run them and see them fail**

Run: `cd backend && uv run pytest tests/test_release_emails_setting.py tests/test_release_emails_migration.py -q`
Expected: failures with 404/405 for the route, a `KeyError` for `release_emails`, and no revision 0021.

- [ ] **Step 3: Implement**

- Column: `ARRAY(String(254))`, `server_default="{}"`, not null, as `always_check_repos` is. The default lets the previous app version keep running during a deploy.
- `update_release_emails` locks the row, calls `_ensure_current`, then `_touch` and one audit event when the set of addresses differs. Check each entry with `identity.normalize_email`, also refusing any of `< > , ; "`. Drop blank entries. Store sorted.
- Message quotes are curly: `“…” isn't an email address.`

- [ ] **Step 4: Regenerate the API types**

Run: `(cd backend && uv run release-manager export-openapi --output ../frontend/src/api/openapi.json) && (cd frontend && npm run gen:api)`
Add `release_emails: []` to the settings test fixture so the frontend type-checks.

- [ ] **Step 5: Run and see them pass**

Run: `cd backend && uv run pytest tests/test_release_emails_setting.py tests/test_release_emails_migration.py tests/test_system_settings.py tests/test_audit_coverage.py tests/test_schema.py tests/test_route_auth_gate.py -q; cd ../frontend && npm run typecheck`
Expected: all pass; no type errors.

- [ ] **Step 6: Commit** `feat: a list of addresses for release emails`

---

### Task 2: What the emails say

**Files:**
- Create: `backend/src/release_manager/services/release_email_content.py`, `backend/tests/test_release_email_content.py`

**Interfaces:**
- Produces:

```python
class ReleaseEmail(StrEnum):
    CREATED = "created"; READY = "ready"; READY_AGAIN = "ready_again"
    PLANNING = "planning"; CANCELLED = "cancelled"

@dataclass(frozen=True)
class DestinationLine:
    name: str; code: str; planned_on: date | None

@dataclass(frozen=True)
class ComponentLine:
    name: str; team: str; only: tuple[str, ...]   # destination codes; empty means everywhere

@dataclass(frozen=True)
class ReleaseFacts:
    version: str; owner: str; actor: str; link: str; reason: str | None
    destinations: tuple[DestinationLine, ...]; components: tuple[ComponentLine, ...]

@dataclass(frozen=True)
class Content:
    subject: str; text: str; html: str

def build(kind: ReleaseEmail, facts: ReleaseFacts) -> Content
```

Exact text, for version 2931, owner Sam Okafor, actor Pat Lee. Every text ends with a blank line, then `Open the release: https://releases.example.com/releases/2931`, then a newline.

| Kind | Subject | Text before the link |
|---|---|---|
| created | Release 2931 has been created | `Release 2931 has been created.` / `Release owner: Sam Okafor` / `Created by: Pat Lee` |
| ready | Release 2931 is ready | `Release 2931 is ready.` / `Release owner: Sam Okafor` / Destinations block / Components block |
| ready_again | Release 2931 is ready again | `Release 2931 is ready again.` then as ready |
| planning | Release 2931 is back in planning | `Pat Lee moved release 2931 back to planning.` / `Don't rely on the earlier dates until you hear it's ready again.` / `Questions? Ask the release owner, Sam Okafor.` |
| cancelled | Release 2931 has been cancelled | `Pat Lee cancelled release 2931.` / `Reason: No longer needed` / `Release owner: Sam Okafor` |

Blocks in the text version:

```
Destinations
- Europe (EU): 12 Jan 2027
- Asia Pacific (APAC): No date yet

Components
- Checkout
- Search · Discovery · EU, US only
```

An empty block is the single line `No destinations have been added.` or `No components have been added.`, without its heading.

- [ ] **Step 1: Write the failing tests**

```python
def test_created_email          # subject and the whole text, compared exactly
def test_ready_email            # exactly, with both blocks above
def test_ready_again_email      # subject and first line
def test_ready_email_with_nothing_added   # both "No … have been added." lines, no headings
def test_planning_email         # exactly
def test_cancelled_email        # exactly
def test_component_without_team_but_limited   # "- Search · EU only"
@pytest.mark.parametrize("kind", ReleaseEmail)
def test_html_escapes_names_and_reason(kind)
    # owner, actor, reason, component, team and destination "<b>x</b> & co"
    # "<b>" not in html; "&lt;b&gt;x&lt;/b&gt; &amp; co" in html; text keeps "<b>x</b> & co"
def test_html_says_what_the_text_says     # owner, dates, components and href are all in the HTML
```

- [ ] **Step 2: Run** `uv run pytest tests/test_release_email_content.py -q`. Expected: import error.
- [ ] **Step 3: Implement `build`.** Inline styles as in `reset_email.py`: move its `_BODY`, `_BUTTON` and `_QUIET` to public constants in a new `services/email_style.py` used by both. The button reads "Open the release". Lists are `<ul>`. Format dates as `f"{d.day} {d:%b %Y}"`.
- [ ] **Step 4: Run** `uv run pytest tests/test_release_email_content.py tests/test_password_reset_api.py -q`. Expected: pass.
- [ ] **Step 5: Commit** `feat: the wording of the four release emails`

---

### Task 3: Preparing, sending and recording

**Files:**
- Create: `backend/src/release_manager/services/release_emails.py`, `backend/tests/test_release_emails.py`
- Modify: `services/email.py`, `services/ses.py`, `domain/audit_actions.py`, `backend/tests/test_email.py`, `backend/tests/test_ses.py`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:
  - `EmailSendError(message, *, rate_limited: bool = False, unanswered: bool = False)` with both as attributes. HTTP 429 sets `rate_limited`; a connection error, a timeout or HTTP 5xx sets `unanswered`. Both senders.
  - `audit_actions.RELEASE_EMAIL_SENT = "release.email_sent"`, changes `{"email": <ReleaseEmail value>, "sent": int, "total": int, "failed": [masked, ...], "configured": bool}`
  - `@dataclass(frozen=True) class Outgoing: release_id: uuid.UUID; kind: ReleaseEmail; content: Content; recipients: tuple[str, ...]`
  - `prepare(db: Session, settings: Settings, release: Release, actor: User, kind: ReleaseEmail) -> Outgoing | None`
  - `deliver(sessions_for: SessionFactory, settings: Settings, outgoing: Outgoing) -> None`

- [ ] **Step 1: Write the failing tests.** An autouse fixture replaces `release_emails.time.sleep` with a recorder. `FakeSender` takes a dict of address → list of errors to raise in turn. A helper saves an app URL, sender and sealed Resend key, as `test_effective_settings.py` does.

```python
# senders (test_email.py, test_ses.py)
def test_429_is_rate_limited; def test_5xx_and_no_connection_are_unanswered; def test_422_is_neither

# prepare
def test_empty_list_prepares_nothing                # None, even though the owner has an email
def test_list_and_owner_each_once                   # owner also on the list -> one entry
def test_inactive_owner_or_one_without_email_is_left_out
def test_ready_a_second_time_is_ready_again         # READY with two release.marked_ready events -> READY_AGAIN
def test_facts_come_from_the_release                # limited component, planned and unplanned destination, link
def test_a_failure_to_prepare_is_logged_and_none    # content.build raises -> None, session still usable

# deliver
def test_one_message_per_address                    # each .to is one address
def test_records_one_event_with_no_actor            # sent 2, total 2, failed [], configured True, release_id set
def test_refused_address_is_masked_and_the_rest_go  # failed == ["s***@example.com"]; no full address in caplog
def test_three_refusals_then_good_addresses_still_go
def test_three_unanswered_in_a_row_gives_up         # 5 recipients, 3 attempts, sent 0, 5 failed
def test_an_answer_resets_the_unanswered_count      # unanswered, unanswered, ok, unanswered, unanswered: all 5 tried
def test_rate_limited_is_retried_once               # error then success -> sent; error twice -> failed
def test_pauses_between_messages                    # 0.6 between, 2.0 before a retry
def test_not_configured_is_recorded                 # sent 0, failed [], configured False; the sender gets one message
def test_no_session_is_open_while_sending           # a counting SessionFactory is at zero inside send()
def test_unexpected_error_is_logged_not_raised      # sender raises RuntimeError -> counted as failed, event written
```

- [ ] **Step 2: Run** `uv run pytest tests/test_release_emails.py tests/test_email.py tests/test_ses.py -q`. Expected: import errors and missing attributes.
- [ ] **Step 3: Implement**

- `prepare` does its reads inside `db.begin_nested()` within a `try`, so a failure is logged and leaves the caller's transaction usable. It uses `releases.detail`, `runbooks.entry_destinations` and the release's destinations ordered by lower-case name. Link: `f"{eff.link_base}/releases/{version}"`.
- `deliver` reads `effective()` in one session, closes it, sends, then opens another to record and commit. Call the sender as `email_service.sender_for(...)` so tests can replace it.
- Not configured: pass only the first message to `sender_for`'s sender. That is the log sender, so a local developer sees the text. Then record.
- Constants: `PAUSE_SECONDS = 0.6`, `RETRY_SECONDS = 2.0`, `GIVE_UP_AFTER = 3`.

- [ ] **Step 4: Run the same command.** Expected: pass.
- [ ] **Step 5: Commit** `feat: send release emails and record what went out`

---

### Task 4: Send them when a release moves

**Files:**
- Modify: `backend/src/release_manager/api/releases.py`
- Test: `backend/tests/test_release_emails_api.py`

**Interfaces:**
- Consumes: `prepare`, `deliver`, `ReleaseEmail`.
- Produces: `create_release`, `mark_release_ready`, `return_release_to_planning` and `cancel_release` take `background_tasks` and `sessions_for`, as `get_release` does. Call `prepare` before `db.commit()`, and `background_tasks.add_task(deliver, …)` after it.

- [ ] **Step 1: Write the failing tests**

```python
@pytest.mark.parametrize(...)   # create, ready, planning, cancel
def test_each_move_emails_the_list(...)       # subject per the spec's table; one release.email_sent event
def test_created_email_after_a_full_create    # destinations and components in the same request still send one email
def test_ready_again_after_planning           # third email's subject "Release 2931 is ready again"
def test_each_email_says_what_was_true_then   # ready, then a date is changed: the ready email holds the first date
def test_cancel_email_carries_the_reason
def test_other_moves_send_nothing             # reopen, complete, edit, change a date
def test_refused_move_sends_nothing           # stale row_version -> 409, no email, no event
def test_failed_email_leaves_the_move         # sender raises -> 200, status ready, event has sent 0
def test_empty_list_sends_and_records_nothing
def test_history_never_shows_a_full_address   # GET history as a viewer after a refusal: masked only
```

- [ ] **Step 2: Run** `uv run pytest tests/test_release_emails_api.py -q`. Expected: the sending tests fail with no emails.
- [ ] **Step 3: Implement** with one small helper in `api/releases.py` shared by the four routes.
- [ ] **Step 4: Run** `uv run pytest tests/test_release_emails_api.py tests/test_releases.py tests/test_release_create.py tests/test_release_ready.py tests/test_audit_coverage.py -q`. Expected: pass.
- [ ] **Step 5: Commit** `feat: email people when a release is created, ready, back in planning or cancelled`

---

### Task 5: The Release emails section

**Files:**
- Create: `frontend/src/admin/settings/ReleaseEmailsSection.tsx`, `frontend/src/admin/settings/ReleaseEmailsSection.test.tsx`
- Modify: `SystemSettingsPage.tsx` (after Email, before GitHub), `api.ts`, `frontend/src/app/base.css` only if the list needs it

**Interfaces:**
- Consumes: `SystemSettings.release_emails`, the route from Task 1.
- Produces: `useUpdateReleaseEmails()` taking `{emails: string[]; row_version: number}`; `ReleaseEmailsSection({settings, onNotice})`.

Behaviour, following `AppUrlSection`: a section titled "Release emails" with one row, "Send to". At rest it lists the addresses one per line, or muted "None. No release emails are sent.", with a small quiet "Change" ("Add addresses" when empty). Editing shows a textarea labelled "Addresses" with 6 rows, a small primary Save and quiet Cancel. Its hint: "One address per line. Everyone here is emailed when a release is created, ready, back in planning or cancelled. Leave it empty to send none." When `settings.email.configured` is false, a muted line under the list reads "Nothing is sent until email is set up." Notices: "Release emails saved.", or "Release emails turned off." when the saved list is empty.

- [ ] **Step 1: Write the failing tests**

```tsx
it("lists the addresses, or says none are set")
it("saves one address per line, and takes commas and semicolons as separators")
   // "a@example.com; b@example.com, c@example.com\nd@example.com" -> PUT emails has the four, trimmed
it("puts focus in the box on Change, and back on Change after Save and Cancel")
it("shows the server's message under the box and keeps what was typed")
   // aria-invalid on the box, focus on it
it("is refused when someone else saved after the box was opened")
   // open at row_version 1, page refetches 2, Save sends 1; the 409 message shows; a second Save still sends 1
it("says nothing is sent until email is set up")
it("announces the saved and turned-off notices")
```

- [ ] **Step 2: Run** `npx vitest run src/admin/settings`. Expected: the new file fails on its import.
- [ ] **Step 3: Implement.** Keep the `row_version` from when the box was opened. The page refetches after a refusal, so using the current one would let a second Save overwrite the other person's list.
- [ ] **Step 4: Run** `npx vitest run src/admin/settings && npm run typecheck && npm run lint`. Expected: pass.
- [ ] **Step 5: Look at it** in the running app at 1280px and 375px: at rest, editing, and with an error.
- [ ] **Step 6: Commit** `feat: keep the release emails list in System settings`

---

### Task 6: History wording

**Files:**
- Modify: `frontend/src/admin/audit/describe.ts`
- Test: `frontend/src/admin/audit/AuditLogPage.test.tsx`

**Interfaces:**
- Consumes: the `release.email_sent` and `release_emails.updated` changes from Tasks 3 and 1.

- [ ] **Step 1: Write the failing tests** beside the `release.marked_ready` ones. Email names: created "New release email", ready "Ready email", ready_again "Ready again email", planning "Back in planning email", cancelled "Cancelled email".

| Changes | Sentence |
|---|---|
| ready, 6 of 6 | Ready email sent to 6 addresses |
| created, 1 of 1 | New release email sent to 1 address |
| ready, 5 of 6, one failed | Ready email sent to 5 of 6 addresses. Not sent to s***@example.com. |
| planning, 1 of 6, five failed | Back in planning email sent to 1 of 6 addresses. Not sent to a***@example.com, b***@example.com, c***@example.com and 2 more. |
| cancelled, 0 of 6 | Cancelled email not sent to any of 6 addresses |
| ready, `configured: false` | Ready email not sent: email isn't set up |
| settings, added and removed | Release emails added sam@example.com; removed pat@example.com |

All have `changes: []`. The Who column for `release.email_sent` reads "system".

- [ ] **Step 2: Run** `npx vitest run src/admin/audit`. Expected: the raw action name instead of the sentence.
- [ ] **Step 3: Implement** in `describeReleaseEvent` and `describeEvent`.
- [ ] **Step 4: Run** `npx vitest run src/admin/audit src/releases && npm run typecheck`. Expected: pass.
- [ ] **Step 5: Commit** `feat: show release emails in history`

---

### Task 7: Documents, end to end, and the full checks

**Files:**
- Modify: `PRODUCT.md` (line 44: also release emails to a list an Administrator keeps), `DESIGN.md` (§Settings List: four sections, and a "Release emails" paragraph after Email)
- Create: `e2e/tests/release-emails.spec.ts`

- [ ] **Step 1: Write the end-to-end test.** An Administrator saves `support@example.com`, creates a release, marks it ready, opens History and sees "New release email not sent: email isn't set up" and "Ready email not sent: email isn't set up". It then empties the list, so other specs aren't affected.
- [ ] **Step 2: Update the two documents.**
- [ ] **Step 3: Run everything**

Run: `cd backend && uv run ruff check . && uv run ruff format --check . && uv run mypy src && uv run pytest -q`; `cd frontend && npm run typecheck && npm run lint && npm test -- --run && npm run build`; the E2E suite with `--trace off`; the API type regeneration from Task 1, then `git diff --exit-code frontend/src/api`.
Expected: all pass, and no diff.

- [ ] **Step 4: Commit** `docs: release emails` and `test: release emails end to end`, then push the branch and give the user local test steps.
