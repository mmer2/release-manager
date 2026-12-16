# Change Your Own Password Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A signed-in user changes their own password from a menu under their name, typing the new password twice.

**Architecture:** Frontend only; `POST /api/v1/auth/change-password` already does the work. The form moves out of `ChangePasswordPage` into `ChangePasswordForm` and gains a confirm field. The forced page keeps using it; a new `AccountPasswordPage` inside the app layout uses it too. `AdminMenu` becomes a general `NavMenu` so the name in the top bar can be a disclosure menu as well.

**Tech Stack:** React 19, react-router, TanStack Query, Vitest + Testing Library + MSW, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-change-own-password-design.md`

## Global Constraints

- The item and page are called "Change password". Never "Reset password", which is the admin action.
- Fields, in order: "Current password", "New password", "Confirm new password".
- Mismatch copy, under Confirm: "The passwords don't match." Nothing is sent.
- Success copy on the account page: "Password changed. You've been signed out everywhere else."
- Route: `/account/password`, inside `RequireAuth` + `Layout`. No permission is needed.
- The Sign out button stays in the top bar.
- No backend change.

## Review Focus

1. A mismatch, then fixing Confirm, submits normally. The mismatch message clears as soon as the two match. (Task 1)
2. The server rejects the current password: all three fields clear, and the message sits on Current password, not Confirm. (Task 1)
3. Double submit while pending sends one request. This is already guarded by `isPending`; keep it. (Task 1, existing test)
4. A user with `must_change_password` who opens `/account/password` is sent to `/change-password`. `RequireAuth` already does this; pin it. (Task 2)
5. Changing the password twice in a row on the account page works. The second change uses the new CSRF token; the existing CSRF test covers the forced page. (Task 2)

---

### Task 1: Shared form with a confirm field

**Files:**
- Create: `frontend/src/auth/ChangePasswordForm.tsx`
- Modify: `frontend/src/auth/ChangePasswordPage.tsx`
- Test: `frontend/src/auth/ChangePasswordPage.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export function ChangePasswordForm(props: {
    onChanged: () => void;
    // Extra controls after the submit button, e.g. the forced page's Sign out.
    actions?: ReactNode;
  }): JSX.Element
  ```
  It owns `useChangePassword()` and the three field states, focus-on-error, and clearing on rejection. On success it clears all three fields, then calls `onChanged`.

- [ ] **Step 1: Write the failing tests.**
  - Update `fill()` to type the confirm field with the same new password.
  - `it("has a Confirm new password field")`: `getByLabelText("Confirm new password")` has `type="password"` and `autocomplete="new-password"`.
  - `it("catches a mismatch without asking the server")`: count POSTs with an MSW handler; type a new password of "a long new password" and a confirm of "a long new passwerd"; submit. Expect "The passwords don't match." to be in the document. Confirm has `aria-invalid="true"` and focus, and the POST count is 0. Then retype Confirm to match: the message is gone. Submit: the POST count is 1.
  - `it("puts a wrong current password on Current password")`: the server returns 401 or 422 with `fields: [{field:"current_password", message:"Current password is incorrect."}]`. The message is on Current password, and all three fields are `""`.

- [ ] **Step 2: Run** `npx vitest run src/auth/ChangePasswordPage.test.tsx`. The new tests FAIL.

- [ ] **Step 3: Implement `ChangePasswordForm`.**
  - Move the form, state and effects from `ChangePasswordPage` into it and add the confirm field.
  - The mismatch is local state set on submit and cleared once the values match. It is checked before `mutate`.
  - Focus order on error: current, then new, then confirm, then the alert.
  - `ChangePasswordPage` keeps its session handling and `AuthShell`, and renders `<ChangePasswordForm onChanged={() => navigate("/", { replace: true })} actions={<Sign out button/>} />`.

- [ ] **Step 4: Run** `npx vitest run`, `npm run typecheck`, `npm run lint` and `npx prettier --check src`. All PASS.

- [ ] **Step 5: Commit** `feat(web): confirm the new password when changing it`

### Task 2: Name menu and the account password page

**Files:**
- Rename: `frontend/src/app/AdminMenu.tsx` → `frontend/src/app/NavMenu.tsx`
- Create: `frontend/src/auth/AccountPasswordPage.tsx`
- Modify: `frontend/src/app/Layout.tsx`, `frontend/src/app/App.tsx`, `frontend/src/app/base.css`, `DESIGN.md`, `e2e/tests/foundation.spec.ts`
- Test: `frontend/src/app/App.test.tsx`, `frontend/src/auth/AccountPasswordPage.test.tsx`

**Interfaces:**
- Consumes: `ChangePasswordForm` (Task 1).
- Produces:
  ```ts
  export function NavMenu(props: {
    label: ReactNode;            // visible trigger content
    items: readonly NavItem[];
    className?: string;          // extra class on the root, e.g. "whoami-menu"
  }): JSX.Element | null
  ```
  Behaviour is unchanged from `AdminMenu`. The "(current section)" text for assistive tech shows when an item is current. `Layout` renders `<NavMenu label="Admin" …/>` in the nav, and in `.whoami` renders `<NavMenu label={<>{name}<role span/></>} items={[{ to: "/account/password", label: "Change password" }]} className="whoami-menu" />`, followed by Sign out.

- [ ] **Step 1: Write the failing tests.**
  - `App.test.tsx` gets `it("offers Change password under the user's name")`:
    - The trigger has the accessible name `/^Dev Admin/` (`meFixture.display_name`) and `aria-expanded="false"`.
    - Clicking it shows a link "Change password" with `href="/account/password"`.
    - Clicking the link shows a heading "Change password" inside `main`, and the "Main" navigation is still present.
  - `App.test.tsx` gets `it("sends a user who must change their password to the forced page")`: with `must_change_password: true`, opening `/account/password` shows the forced page (no "Main" navigation).
  - `AccountPasswordPage.test.tsx`:
    - `it("confirms the change in place")`: render at `/account/password` inside `App`, fill all three fields, submit. The status "Password changed. You've been signed out everywhere else." appears, the URL stays the same, and all three fields are `""`.
    - `it("changes it twice in a row with the fresh token")`: two successful submits. The second request carries the `X-CSRF-Token` returned by the first.
  - Existing Admin-menu tests stay green after the rename.

- [ ] **Step 2: Run** them. They FAIL.

- [ ] **Step 3: Implement.**
  - Rename `AdminMenu` to `NavMenu` with `label` and `className`.
  - `AccountPasswordPage`: a page head with the serif "Change password" title and a lede ("Your new password signs you out everywhere else."). Then `role="status" className="notice"` showing the success copy once `onChanged` fires. Then `<ChangePasswordForm onChanged=…/>` in a panel, max 28rem.
  - Route `account/password` inside the `Layout` routes.
  - CSS: the name trigger on the indigo bar uses `.whoami-menu` for bar colours. Its panel is right-aligned under the trigger and reuses `.topnav-panel`.

- [ ] **Step 4: E2E.** In `foundation.spec.ts`, after step 6:
  - ops1 opens their name menu, then "Change password".
  - They fill Current with `NEW_PASSWORD`, and New and Confirm with a second password. Use `getByLabel(…, { exact: true })`, because "New password" is part of "Confirm new password".
  - They see the success notice and sign out, then sign in with the second password and land on Home.
  - The forced step 5 also fills Confirm.

- [ ] **Step 5: Run** the full frontend checks and `bash scripts/e2e.sh`, then confirm the dev backend's `/readyz`. Update DESIGN.md: the top-bar paragraph gets the name menu, and the account page is described with the auth pages.

- [ ] **Step 6: Commit** `feat(web): change your own password from the name menu`
