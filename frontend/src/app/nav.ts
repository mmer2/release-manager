export interface NavItem {
  to: string;
  label: string;
  description: string;
  /** Omit when every signed-in user may open it. */
  permission?: string;
  /** "admin" items sit in the top bar's Admin menu instead of on the bar itself. */
  group?: "admin";
}

// Single list feeds both the top bar and the Home index so they cannot drift apart.
// Order is the reading order in both places, including inside the Admin menu.
export const NAV_ITEMS: NavItem[] = [
  {
    to: "/releases",
    label: "Releases",
    description: "Every release, what it ships and where it stands.",
  },
  {
    to: "/admin/components",
    label: "Components",
    description: "The services and apps a release can ship.",
    permission: "manage_catalogue",
    group: "admin",
  },
  {
    to: "/admin/destinations",
    label: "Destinations",
    description: "Where releases deploy.",
    permission: "manage_catalogue",
    group: "admin",
  },
  {
    to: "/admin/template",
    label: "Runbook template",
    description: "The steps every release shares.",
    permission: "manage_template",
    group: "admin",
  },
  {
    to: "/admin/users",
    label: "Users",
    description: "Create accounts, change roles and reset passwords.",
    permission: "manage_users",
    group: "admin",
  },
  {
    to: "/admin/audit",
    label: "Audit log",
    description: "Every action in the order it happened, with who did it.",
    permission: "view_audit",
    group: "admin",
  },
  {
    to: "/admin/settings",
    label: "System settings",
    description: "How the app is configured, and a test email.",
    permission: "manage_system",
    group: "admin",
  },
];
