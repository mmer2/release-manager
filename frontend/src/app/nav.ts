export interface NavItem {
  to: string;
  label: string;
  description: string;
  /** Omit when every signed-in user may open it. */
  permission?: string;
}

// Single list feeds both the top bar and the Home index so they cannot drift apart.
export const NAV_ITEMS: NavItem[] = [
  {
    to: "/admin/audit",
    label: "Audit log",
    description: "Every action in the order it happened, with who did it.",
    permission: "view_audit",
  },
  {
    to: "/admin/users",
    label: "Users",
    description: "Create accounts, change roles and reset passwords.",
    permission: "manage_users",
  },
];
