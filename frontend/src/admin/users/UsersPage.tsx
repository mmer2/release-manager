import { Fragment, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client";
import { errorMessage, formatMoment } from "../../app/format";
import { ROLE_LABELS, useSession } from "../../auth/useSession";
import { useUpdateUser, useUsers, type User } from "./api";
import { CreateUserForm } from "./CreateUserForm";
import { AccountActions, EditUserForm, ResetPasswordForm } from "./EditUserForm";

type Open = { kind: "edit" | "reset"; id: string } | null;

function lockedUntil(user: User): string | null {
  if (!user.locked_until) return null;
  return new Date(user.locked_until).getTime() > Date.now() ? user.locked_until : null;
}

function Status({ user }: { user: User }) {
  const locked = lockedUntil(user);
  if (!user.is_active) return <span className="status status-off">Deactivated</span>;
  if (locked) {
    return (
      <span className="status status-locked">Locked until {formatMoment(locked)}</span>
    );
  }
  return (
    <span className="status">
      Active
      {user.must_change_password && (
        <span className="status-note-inline">Temporary password</span>
      )}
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
  const createButton = useRef<HTMLButtonElement>(null);

  const list = users.data ?? [];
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
        ) : (
          <table className="data-table">
            <caption className="sr-only">Users</caption>
            <thead>
              <tr>
                <th scope="col">Username</th>
                <th scope="col">Display name</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
                <th scope="col" className="col-actions">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((user) => (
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
                      <td colSpan={5}>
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
