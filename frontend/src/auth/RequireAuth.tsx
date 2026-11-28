import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { SessionError } from "./SessionError";
import { hasPermission, useSession } from "./useSession";

interface Props {
  permission?: string;
  children: ReactNode;
}

export function RequireAuth({ permission, children }: Props) {
  const { me, isLoading, error, retry } = useSession();
  const location = useLocation();

  if (isLoading)
    return (
      <p className="status-note" role="status">
        Loading
      </p>
    );
  if (error) return <SessionError onRetry={retry} />;
  if (!me) return <Navigate to="/login" state={{ from: location }} replace />;
  if (me.must_change_password) return <Navigate to="/change-password" replace />;
  if (permission && !hasPermission(me, permission)) {
    return (
      <div>
        <h1 className="page-title">Access denied</h1>
        <p className="page-lede">You don't have access to this page.</p>
      </div>
    );
  }
  return <>{children}</>;
}
