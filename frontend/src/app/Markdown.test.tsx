import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

describe("Markdown", () => {
  it("renders lists, inline code and code blocks", () => {
    const { container } = render(
      <Markdown source={"- first\n- second with `inline`\n\n```\nnpm run build\n```"} />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(container.querySelector("li code")).toHaveTextContent("inline");
    expect(container.querySelector("pre code")).toHaveTextContent("npm run build");
    expect(container.firstElementChild).toHaveClass("markdown");
  });

  it("sanitizes hostile markdown", () => {
    const { container } = render(
      <Markdown
        source={
          '<script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n<img src=x onerror="alert(1)">'
        }
      />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).not.toContain("alert(1)");
    expect(container.textContent).not.toContain("<script>");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[onerror]")).toBeNull();
    const bad = screen.getByText("bad");
    expect(bad.closest("a")?.getAttribute("href") ?? null).toBeNull();
  });

  it("opens links safely", () => {
    render(
      <Markdown
        source={
          "[docs](https://example.com/x) and [mail](mailto:a@b.co) and [rel](/local)"
        }
      />,
    );
    for (const name of ["docs", "mail"]) {
      const link = screen.getByRole("link", { name });
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(screen.queryByRole("link", { name: "rel" })).toBeNull();
  });

  it("never renders images", () => {
    const { container } = render(
      <Markdown source={"![x](javascript:alert(1))\n\n![y](https://e.com/a.png)"} />,
    );
    expect(container.querySelector("img")).toBeNull();
  });

  it.each([
    ["mixed case", "[l](JaVaScRiPt:alert(1))"],
    ["leading space", "[l]( javascript:alert(1))"],
    ["data url", "[l](data:text/html,<b>x</b>)"],
    ["reference style", "[l][r]\n\n[r]: javascript:alert(1)"],
  ])("renders no link for hostile %s href", (_name, source) => {
    const { container } = render(<Markdown source={source} />);
    expect(container.querySelector("a")).toBeNull();
  });
});
