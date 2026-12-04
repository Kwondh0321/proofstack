import Link from "next/link";
import { createElement } from "react";

export function TracePagination({
  traceId,
  hasPreviousPage,
  nextCursor,
}: {
  readonly traceId: string;
  readonly hasPreviousPage: boolean;
  readonly nextCursor: string | undefined;
}) {
  if (!hasPreviousPage && !nextCursor) return null;

  return createElement(
    "nav",
    { "aria-label": "Trace pages", className: "trace-pagination" },
    hasPreviousPage
      ? createElement(
          Link,
          { className: "secondary-action", href: `/traces/${encodeURIComponent(traceId)}` },
          "Back to first page",
        )
      : null,
    nextCursor
      ? createElement(
          Link,
          {
            className: "secondary-action",
            href: `/traces/${encodeURIComponent(traceId)}?cursor=${encodeURIComponent(nextCursor)}`,
          },
          "Next page",
        )
      : null,
  );
}
