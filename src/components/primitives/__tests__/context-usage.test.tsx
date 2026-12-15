import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  ContextUsage,
  contextUsageLevel,
  formatContextPercentage,
} from "../context-usage";

describe("formatContextPercentage", () => {
  it("rounds to a whole number", () => {
    expect(formatContextPercentage(42)).toBe("42%");
    expect(formatContextPercentage(42.4)).toBe("42%");
    expect(formatContextPercentage(12.5)).toBe("13%");
    expect(formatContextPercentage(1)).toBe("1%");
    expect(formatContextPercentage(99.6)).toBe("100%");
    expect(formatContextPercentage(100)).toBe("100%");
  });

  it("shows <1% for anything above 0 and below 1", () => {
    expect(formatContextPercentage(0.001)).toBe("<1%");
    expect(formatContextPercentage(0.4)).toBe("<1%");
    expect(formatContextPercentage(0.999)).toBe("<1%");
  });

  it("shows 0% for zero, and for a value that is not a usable percentage", () => {
    expect(formatContextPercentage(0)).toBe("0%");
    expect(formatContextPercentage(-3)).toBe("0%");
    expect(formatContextPercentage(Number.NaN)).toBe("0%");
  });

  it("does not cap the text at 100", () => {
    expect(formatContextPercentage(120)).toBe("120%");
  });
});

describe("contextUsageLevel", () => {
  it("is ok below 80", () => {
    expect(contextUsageLevel(0)).toBe("ok");
    expect(contextUsageLevel(42)).toBe("ok");
    expect(contextUsageLevel(79.99)).toBe("ok");
  });

  it("is a warning from 80 up to 95", () => {
    expect(contextUsageLevel(80)).toBe("warning");
    expect(contextUsageLevel(94.99)).toBe("warning");
  });

  it("is danger from 95", () => {
    expect(contextUsageLevel(95)).toBe("danger");
    expect(contextUsageLevel(100)).toBe("danger");
    expect(contextUsageLevel(120)).toBe("danger");
  });
});

describe("ContextUsage", () => {
  /** The coloured bar inside the meter's track. */
  const fill = () => screen.getByRole("meter").firstElementChild as HTMLElement;

  it("renders nothing when it has neither value", () => {
    expect(render(<ContextUsage />).container).toBeEmptyDOMElement();
    expect(
      render(<ContextUsage percentage={null} cost={null} />).container
    ).toBeEmptyDOMElement();
    expect(
      render(<ContextUsage percentage={undefined} cost={undefined} />).container
    ).toBeEmptyDOMElement();
  });

  it("renders the meter and percentage alone", () => {
    const { container } = render(<ContextUsage percentage={42} />);

    expect(screen.getByText("Context 42%")).toBeInTheDocument();
    expect(screen.getByRole("meter")).toBeInTheDocument();
    expect(fill().style.width).toBe("42%");
    expect(container.textContent).not.toContain("$");
  });

  it("renders the cost alone, without a meter", () => {
    render(<ContextUsage cost={1.5} />);

    expect(screen.getByText("$1.50")).toBeInTheDocument();
    expect(screen.queryByRole("meter")).toBeNull();
    expect(screen.queryByText(/Context/)).toBeNull();
  });

  it("renders both", () => {
    render(<ContextUsage percentage={42} cost={0.0042} />);

    expect(screen.getByText("Context 42%")).toBeInTheDocument();
    expect(screen.getByRole("meter")).toBeInTheDocument();
    // formatCurrency keeps four decimals for a sub-cent amount.
    expect(screen.getByText("$0.0042")).toBeInTheDocument();
  });

  it("treats zero as a value, for both parts", () => {
    render(<ContextUsage percentage={0} cost={0} />);

    expect(screen.getByText("Context 0%")).toBeInTheDocument();
    expect(fill().style.width).toBe("0%");
    expect(screen.getByText("$0.00")).toBeInTheDocument();
  });

  it("shows <1% for a percentage above 0 and below 1", () => {
    render(<ContextUsage percentage={0.4} />);

    expect(screen.getByText("Context <1%")).toBeInTheDocument();
    expect(fill().style.width).toBe("0.4%");
  });

  it("caps the fill and the meter's value at 100 while the text shows 120%", () => {
    render(<ContextUsage percentage={120} />);

    expect(screen.getByText("Context 120%")).toBeInTheDocument();
    expect(fill().style.width).toBe("100%");
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "100");
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuetext", "120%");
  });

  it("uses the default colour below 80", () => {
    render(<ContextUsage percentage={79} />);

    expect(fill()).toHaveClass("bg-primary");
    expect(screen.getByText("Context 79%").parentElement).toHaveAttribute("data-level", "ok");
  });

  it("uses the warning colour from 80", () => {
    render(<ContextUsage percentage={80} />);

    expect(fill()).toHaveClass("bg-amber-500");
    expect(fill()).not.toHaveClass("bg-primary");
    expect(screen.getByText("Context 80%")).toHaveClass("text-amber-600");
    expect(screen.getByText("Context 80%").parentElement).toHaveAttribute(
      "data-level",
      "warning"
    );
  });

  it("uses the destructive colour from 95", () => {
    render(<ContextUsage percentage={95} />);

    expect(fill()).toHaveClass("bg-destructive");
    expect(fill()).not.toHaveClass("bg-amber-500");
    expect(screen.getByText("Context 95%")).toHaveClass("text-destructive");
    expect(screen.getByText("Context 95%").parentElement).toHaveAttribute(
      "data-level",
      "danger"
    );
  });

  it("describes the meter to assistive technology", () => {
    render(<ContextUsage percentage={12.5} />);

    const meter = screen.getByRole("meter", { name: "Context window used" });
    expect(meter).toHaveAttribute("aria-valuemin", "0");
    expect(meter).toHaveAttribute("aria-valuemax", "100");
    expect(meter).toHaveAttribute("aria-valuenow", "12.5");
    expect(meter).toHaveAttribute("aria-valuetext", "13%");
  });

  it("passes className to the root element", () => {
    const { container } = render(<ContextUsage percentage={10} className="ml-auto" />);

    expect(container.firstElementChild).toHaveClass("ml-auto");
  });
});
