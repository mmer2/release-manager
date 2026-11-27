import { Fragment, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage, formatClock } from "../../app/format";
import { ROLE_LABELS, useSession } from "../../auth/useSession";
import { useUpdateUser, useUsers, type User } from "./api";
import { CreateUserForm } from "./CreateUserForm";
import { EditUserForm, ResetPasswordForm } from "./EditUserForm";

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
      <span className="status status-locked">Locked until {formatClock(locked)}</span>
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
  busy: boolean;
  onOpen: (open: Open) => void;
  onToggleActive: (user: User) => void;
}

function UserRow({ user, isSelf, open, busy, onOpen, onToggleActive }: RowProps) {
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
        <div className="row-actions">
          <button
            type="button"
            className="btn btn-quiet btn-small"
            aria-expanded={open?.id === user.id && open.kind === "edit"}
            onClick={() => onOpen({ kind: "edit", id: user.id })}
          >
            Edit
          </button>
          <span className="row-actions-gap" aria-hidden="true" />
          {isSelf ? (
            <span aria-hidden="true" />
          ) : (
            <button
              type="button"
              className="btn btn-danger-quiet btn-small"
              aria-expanded={open?.id === user.id && open.kind === "reset"}
              onClick={() => onOpen({ kind: "reset", id: user.id })}
            >
              Reset password
            </button>
          )}
          <button
            type="button"
            className="btn btn-danger-quiet btn-small"
            aria-disabled={busy}
            onClick={() => onToggleActive(user)}
          >
            {user.is_active ? "Deactivate" : "Reactivate"}
          </button>
        </div>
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

  const list = users.data ?? [];
  const openUser = open ? list.find((u) => u.id === open.id) : undefined;

  function toggleActive(user: User) {
    if (update.isPending) return;
    setNotice("");
    update.mutate(
      { id: user.id, row_version: user.row_version, is_active: !user.is_active },
      {
        onSuccess: () =>
          setNotice(
            `${user.display_name} was ${user.is_active ? "deactivated" : "reactivated"}.`,
          ),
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
            onCancel={() => setCreating(false)}
            onCreated={(user) => {
              setCreating(false);
              setNotice(`${user.display_name} was created as ${ROLE_LABELS[user.role]}.`);
            }}
          />
        </section>
      )}

      <p role="status" className="notice">
        {notice}
      </p>
      {update.error && (
        <p role="alert" className="form-alert notice-error">
          {errorMessage(update.error)}
        </p>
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
                    busy={update.isPending}
                    onOpen={(next) => {
                      update.reset();
                      setNotice("");
                      setOpen(
                        open?.id === next?.id && open?.kind === next?.kind ? null : next,
                      );
                    }}
                    onToggleActive={toggleActive}
                  />
                  {openUser?.id === user.id && open && (
                    <tr className="row-panel">
                      <td colSpan={5}>
                        {open.kind === "edit" ? (
                          <EditUserForm
                            // A refetch changes row_version; remount so the form starts from the new row.
                            key={`${user.id}-${user.row_version}`}
                            user={user}
                            onDone={() => setOpen(null)}
                            onReload={reload}
                          />
                        ) : (
                          <ResetPasswordForm
                            user={user}
                            onCancel={() => setOpen(null)}
                            onDone={() => {
                              setOpen(null);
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
