import { Fragment, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client";
import { Field } from "../../app/Field";
import { errorMessage, formatMoment } from "../../app/format";
import { StatusPill } from "../../app/StatusPill";
import { ROLE_LABELS, useSession } from "../../auth/useSession";
import { useUpdateUser, useUsers, type User } from "./api";
import { CreateUserForm } from "./CreateUserForm";
import { AccountActions, EditUserForm, ResetPasswordForm } from "./EditUserForm";

type Open = { kind: "edit" | "reset"; id: string } | null;

/** Case-insensitive substring match on what people actually search by: names and email. */
function matchesSearch(user: User, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [user.username, user.display_name, user.email ?? ""].some((value) =>
    value.toLowerCase().includes(q),
  );
}

function lockedUntil(user: User): string | null {
  if (!user.locked_until) return null;
  return new Date(user.locked_until).getTime() > Date.now() ? user.locked_until : null;
}

function Status({ user }: { user: User }) {
  const locked = lockedUntil(user);
  if (!user.is_active) return <StatusPill tone="quiet">Deactivated</StatusPill>;
  if (locked) {
    return <StatusPill tone="warning">Locked until {formatMoment(locked)}</StatusPill>;
  }
  if (!user.must_change_password) return <StatusPill tone="success">Active</StatusPill>;
  // The note reads under the pill, outside it: it qualifies the state rather than being one.
  return (
    <span className="status-stack">
      <StatusPill tone="success">Active</StatusPill>
      <span className="status-note-inline">Temporary password</span>
    </span>
  );
}

interface RowProps {
  user: User;
  isSelf: boolean;
  open: Open;
  onOpen: (open: Open) => void;
}

function UserRow({ user, isSelf, open, onOpen }: RowProps) {
  return (
    <tr className={user.is_active ? undefined : "row-inactive"}>
      <td className="cell-username">{user.username}</td>
      <td className="cell-name">
        {user.display_name}
        {isSelf && <span className="you">You</span>}
      </td>
      <td className="cell-email">
        {user.email ?? <span className="cell-none">No email</span>}
      </td>
      <td>{ROLE_LABELS[user.role]}</td>
      <td>
        <Status user={user} />
      </td>
      <td className="cell-actions">
        <button
          type="button"
          id={`edit-${user.id}`}
          className="btn btn-quiet btn-small"
          aria-expanded={open?.id === user.id}
          onClick={() => onOpen({ kind: "edit", id: user.id })}
        >
          Edit
        </button>
      </td>
    </tr>
  );
}

export function UsersPage() {
  const { me } = useSession();
  const client = useQueryClient();
  const users = useUsers();
  const update = useUpdateUser();
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const createButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  const list = users.data ?? [];
  const searching = query.trim() !== "";
  // Client-side: the whole list is already loaded, and teams are tens of people, not thousands.
  const shown = list.filter((u) => matchesSearch(u, query));

  function clearSearch() {
    setQuery("");
    searchInput.current?.focus();
  }
  const openUser = open ? list.find((u) => u.id === open.id) : undefined;

  // Hand focus back to the control that opened the panel once it closes.
  function closePanel(returnTo: () => HTMLElement | null) {
    setOpen(null);
    queueMicrotask(() => returnTo()?.focus());
  }
  const editButton = (id: string) => () => document.getElementById(`edit-${id}`);

  function toggleActive(user: User) {
    if (update.isPending) return;
    setNotice("");
    update.mutate(
      { id: user.id, row_version: user.row_version, is_active: !user.is_active },
      {
        onSuccess: () => {
          setNotice(
            `${user.display_name} was ${user.is_active ? "deactivated" : "reactivated"}.`,
          );
          closePanel(editButton(user.id));
        },
        // A stale row_version never fixes itself: refetch so the next attempt carries the new one.
        onError: () => void client.invalidateQueries({ queryKey: ["users"] }),
      },
    );
  }

  function reload() {
    setOpen(null);
    update.reset();
    void client.invalidateQueries({ queryKey: ["users"] });
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Users</h1>
          <p className="page-lede">
            Create accounts, change roles and reset passwords. Deactivated users stay
            listed so the audit log still has a name for them.
          </p>
        </div>
        <button
          type="button"
          ref={createButton}
          className="btn btn-primary"
          aria-expanded={creating}
          onClick={() => {
            setNotice("");
            setCreating((v) => !v);
          }}
        >
          Create user
        </button>
      </div>

      {creating && (
        <section className="panel inline-panel" aria-label="New user">
          <CreateUserForm
            onCancel={() => {
              setCreating(false);
              queueMicrotask(() => createButton.current?.focus());
            }}
            onCreated={(user) => {
              setCreating(false);
              queueMicrotask(() => createButton.current?.focus());
              setNotice(`${user.display_name} was created as ${ROLE_LABELS[user.role]}.`);
            }}
          />
        </section>
      )}

      <p role="status" className="notice">
        {notice}
      </p>
      {update.error && (
        <div role="alert" className="form-alert session-error notice-error">
          <p>{errorMessage(update.error)}</p>
          {update.error instanceof ApiError &&
            update.error.code === "stale_row_version" && (
              <button type="button" className="btn btn-quiet" onClick={reload}>
                Reload users
              </button>
            )}
        </div>
      )}

      <form
        role="search"
        className="filters users-search"
        aria-label="Users"
        onSubmit={(e) => e.preventDefault()}
      >
        <Field
          ref={searchInput}
          label="Search users"
          type="search"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.preventDefault();
              setQuery("");
            }
          }}
        />
        <p className="search-count" aria-live="polite">
          {searching && users.data
            ? `Showing ${shown.length} of ${list.length} users`
            : ""}
        </p>
      </form>

      <section className="panel table-panel" aria-busy={users.isPending}>
        {users.isError ? (
          <div role="alert" className="form-alert session-error book-alert">
            <p>{errorMessage(users.error)}</p>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => void users.refetch()}
            >
              Retry
            </button>
          </div>
        ) : users.isPending ? (
          <p className="status-note" role="status">
            Loading users
          </p>
        ) : searching && shown.length === 0 ? (
          <div className="book-empty">
            <p className="book-empty-title">No users match “{query.trim()}”</p>
            <p className="book-empty-hint">
              Search looks at usernames, display names and email addresses, including
              deactivated users.
            </p>
            <button
              type="button"
              className="btn btn-quiet empty-action"
              onClick={clearSearch}
            >
              Clear search
            </button>
          </div>
        ) : (
          <table className="data-table">
            <caption className="sr-only">Users</caption>
            <thead>
              <tr>
                <th scope="col">Username</th>
                <th scope="col">Display name</th>
                <th scope="col">Email</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
                <th scope="col" className="col-actions">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((user) => (
                <Fragment key={user.id}>
                  <UserRow
                    user={user}
                    isSelf={user.id === me?.id}
                    open={open}
                    onOpen={(next) => {
                      update.reset();
                      setNotice("");
                      setOpen(
                        open?.id === next?.id && open?.kind === next?.kind ? null : next,
                      );
                    }}
                  />
                  {openUser?.id === user.id && open && (
                    <tr className="row-panel">
                      <td colSpan={6}>
                        {open.kind === "edit" ? (
                          <>
                            <EditUserForm
                              // A refetch changes row_version; remount so the form starts from the new row.
                              key={`${user.id}-${user.row_version}`}
                              user={user}
                              onDone={() => closePanel(editButton(user.id))}
                              onReload={reload}
                            />
                            <AccountActions
                              user={user}
                              isSelf={user.id === me?.id}
                              busy={update.isPending}
                              onReset={() => setOpen({ kind: "reset", id: user.id })}
                              onToggleActive={() => toggleActive(user)}
                            />
                          </>
                        ) : (
                          <ResetPasswordForm
                            user={user}
                            onCancel={() => closePanel(editButton(user.id))}
                            onDone={() => {
                              closePanel(editButton(user.id));
                              setNotice(
                                `Password reset for ${user.display_name}. They must change it at next sign-in.`,
                              );
                            }}
                          />
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
