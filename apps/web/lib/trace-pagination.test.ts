import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TracePagination } from "../components/trace-pagination.js";

const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
const firstPage = `/traces/${traceId}`;
const nextPage = `${firstPage}?cursor=cursor_next_page`;

function render(hasPreviousPage: boolean, nextCursor: string | undefined) {
  return renderToStaticMarkup(
    createElement(TracePagination, { traceId, hasPreviousPage, nextCursor }),
  );
}

describe("trace pagination navigation", () => {
  it("offers only the next page on the first page of a longer trace", () => {
    const markup = render(false, "cursor_next_page");
    expect(markup).toContain(`href="${nextPage}"`);
    expect(markup).toContain("Next page");
    expect(markup).not.toContain("Back to first page");
    expect(markup.match(/<a\b/g)).toHaveLength(1);
  });

  it("keeps the first-page link available alongside the next page on middle pages", () => {
    const markup = render(true, "cursor_next_page");
    expect(markup).toContain('<nav aria-label="Trace pages"');
    expect(markup).toContain(`href="${firstPage}"`);
    expect(markup).toContain("Back to first page");
    expect(markup).toContain(`href="${nextPage}"`);
    expect(markup).toContain("Next page");
    expect(markup.match(/<a\b/g)).toHaveLength(2);
  });

  it("offers only the first page on the last page of a longer trace", () => {
    const markup = render(true, undefined);
    expect(markup).toContain(`href="${firstPage}"`);
    expect(markup).toContain("Back to first page");
    expect(markup).not.toContain("Next page");
    expect(markup.match(/<a\b/g)).toHaveLength(1);
  });

  it("renders no navigation for a single-page trace", () => {
    expect(render(false, undefined)).toBe("");
  });
});
