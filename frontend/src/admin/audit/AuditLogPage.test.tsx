import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { formatPlannedDate } from "../../app/format";
import { renderWithProviders } from "../../test/render";
import { meFixture, server } from "../../test/server";
import { AuditLogPage } from "./AuditLogPage";
import { actorLabel, describeEvent } from "./describe";

const actor = { id: meFixture.id, username: "admin", display_name: "Priya Shah" };
const TOM = "11111111-1111-4111-8111-111111111111";

const roleChange = {
  id: 12,
  occurred_at: "2026-11-28T03:32:07Z",
  actor,
  subject: { id: TOM, username: "tom.reid", display_name: "Tom Reid" },
  action: "user.updated",
  entity_type: "user",
  entity_id: TOM,
  release_id: null,
  entity_label: null,
  changes: { role: { from: "reader", to: "contributor" } },
};
const unknown = {
  id: 11,
  occurred_at: "2026-11-28T03:00:00Z",
  actor: null,
  subject: null,
  action: "release.renamed",
  entity_type: "release",
  entity_id: "r-9",
  release_id: null,
  entity_label: null,
  changes: { name: { from: "AU 7", to: "AU 8" } },
};
const older = {
  ...unknown,
  id: 10,
  action: "auth.login_succeeded",
  entity_type: "user",
  entity_id: meFixture.id,
  actor,
  subject: actor,
  changes: null,
};

function signedIn() {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
    http.get("/api/v1/users", () =>
      HttpResponse.json([
        {
          id: TOM,
          username: "tom.reid",
          display_name: "Tom Reid",
          role: "contributor",
          is_active: true,
          must_change_password: false,
          locked_until: null,
          created_at: "2026-11-01T09:00:00Z",
          row_version: 1,
        },
      ]),
    ),
  );
}

