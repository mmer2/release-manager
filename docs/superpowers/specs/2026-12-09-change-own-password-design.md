# Change your own password: design

## Intent

Any signed-in user can change their own password without asking an admin. The user asked for:
1. a menu under their name in the top bar with a password item;
2. the item opens a screen to change the password;
3. the new password is typed twice, so a typo can't lock them out.

## Decided with the user

- The form also asks for the **current password**. The API already requires it, and it stops someone at an unlocked machine from taking over the account.
- The item is called **"Change password"**. "Reset password" already means an admin issuing a temporary password on the Users page.

## Goals / non-goals

- Goal: a voluntary password change inside the app, reachable from the name menu.
- Non-goals: no backend change, no forgotten-password flow (signed-out reset), and no change to the admin reset or the forced first-login change apart from the shared form gaining the confirm field.

## Approaches

- **A. One shared form, two homes (chosen).** The form moves out of `ChangePasswordPage` into a shared component and gains the confirm field. The forced first-login change keeps its bare page at `/change-password` (AuthShell). The voluntary change gets a page inside the app layout at `/account/password`.
- **B. Reuse `/change-password` as it is.** Least code, but that page drops the app's top bar and nav and offers Sign out, so it reads as an interruption.
- **C. A dialog from the menu.** Ruled out: the user asked for a screen, and password managers and errors work poorly in a pop-up.

## Design

- **API (unchanged):** `POST /auth/change-password` with `current_password` and `new_password`.
  - It enforces 12–128 characters and that the new password isn't the username or the current one.
  - It counts wrong current passwords towards the sign-in lockout and is rate limited.
  - It signs out every session and returns a new cookie for this one, and writes `auth.password_changed`.
- **Shared form:** Current password, New password (hint as today), Confirm new password.
  - The confirm check runs in the browser before sending. On a mismatch, "The passwords don't match." shows under Confirm, focus goes there, and nothing is sent.
  - Server field errors land on their fields, as today.
  - All three fields are cleared after a rejection, as today, so no typed secret stays in the page.
- **Forced change (`/change-password`):** as today, plus the confirm field. After saving it still goes home.
- **Voluntary change (`/account/password`, inside the app layout):**
  - The page title is "Change password", with a short lede.
  - After saving, the form clears and a success notice reads "Password changed. You've been signed out everywhere else." The user stays on the page.
  - Every signed-in user can reach it; no permission is needed.
  - A user who must change their password is still sent to `/change-password`, as `RequireAuth` does today.
- **Name menu:** the name and role in the top bar become a menu button, built like the Admin menu.
  - It holds one item, "Change password", which links to `/account/password`.
  - The Sign out button stays where it is.
  - The menu item shows as current while the user is on that page, as Admin items do.
- **DESIGN.md:** describe the name menu and the account page.

## Left to the builder

- The component's name and file layout.
- Copy for the lede and the confirm field's label ("Confirm new password").
- Tests:
  - the name menu opens and links to the page;
  - a mismatch is caught without a request;
  - a successful change clears the form and shows the notice;
  - server errors land on their fields;
  - the forced page has the confirm field;
  - an e2e path signs in, changes the password from the menu, signs out, and signs back in with the new password.
