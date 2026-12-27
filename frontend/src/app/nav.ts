export interface NavItem {
  to: string;
  label: string;
  /** Omit when every signed-in user may open it. */
  permission?: string;
  /** "admin" items sit in the top bar's Admin menu instead of on the bar itself. */
  group?: "admin";
}

// Order is the reading order in the top bar, including inside the Admin menu.
export const NAV_ITEMS: NavItem[] = [
  {
    to: "/releases",
    label: "Releases",
  },
  {
    to: "/admin/components",
    label: "Components",
    permission: "manage_catalogue",
    group: "admin",
  },
  {
    to: "/admin/destinations",
    label: "Destinations",
    permission: "manage_catalogue",
    group: "admin",
  },
  {
    to: "/admin/template",
    label: "Runbook template",
    permission: "manage_template",
    group: "admin",
  },
  {
    to: "/admin/users",
    label: "Users",
    permission: "manage_users",
    group: "admin",
  },
  {
    to: "/admin/audit",
    label: "Audit log",
    permission: "view_audit",
    group: "admin",
  },
  {
    to: "/admin/settings",
    label: "System settings",
    permission: "manage_system",
    group: "admin",
  },
];