describe("AuditLogPage", () => {
  it("audit page renders from→to changes and loads more", async () => {
    signedIn();
    const seen: (string | null)[] = [];
    server.use(
      http.get("/api/v1/audit-events", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        seen.push(cursor);
        return cursor
          ? HttpResponse.json({ items: [older], next_cursor: null })
          : HttpResponse.json({ items: [roleChange, unknown], next_cursor: "11" });
      }),
    );
    renderWithProviders(<AuditLogPage />);

    const sentence = await screen.findByText(
      "Tom Reid's role changed: Reader → Contributor",
    );
    const row = sentence.closest("tr")!;
    // The sentence heads the row; event numbers are not shown (the user finds them unattractive).
    expect(within(row).getByRole("rowheader")).toHaveTextContent(
      "Tom Reid's role changed: Reader → Contributor",
    );
    expect(within(row).queryByText("12")).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Event" })).toBeNull();
    expect(within(row).getByText("user.updated")).toBeInTheDocument();
    expect(within(row).getByText(/by Priya Shah/)).toBeInTheDocument();

    // Unknown action: generic sentence plus the raw from → to per field.
    const other = screen.getByText("release.renamed on release r-9").closest("tr")!;
    expect(within(other).getByText("name")).toBeInTheDocument();
    expect(within(other).getByText("AU 7 → AU 8")).toBeInTheDocument();
    expect(within(other).getByText(/system/)).toBeInTheDocument();

    for (const name of [/^Time \(.+\)$/, "User", "Action", "Entity", "Changes"]) {
      expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    }

    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Priya Shah signed in")).toBeInTheDocument();
    // The background poll also requests page one, so only the cursor requests are compared.
    expect(seen.filter(Boolean)).toEqual(["11"]);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("shows the time with a short timezone name", async () => {
    signedIn();
    server.use(
      http.get("/api/v1/audit-events", () =>
        HttpResponse.json({ items: [roleChange], next_cursor: null }),
      ),
    );
    renderWithProviders(<AuditLogPage />);
    const row = (await screen.findByText(/Tom Reid's role changed/)).closest("tr")!;
    const zone =
      new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
        .formatToParts(new Date(roleChange.occurred_at))
        .find((p) => p.type === "timeZoneName")?.value ?? "";
    expect(zone).not.toBe("");
    // Said once in the column header, not repeated per row.
    expect(
      screen.getByRole("columnheader", { name: `Time (${zone})` }),
    ).toBeInTheDocument();
    expect(row).not.toHaveTextContent(zone);
  });

  it("sends the action prefix filter", async () => {
    signedIn();
    const actions: (string | null)[] = [];
    server.use(
      http.get("/api/v1/audit-events", ({ request }) => {
        actions.push(new URL(request.url).searchParams.get("action"));
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );
    renderWithProviders(<AuditLogPage />);
    await userEvent.selectOptions(await screen.findByLabelText("Action"), "auth.");
    expect(await screen.findByText("No events match these filters.")).toBeInTheDocument();
    expect(actions[0]).toBeNull();
    expect(actions.at(-1)).toBe("auth.");
  });
});

describe("AuditLogPage requests and refresh", () => {
  it("sends timezone-aware dates, with To as the start of the next day", async () => {
    signedIn();
    const seen: URLSearchParams[] = [];
    server.use(
      http.get("/api/v1/audit-events", ({ request }) => {
        seen.push(new URL(request.url).searchParams);
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );
    renderWithProviders(<AuditLogPage refreshMs={60_000} />);
    await screen.findByText("No events match these filters.");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-03" } });
    await waitFor(() => expect(seen.at(-1)?.get("occurred_to")).not.toBeNull());
    const last = seen.at(-1)!;
    expect(last.get("occurred_from")).toBe(new Date(2026, 10, 1).toISOString());
    expect(last.get("occurred_to")).toBe(new Date(2026, 10, 4).toISOString());
    expect(last.get("occurred_from")).toMatch(/Z$/);
  });

  it("never lists users, and names come from the events themselves", async () => {
    let listed = false;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.get("/api/v1/users", () => {
        listed = true;
        return HttpResponse.json([]);
      }),
      http.get("/api/v1/audit-events", () =>
        HttpResponse.json({ items: [roleChange], next_cursor: null }),
      ),
    );
    renderWithProviders(<AuditLogPage refreshMs={60_000} />);
    // The page never needs the user list: each event names who it was done to.
    await screen.findByText(/Tom Reid's role changed/);
    expect(screen.queryByLabelText("User")).toBeNull();
    expect(listed).toBe(false);
  });

  it("puts events that arrive on refresh at the top, flagged as background polling", async () => {
    signedIn();
    const newest = { ...roleChange, id: 13, action: "auth.logout", changes: null };
    let calls = 0;
    const background: (string | null)[] = [];
    server.use(
      http.get("/api/v1/audit-events", ({ request }) => {
        calls += 1;
        background.push(request.headers.get("X-Background-Refresh"));
        return HttpResponse.json({
          items: calls >= 3 ? [newest, roleChange] : [roleChange],
          next_cursor: null,
        });
      }),
    );
    renderWithProviders(<AuditLogPage refreshMs={40} />);
    await screen.findByText(/Tom Reid's role changed/);
    const signedOut = await screen.findByText("Priya Shah signed out");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]).toContainElement(signedOut);
    expect(rows[0]).toHaveClass("cue-arrived");
    expect(rows[1]).not.toHaveClass("cue-arrived");
    expect(background).toContain("1");
  });

  it("says live updates are paused when the background poll fails, keeping the list", async () => {
    signedIn();
    server.use(
      http.get("/api/v1/audit-events", ({ request }) =>
        request.headers.get("X-Background-Refresh") === "1"
          ? HttpResponse.json(
              { error: { code: "internal_error", message: "Boom." } },
              { status: 500 },
            )
          : HttpResponse.json({ items: [roleChange], next_cursor: null }),
      ),
    );
    renderWithProviders(<AuditLogPage refreshMs={40} />);
    expect(await screen.findByText(/Tom Reid's role changed/)).toBeInTheDocument();
    const paused = await screen.findByText(/Live updates paused/);
    expect(paused.closest("[role=status]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByText(/Tom Reid's role changed/)).toBeInTheDocument();
  });

  it("keeps loaded rows and shows an inline error when Load more fails", async () => {
    signedIn();
    server.use(
      http.get("/api/v1/audit-events", ({ request }) =>
        new URL(request.url).searchParams.get("cursor")
          ? HttpResponse.json(
              { error: { code: "boom", message: "Server error." } },
              { status: 500 },
            )
          : HttpResponse.json({ items: [roleChange], next_cursor: "12" }),
      ),
    );
    renderWithProviders(<AuditLogPage refreshMs={60_000} />);
    await userEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Server error.");
    expect(screen.getByText(/Tom Reid's role changed/)).toBeInTheDocument();
  });
});

describe("describeEvent", () => {
  const names = new Map([[TOM, "Tom Reid"]]);

  it("describes email changes in one sentence", () => {
    const update = (from: string | null, to: string) => ({
      ...roleChange,
      changes: { email: { from, to } },
    });
    expect(describeEvent(update(null, "tom@example.com"), names).sentence).toBe(
      "Tom Reid's email was set to tom@example.com",
    );
    expect(
      describeEvent(update("old@example.com", "tom@example.com"), names).sentence,
    ).toBe("Tom Reid's email changed: old@example.com → tom@example.com");
  });

  it("reads an empty value as none, like a missing one", () => {
    const update = (from: string, to: string) => ({
      ...roleChange,
      action: "release.updated",
      entity_type: "release",
      entity_label: "2523",
      changes: { git_branch: { from, to } },
    });
    expect(describeEvent(update("", "release/2523"), names).changes).toEqual([
      { field: "Git branch", from: "none", to: "release/2523" },
    ]);
    expect(describeEvent(update("release/2523", ""), names).changes).toEqual([
      { field: "Git branch", from: "release/2523", to: "none" },
    ]);
  });

  it("falls back to action, entity type and id", () => {
    expect(describeEvent(unknown, names).sentence).toBe("release.renamed on release r-9");
  });

  it("describes known actions", () => {
    expect(
      describeEvent(
        { ...roleChange, action: "user.password_reset", changes: null },
        names,
      ).sentence,
    ).toBe("Password reset for Tom Reid");
    expect(
      describeEvent(
        {
          ...roleChange,
          action: "user.created",
          changes: { username: "sam", display_name: "Sam Okafor", role: "release_admin" },
        },
        names,
      ).sentence,
    ).toBe("New user Sam Okafor · Release Admin");
    expect(
      describeEvent(
        { ...roleChange, changes: { is_active: { from: true, to: false } } },
        names,
      ).sentence,
    ).toBe("Tom Reid was deactivated");
  });

  it("shows deployment method labels in change lines", () => {
    const event = {
      ...unknown,
      entity_type: "component",
      entity_id: "c-1",
      action: "component.updated",
      entity_label: "Gateway",
    };
    expect(
      describeEvent(
        {
          ...event,
          changes: { deployment_method: { from: "bamboo", to: "azure_devops_pipeline" } },
        },
        names,
      ).changes,
    ).toEqual([
      { field: "deployment_method", from: "Bamboo", to: "Azure DevOps Pipeline" },
    ]);
    expect(
      describeEvent(
        { ...event, changes: { deployment_method: { from: null, to: "bamboo" } } },
        names,
      ).changes,
    ).toEqual([{ field: "deployment_method", from: "Not set", to: "Bamboo" }]);
  });

  it("shows a cleared team as Not set", () => {
    expect(
      describeEvent(
        {
          ...unknown,
          entity_type: "component",
          entity_id: "c-1",
          action: "component.updated",
          entity_label: "Gateway",
          changes: { team: { from: "Payments", to: "" } },
        },
        names,
      ).changes,
    ).toEqual([{ field: "team", from: "Payments", to: "Not set" }]);
  });

  it("describes catalogue actions", () => {
    const base = { ...unknown, entity_type: "component", entity_id: "c-1" };
    const component = (
      changes: Record<string, unknown>,
      label: string | null = "Gateway",
    ) =>
      describeEvent(
        { ...base, action: "component.updated", entity_label: label, changes },
        names,
      );
    const destination = (
      changes: Record<string, unknown>,
      label: string | null = "Production AU",
    ) =>
      describeEvent(
        {
          ...base,
          entity_type: "destination",
          action: "destination.updated",
          entity_label: label,
          changes,
        },
        names,
      );

    expect(
      describeEvent(
        {
          ...base,
          action: "component.created",
          changes: { name: "Gateway", description: "" },
        },
        names,
      ).sentence,
    ).toBe("New component Gateway");
    expect(component({ name: { from: "Gateway", to: "Edge Gateway" } }).sentence).toBe(
      "Component renamed: Gateway → Edge Gateway",
    );
    expect(component({ is_active: { from: true, to: false } }).sentence).toBe(
      "Gateway was archived",
    );
    expect(component({ is_active: { from: false, to: true } }).sentence).toBe(
      "Gateway was restored",
    );
    expect(component({ is_active: { from: true, to: false } }, null).sentence).toBe(
      "a component was archived",
    );
    const edited = component({ description: { from: "", to: "Entry point" } });
    expect(edited.sentence).toBe("Gateway was updated");
    expect(edited.changes).toEqual([
      { field: "description", from: "none", to: "Entry point" },
    ]);

    expect(
      describeEvent(
        {
          ...base,
          entity_type: "destination",
          action: "destination.created",
          changes: { name: "Production AU", code: "AU" },
        },
        names,
      ).sentence,
    ).toBe("New destination Production AU (AU)");
    expect(destination({ name: { from: "Prod AU", to: "Production AU" } }).sentence).toBe(
      "Destination renamed: Prod AU → Production AU",
    );
    expect(destination({ is_active: { from: true, to: false } }).sentence).toBe(
      "Production AU was archived",
    );
    expect(destination({ is_active: { from: false, to: true } }, null).sentence).toBe(
      "a destination was restored",
    );
    expect(destination({ code: { from: "AU", to: "AUS" } }).sentence).toBe(
      "Production AU was updated",
    );
    expect(
      describeEvent(
        {
          ...base,
          entity_type: "destination",
          entity_id: null,
          action: "destination.reordered",
          changes: { order: { from: ["AU", "EU", "US"], to: ["EU", "AU", "US"] } },
        },
        names,
      ).sentence,
    ).toBe("Destination order changed: AU · EU · US → EU · AU · US");
  });
});

describe("describeEvent template actions", () => {
  const names = new Map<string, string>();
  it("describes template actions", () => {
    const base = {
      ...unknown,
      entity_type: "template_step",
      entity_id: "t-1",
      entity_label: "Freeze deploys" as string | null,
    };
    const run = (
      action: string,
      changes: Record<string, unknown>,
      label?: string | null,
    ) =>
      describeEvent(
        {
          ...base,
          action,
          changes,
          ...(label === undefined ? {} : { entity_label: label }),
        },
        names,
      );

    expect(
      run("template_step.created", { title: "Freeze deploys", phase: "pre_deployment" })
        .sentence,
    ).toBe('Template step "Freeze deploys" added to Pre-deployment');
    expect(
      run(
        "template_step.created",
        { title: "Smoke test", phase: "post_deployment" },
        null,
      ).sentence,
    ).toBe('Template step "Smoke test" added to Post-deployment');

    expect(
      run("template_step.updated", { title: { from: "Freeze", to: "Freeze deploys" } })
        .sentence,
    ).toBe('Template step renamed: "Freeze" → "Freeze deploys"');
    const moved = run("template_step.updated", {
      phase: { from: "pre_deployment", to: "post_deployment" },
    });
    expect(moved.sentence).toBe(
      'Template step "Freeze deploys" moved to Post-deployment',
    );
    expect(moved.changes).toEqual([]);

    const edited = run("template_step.updated", {
      phase: { from: "pre_deployment", to: "post_deployment" },
      instructions_md: { from: "a", to: "b" },
      notes_md: { from: "", to: "careful" },
    });
    expect(edited.sentence).toBe('Template step "Freeze deploys" updated');
    expect(edited.changes).toEqual([
      { field: "phase", from: "Pre-deployment", to: "Post-deployment" },
      { field: "Instructions", from: "", to: "", note: "changed" },
      { field: "Notes", from: "", to: "", note: "changed" },
    ]);
    expect(
      run("template_step.updated", { notes_md: { from: "", to: "x" } }, null).sentence,
    ).toBe('Template step "a template step" updated');

    // The row is gone, so the title comes from the event, not a label.
    expect(run("template_step.removed", { title: "Freeze deploys" }, null).sentence).toBe(
      'Template step "Freeze deploys" removed',
    );

    const reordered = describeEvent(
      {
        ...base,
        entity_id: null,
        entity_label: null,
        action: "template.reordered",
        changes: { phase: "pre_deployment", order: { from: ["A", "B"], to: ["B", "A"] } },
      },
      names,
    );
    expect(reordered.sentence).toBe("Pre-deployment steps reordered");
    expect(reordered.changes).toEqual([]);
  });
});

describe("describeEvent merge checks", () => {
  it("describes a PR's merge status changing", () => {
    const run = (to: string) =>
      describeEvent(
        {
          ...unknown,
          actor: null,
          entity_type: "release_pull_request",
          entity_id: "pr-1",
          action: "release.pull_request_status_changed",
          changes: { pull_request: "example-org/core#1", from: null, to },
        },
        new Map(),
      ).sentence;
    expect(run("merged")).toBe("core #1 merged");
    expect(run("open")).toBe("core #1 is open");
    expect(run("closed")).toBe("core #1 closed without merging");
    expect(run("unknown")).toBe("core #1 can't be checked");
  });
});

describe("describeEvent detected PRs", () => {
  const run = (action: string, changes: object) => {
    const event = {
      ...unknown,
      actor: null,
      entity_type: "release_pull_request",
      entity_id: "pr-1",
      action,
      changes,
    } as Parameters<typeof describeEvent>[0];
    return { sentence: describeEvent(event, new Map()).sentence, who: actorLabel(event) };
  };

  it("describes a PR found and a PR dropped, by the GitHub check", () => {
    expect(
      run("release.pull_request_detected", {
        pull_request: "example-org/example-repo#12",
        branch: "2701",
        status: "open",
      }),
    ).toEqual({ sentence: "Found example-repo #12 on branch 2701", who: "GitHub check" });
    expect(
      run("release.pull_request_dropped", {
        pull_request: "example-org/example-repo#12",
        repo: "example-org/example-repo",
        reason: "repo_not_on_release",
      }),
    ).toEqual({
      sentence:
        "Dropped example-repo #12: the release no longer checks example-org/example-repo",
      who: "GitHub check",
    });
  });
});

describe("describeEvent GitHub settings", () => {
  it("describes GitHub settings changes without a token", () => {
    const run = (action: string, changes: Record<string, unknown>) =>
      describeEvent(
        { ...unknown, entity_type: "github_settings", entity_id: "1", action, changes },
        new Map(),
      );
    expect(run("github.token_set", { login: "sam-okafor" })).toEqual({
      sentence: "GitHub token set (reads as sam-okafor)",
      changes: [],
    });
    expect(run("github.token_removed", {})).toEqual({
      sentence: "GitHub token removed",
      changes: [],
    });
    expect(
      run("github.settings_updated", { recheck_minutes: { from: 2, to: 5 } }),
    ).toEqual({
      sentence: "PR re-check interval changed from 2 to 5 minutes",
      changes: [],
    });
  });

  it("describes detection turned on and off", () => {
    const run = (to: boolean) =>
      describeEvent(
        {
          ...unknown,
          entity_type: "github_settings",
          entity_id: "1",
          action: "github.settings_updated",
          changes: { pr_detection_enabled: { from: !to, to } },
        },
        new Map(),
      );
    expect(run(true).sentence).toBe("Automated PR detection turned on");
    expect(run(false).sentence).toBe("Automated PR detection turned off");
  });

  it("describes repositories added to and removed from Always check", () => {
    const run = (from: string[], to: string[]) =>
      describeEvent(
        {
          ...unknown,
          entity_type: "github_settings",
          entity_id: "1",
          action: "github.settings_updated",
          changes: { always_check_repos: { from, to } },
        },
        new Map(),
      ).sentence;
    expect(run(["example-org/docs"], ["example-org/docs", "example-org/api"])).toBe(
      "Always check added example-org/api",
    );
    expect(run(["example-org/docs", "example-org/api"], ["example-org/docs"])).toBe(
      "Always check removed example-org/api",
    );
    expect(run(["example-org/docs"], ["example-org/api"])).toBe(
      "Always check added example-org/api; Always check removed example-org/docs",
    );
  });
});

describe("describeEvent app URL and email settings", () => {
  const run = (action: string, changes: Record<string, unknown>) =>
    describeEvent(
      { ...unknown, entity_type: "system_settings", entity_id: "1", action, changes },
      new Map(),
    );

  it("describes the app URL", () => {
    expect(
      run("system.app_url_updated", {
        app_url: { from: null, to: "https://releases.example.com" },
      }),
    ).toEqual({ sentence: "App URL set to https://releases.example.com", changes: [] });
    expect(
      run("system.app_url_updated", {
        app_url: { from: "https://a.example.com", to: "https://b.example.com" },
      }),
    ).toEqual({
      sentence: "App URL changed from https://a.example.com to https://b.example.com",
      changes: [],
    });
  });

  it("describes email settings with credentials only as set or cleared", () => {
    expect(
      run("email.settings_updated", {
        provider: { from: "resend", to: "ses" },
        ses_region: { from: null, to: "eu-west-1" },
        ses_access_key_id: { from: null, to: "…MPLE" },
        resend_api_key: "cleared",
        ses_secret_access_key: "set",
      }),
    ).toEqual({
      sentence: "Email provider changed from Resend to AWS SES",
      changes: [
        { field: "Region", from: "none", to: "eu-west-1" },
        { field: "Access key ID", from: "none", to: "…MPLE" },
        { field: "API key", from: "", to: "", note: "cleared" },
        { field: "Secret access key", from: "", to: "", note: "set" },
      ],
    });
    expect(
      run("email.settings_updated", {
        provider: { from: null, to: "resend" },
        email_from: { from: null, to: "RM <rm@example.com>" },
        resend_api_key: "set",
      }).sentence,
    ).toBe("Email provider set to Resend");
    expect(
      run("email.settings_updated", { provider: { from: "ses", to: "off" } }).sentence,
    ).toBe("Email turned off");
    expect(
      run("email.settings_updated", {
        email_from: { from: "A <a@example.com>", to: "B <b@example.com>" },
      }),
    ).toEqual({
      sentence: "Email settings changed",
      changes: [{ field: "From", from: "A <a@example.com>", to: "B <b@example.com>" }],
    });
  });
});

describe("describeEvent password reset and test email", () => {
  // The event's own subject names the user, even with no user list to look names up in.
  const run = (
    action: string,
    changes: Record<string, unknown> | null,
    withActor = true,
  ) =>
    describeEvent(
      { ...roleChange, action, changes, actor: withActor ? roleChange.subject : null },
      new Map(),
    );

  it("names the user, never their id", () => {
    expect(run("auth.password_reset_requested", null, false)).toEqual({
      sentence: "Password reset link requested for Tom Reid",
      changes: [],
    });
    expect(run("auth.password_reset_completed", null)).toEqual({
      sentence: "Tom Reid set a new password with a reset link",
      changes: [],
    });
    expect(run("email.test_sent", { to: "tom@example.com" })).toEqual({
      sentence: "Test email sent to tom@example.com",
      changes: [],
    });
    for (const action of [
      "auth.password_reset_requested",
      "auth.password_reset_completed",
      "email.test_sent",
    ]) {
      expect(run(action, null).sentence).not.toContain(TOM);
    }
  });
});

describe("AuditLogPage search", () => {
  function auditServer(seen: (string | null)[]) {
    signedIn();
    server.use(
      http.get("/api/v1/audit-events", ({ request }) => {
        const q = new URL(request.url).searchParams.get("q");
        seen.push(q);
        const items = q === "xyz" ? [] : [roleChange];
        return HttpResponse.json({ items, next_cursor: null });
      }),
    );
  }

  it("replaces the user dropdown with a search box", async () => {
    auditServer([]);
    renderWithProviders(<AuditLogPage refreshMs={60_000} />);
    await screen.findByText(/Tom Reid's role changed/);
    expect(screen.getByRole("searchbox", { name: "Search users" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "User" })).toBeNull();
  });

  it("sends the search once typing pauses, and Escape clears it", async () => {
    const seen: (string | null)[] = [];
    auditServer(seen);
    renderWithProviders(<AuditLogPage refreshMs={60_000} />);
    await screen.findByText(/Tom Reid's role changed/);
    const search = screen.getByRole("searchbox", { name: "Search users" });

    await userEvent.type(search, "andrew");
    await waitFor(() => expect(seen.at(-1)).toBe("andrew"));
    // Debounced: the half-typed name never reached the server.
    expect(seen.filter(Boolean)).not.toContain("andr");

    await userEvent.type(search, "{Escape}");
    expect(search).toHaveValue("");
    await waitFor(() => expect(seen.at(-1)).toBeNull());
  });

  it("shows a search-specific empty state with Clear search", async () => {
    auditServer([]);
    renderWithProviders(<AuditLogPage refreshMs={60_000} />);
    await screen.findByText(/Tom Reid's role changed/);
    const search = screen.getByRole("searchbox", { name: "Search users" });

    await userEvent.type(search, "xyz");
    expect(await screen.findByText("No events involving “xyz”")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(await screen.findByText(/Tom Reid's role changed/)).toBeInTheDocument();
  });
});

describe("AuditLogPage entity label", () => {
  it("names catalogue entities instead of showing their id", async () => {
    signedIn();
    const created = {
      ...unknown,
      id: 30,
      action: "component.created",
      entity_type: "component",
      entity_id: "714f8689-c369-4d1d-b642-3803091dc6c1",
      entity_label: "Slide Converter",
      changes: { name: "Slide Converter", description: "", deployment_method: "bamboo" },
    };
    server.use(
      http.get("/api/v1/audit-events", () =>
        HttpResponse.json({ items: [created], next_cursor: null }),
      ),
    );
    renderWithProviders(<AuditLogPage refreshMs={60_000} />);
    const row = (await screen.findByText("New component Slide Converter")).closest("tr")!;
    expect(within(row).getByText("component Slide Converter")).toBeInTheDocument();
    expect(within(row).queryByText(/714f8689/)).toBeNull();
  });
});

describe("describeEvent release actions", () => {
  const names = new Map<string, string>();
  const ownerRun = (action: string, changes: Record<string, unknown>) =>
    describeEvent(
      {
        ...unknown,
        action,
        entity_type: "release",
        entity_id: "r-1",
        entity_label: "1.4.0",
        changes,
      },
      names,
    );

  it("names the owner a release was created with", () => {
    expect(ownerRun("release.created", { version: "1.4.0", owner: "Ana Ruiz" })).toEqual({
      sentence: "Release 1.4.0 created with Ana Ruiz as owner",
      changes: [],
    });
    // Events from before owners keep their sentence.
    expect(ownerRun("release.created", { version: "1.4.0" }).sentence).toBe(
      "Release 1.4.0 created",
    );
  });

  it("names the branch a release was created on when it isn't the version", () => {
    expect(
      ownerRun("release.created", {
        version: "1.4.0",
        owner: "Ana Ruiz",
        branch: "release/1.4",
      }),
    ).toEqual({
      sentence: "Release 1.4.0 created on branch release/1.4 with Ana Ruiz as owner",
      changes: [],
    });
  });

  it("says when the release owner changed", () => {
    expect(
      ownerRun("release.updated", { owner: { from: "Dev Admin", to: "Ana Ruiz" } }),
    ).toEqual({ sentence: "Release 1.4.0 owner changed to Ana Ruiz", changes: [] });
    // Other fields changed in the same save stay as change lines.
    expect(
      ownerRun("release.updated", {
        owner: { from: "Dev Admin", to: "Ana Ruiz" },
        git_branch: { from: "", to: "release/1.4" },
      }),
    ).toEqual({
      sentence: "Release 1.4.0 owner changed to Ana Ruiz",
      changes: [{ field: "Git branch", from: "none", to: "release/1.4" }],
    });
  });

  it("reads a branch change as a sentence", () => {
    expect(
      ownerRun("release.updated", { branch: { from: "2701", to: "release/2701" } }),
    ).toEqual({ sentence: "Branch changed from 2701 to release/2701", changes: [] });
    expect(
      ownerRun("release.updated", {
        branch: { from: "2701", to: "release/2701" },
        detected_pull_requests_removed: ["example-org/example-repo#12"],
      }),
    ).toEqual({
      sentence: "Branch changed from 2701 to release/2701",
      changes: [
        {
          field: "Detected PRs removed",
          from: "none",
          to: "example-org/example-repo#12",
        },
      ],
    });
  });

  it("describes a component's repository change", () => {
    const lines = ownerRun("component.updated", {
      github_repo: { from: "", to: "example-org/example-repo" },
    });
    expect(lines.changes).toEqual([
      { field: "github_repo", from: "none", to: "example-org/example-repo" },
    ]);
  });

  it("describes a component's deployment order change", () => {
    const only = ownerRun("component.updated", { deployment_order: { from: 2, to: 3 } });
    expect(only.sentence).toMatch(/'s deployment order changed: 2 → 3$/);
    expect(only.changes).toEqual([]);
    expect(
      ownerRun("component.updated", { deployment_order: { from: 2, to: null } }).sentence,
    ).toMatch(/'s deployment order changed: 2 → Not set$/);
    const both = ownerRun("component.updated", {
      description: { from: "", to: "Public API" },
      deployment_order: { from: null, to: 1 },
    });
    expect(both.changes).toContainEqual({
      field: "deployment_order",
      from: "Not set",
      to: "1",
    });
  });

  it("gives a destination's planned date when it was added with one", () => {
    expect(
      ownerRun("release.destination_added", {
        destination: "Australia",
        planned_on: "2026-12-09",
      }).sentence,
    ).toBe(
      `Australia added to release 1.4.0, planned for ${formatPlannedDate("2026-12-09")}`,
    );
    // No date, or an event from before dates were recorded: the existing sentence.
    expect(
      ownerRun("release.destination_added", {
        destination: "Australia",
        planned_on: null,
      }).sentence,
    ).toBe("Australia added to release 1.4.0");
    expect(
      ownerRun("release.destination_added", { destination: "Australia" }).sentence,
    ).toBe("Australia added to release 1.4.0");
  });

  it("describes release actions", () => {
    const run = (
      action: string,
      changes: Record<string, unknown>,
      label: string | null = "1.4.0",
    ) =>
      describeEvent(
        {
          ...unknown,
          action,
          entity_type: "release",
          entity_id: "r-1",
          entity_label: label,
          changes,
        },
        names,
      );

    expect(run("release.created", { version: "1.4.0", git_branch: "" })).toEqual({
      sentence: "Release 1.4.0 created",
      changes: [],
    });
    expect(run("release.created", { version: "1.4.0" }, null).sentence).toBe(
      "Release 1.4.0 created",
    );
    expect(run("release.cancelled", { reason: "Pulled" }).sentence).toBe(
      "Release 1.4.0 cancelled: Pulled",
    );
    expect(
      run("release.reopened", {
        reason: "Back on",
        status: { from: "cancelled", to: "planning" },
      }).sentence,
    ).toBe("Release 1.4.0 reopened: Back on");

    const updated = run("release.updated", {
      git_branch: { from: "", to: "release/1.4" },
      summary_md: { from: "a", to: "b" },
    });
    expect(updated.sentence).toBe("Release 1.4.0 updated");
    expect(updated.changes).toEqual([
      { field: "Git branch", from: "none", to: "release/1.4" },
      { field: "Summary", from: "", to: "", note: "changed" },
    ]);

    expect(
      run("release.link_added", { label: "Notes", url: "https://x.test" }).sentence,
    ).toBe('Link "Notes" added to release 1.4.0');
    expect(run("release.link_removed", { label: "Notes" }).sentence).toBe(
      'Link "Notes" removed from release 1.4.0',
    );
    const renamed = run("release.link_updated", {
      label: { from: "Notes", to: "Release notes" },
      url: { from: "https://a.test", to: "https://b.test" },
    });
    expect(renamed.sentence).toBe('Link "Release notes" updated on release 1.4.0');
    expect(renamed.changes.map((c) => c.field)).toEqual(["Label", "URL"]);
    expect(
      run("release.link_updated", {
        url: { from: "https://a.test", to: "https://b.test" },
      }).sentence,
    ).toBe("Link updated on release 1.4.0");
    const urlOnly = run("release.link_updated", {
      url: { from: "https://a.test", to: "https://b.test" },
      link: "Notes",
    });
    expect(urlOnly.sentence).toBe('Link "Notes" updated on release 1.4.0');
    expect(urlOnly.changes.map((c) => c.field)).toEqual(["URL"]);

    // PRs replaced links: older link events above still read as they did.
    expect(
      run("release.pull_request_added", {
        pull_request: "example-org/core#11057",
        url: "https://github.com/example-org/core/pull/11057",
      }),
    ).toEqual({
      sentence: "PR example-org/core#11057 added to release 1.4.0",
      changes: [],
    });
    expect(
      run("release.pull_request_updated", {
        pull_request: { from: "example-org/secrets#217", to: "example-org/secrets#218" },
      }),
    ).toEqual({
      sentence:
        "PR example-org/secrets#217 changed to example-org/secrets#218 on release 1.4.0",
      changes: [],
    });
    expect(
      run("release.pull_request_removed", { pull_request: "example-org/core#11057" }),
    ).toEqual({
      sentence: "PR example-org/core#11057 removed from release 1.4.0",
      changes: [],
    });
    expect(
      run("release.updated", {
        label: { from: "a", to: "b" },
        status: { from: "planning", to: "cancelled" },
        reason: "Pulled",
      }).changes.map((c) => c.field),
    ).toEqual(["Label", "Status", "Reason"]);

    // A long summary change is never printed; the line only says it changed.
    const longText = "Deploy the billing service. ".repeat(40);
    const long = run("release.updated", { summary_md: { from: "", to: longText } });
    expect(long.changes).toEqual([
      { field: "Summary", from: "", to: "", note: "changed" },
    ]);
    expect(JSON.stringify(long)).not.toContain("billing");

    expect(run("release.component_added", { component: "API" }).sentence).toBe(
      "API added to release 1.4.0",
    );
    expect(run("release.component_removed", { component: "API" }).sentence).toBe(
      "API removed from release 1.4.0",
    );
  });

  it("describes runbook actions", () => {
    const run = (action: string, changes: Record<string, unknown>) =>
      describeEvent(
        {
          ...unknown,
          action,
          entity_type: "release",
          entity_id: "r-1",
          entity_label: "1.4.0",
          changes,
        },
        names,
      );

    expect(
      run("release.destination_added", { destination: "Production", steps: 5 }),
    ).toEqual({ sentence: "Production added to release 1.4.0", changes: [] });
    expect(run("release.destination_removed", { destination: "Production" })).toEqual({
      sentence: "Production removed from release 1.4.0",
      changes: [],
    });

    expect(
      run("release.destination_planned", {
        destination: "Production",
        planned_on: { from: null, to: "2026-12-04" },
      }).sentence,
    ).toBe(`Production planned for ${formatPlannedDate("2026-12-04")}`);
    expect(
      run("release.destination_planned", {
        destination: "UAT",
        planned_on: { from: "2026-12-04", to: "2027-01-15" },
      }).sentence,
    ).toBe(`UAT planned for ${formatPlannedDate("2027-01-15")}`);
    const cleared = run("release.destination_planned", {
      destination: "UAT",
      planned_on: { from: "2026-12-04", to: null },
    });
    expect(cleared).toEqual({
      sentence: "UAT no longer has a planned date",
      changes: [],
    });

    expect(
      run("release.component_destinations_changed", {
        component: "API",
        destinations: { from: "All", to: ["UAT", "Production"] },
      }),
    ).toEqual({ sentence: "API now goes to UAT, Production", changes: [] });
    expect(
      run("release.component_destinations_changed", {
        component: "API",
        destinations: { from: ["UAT"], to: "All" },
      }).sentence,
    ).toBe("API now goes to all destinations");
    expect(
      run("release.component_destinations_changed", {
        component: "Web App",
        destinations: { from: ["UAT"], to: [] },
      }).sentence,
    ).toBe("Web App now goes to no destinations");

    expect(
      run("release.step_added", { step: "Smoke test", destinations: ["UAT", "Prod"] }),
    ).toEqual({ sentence: 'Step "Smoke test" added to UAT, Prod', changes: [] });
    expect(
      run("release.step_removed", { step: "Smoke test", destination: "UAT" }),
    ).toEqual({ sentence: 'Step "Smoke test" removed from UAT', changes: [] });

    const updated = run("release.step_updated", {
      title: { from: "Smoke", to: "Smoke test" },
      instructions_md: { from: "a", to: "b" },
      notes_md: { from: "", to: "c" },
      phase: { from: "deployment", to: "post_deployment" },
      pipeline_url: {
        from: "",
        to: "https://dev.azure.com/o/p/_build/results?buildId=1",
      },
      step: "Smoke test",
      destination: "UAT",
    });
    expect(updated.sentence).toBe('Step "Smoke test" updated in UAT');
    expect(updated.changes).toEqual([
      { field: "Title", from: "Smoke", to: "Smoke test" },
      { field: "Instructions", from: "", to: "", note: "changed" },
      { field: "Notes", from: "", to: "", note: "changed" },
      { field: "Phase", from: "Deployment", to: "Post-deployment" },
      {
        field: "Azure DevOps Pipeline URL",
        from: "none",
        to: "https://dev.azure.com/o/p/_build/results?buildId=1",
      },
    ]);
    expect(updated.changes.map((c) => c.field)).not.toContain("step");
    expect(updated.changes.map((c) => c.field)).not.toContain("destination");

    expect(
      run("release.steps_reordered", { destination: "UAT", phase: "pre_deployment" })
        .sentence,
    ).toBe("Pre-deployment steps reordered in UAT");
    expect(
      run("release.steps_reordered", { destination: "UAT", phase: "deployment" })
        .sentence,
    ).toBe("Deployment steps reordered in UAT");
    expect(
      run("release.steps_reordered", { destination: "UAT", phase: "post_deployment" })
        .sentence,
    ).toBe("Post-deployment steps reordered in UAT");
  });

  it("describes step status changes and completion", () => {
    const run = (action: string, changes: Record<string, unknown>) =>
      describeEvent(
        {
          ...unknown,
          action,
          entity_type: "release",
          entity_id: "r-1",
          entity_label: "1.4.0",
          changes,
        },
        names,
      );
    const tick = (from: string, to: string, reason?: string) =>
      run("release.step_status_changed", {
        step: "Smoke test",
        destination: "UAT",
        status: { from, to },
        ...(reason ? { reason } : {}),
      });

    expect(tick("not_started", "done")).toEqual({
      sentence: 'Step "Smoke test" done in UAT',
      changes: [],
    });
    expect(tick("not_started", "in_progress").sentence).toBe(
      'Step "Smoke test" started in UAT',
    );
    expect(tick("failed", "in_progress").sentence).toBe(
      'Step "Smoke test" retried in UAT',
    );
    expect(tick("done", "in_progress").sentence).toBe(
      'Step "Smoke test" back in progress in UAT',
    );
    expect(tick("in_progress", "skipped", "Not needed")).toEqual({
      sentence: 'Step "Smoke test" skipped in UAT: Not needed',
      changes: [],
    });
    expect(tick("in_progress", "failed", "403 from API").sentence).toBe(
      'Step "Smoke test" failed in UAT: 403 from API',
    );
    expect(tick("failed", "done").sentence).toBe('Step "Smoke test" done in UAT');
    expect(tick("skipped", "not_started").sentence).toBe(
      'Step "Smoke test" reset to not started in UAT',
    );
    expect(
      run("release.started", { status: { from: "ready", to: "in_progress" } }),
    ).toEqual({ sentence: "Release 1.4.0 started", changes: [] });
    expect(
      run("release.completed", { status: { from: "in_progress", to: "completed" } }),
    ).toEqual({ sentence: "Release 1.4.0 marked complete", changes: [] });
    expect(
      run("release.marked_ready", { status: { from: "planning", to: "ready" } }),
    ).toEqual({ sentence: "Release 1.4.0 marked ready", changes: [] });
    expect(
      run("release.returned_to_planning", { status: { from: "ready", to: "planning" } }),
    ).toEqual({ sentence: "Release 1.4.0 moved back to planning", changes: [] });
  });
});

describe("describeEvent release emails", () => {
  const event = (action: string, changes: object) =>
    ({
      ...unknown,
      actor: null,
      entity_type: "release",
      entity_id: "r-1",
      action,
      changes,
    }) as Parameters<typeof describeEvent>[0];
  const run = (action: string, changes: object) =>
    describeEvent(event(action, changes), new Map());

  it("names no person as the sender", () => {
    expect(actorLabel(event("release.email_sent", {}))).toBe("system");
  });

  it("words release emails", () => {
    const sent = (email: string, changes: Record<string, unknown>) =>
      run("release.email_sent", { email, failed: [], configured: true, ...changes });
    const masked = (...names: string[]) => names.map((n) => `${n}***@example.com`);

    expect(sent("ready", { sent: 6, total: 6 })).toEqual({
      sentence: "Ready email sent to 6 addresses",
      changes: [],
    });
    expect(sent("created", { sent: 1, total: 1 }).sentence).toBe(
      "New release email sent to 1 address",
    );
    expect(sent("ready_again", { sent: 2, total: 2 }).sentence).toBe(
      "Ready again email sent to 2 addresses",
    );
    expect(sent("ready", { sent: 5, total: 6, failed: masked("s") }).sentence).toBe(
      "Ready email sent to 5 of 6 addresses. Not sent to s***@example.com.",
    );
    expect(sent("ready", { sent: 4, total: 6, failed: masked("s", "p") }).sentence).toBe(
      "Ready email sent to 4 of 6 addresses. Not sent to s***@example.com and p***@example.com.",
    );
    expect(
      sent("planning", { sent: 1, total: 6, failed: masked("a", "b", "c", "d", "e") })
        .sentence,
    ).toBe(
      "Back in planning email sent to 1 of 6 addresses. Not sent to a***@example.com, b***@example.com, c***@example.com and 2 more.",
    );
    expect(
      sent("cancelled", { sent: 0, total: 6, failed: masked(..."abcdef") }).sentence,
    ).toBe("Cancelled email not sent to any of 6 addresses");
    expect(sent("cancelled", { sent: 0, total: 1, failed: masked("s") }).sentence).toBe(
      "Cancelled email not sent to s***@example.com",
    );
    expect(sent("ready", { sent: 0, total: 6, configured: false }).sentence).toBe(
      "Ready email not sent: email isn't set up",
    );
  });

  it("words changes to the release emails list", () => {
    const list = (added: string[], removed: string[]) =>
      run("release_emails.updated", { added, removed });

    expect(list(["sam@example.com"], ["pat@example.com"])).toEqual({
      sentence: "Release emails added sam@example.com; removed pat@example.com",
      changes: [],
    });
    expect(list(["ann@example.com", "sam@example.com"], []).sentence).toBe(
      "Release emails added ann@example.com, sam@example.com",
    );
    expect(list([], ["pat@example.com"]).sentence).toBe(
      "Release emails removed pat@example.com",
    );
  });
});
