# Workflow 2 native decision history

[한국어](workflow-2-native-decision-history.ko.md)

Migration `0074` defines an append-only decision record with forced tenant, project and
environment isolation. The exact input ID and digest reference the original decision input in
the same scope. The normalized scope and identities must match the stored JSON, and the canonical
UTF-8 preimage must match both the JSON and the stored SHA-256.

The supplied-client reader uses one already-authorized PostgreSQL transaction to obtain the
decision and its original input graph. It checks the exact reference, planned evaluations and
ordered rule inventory using the existing verification budget. A missing decision returns
`null`. A mismatched digest, missing retained input or altered graph fails verification. For an
evaluated finding, the reader resolves the original job by its request and recomputes its sealed
result at the decision cut. Every retained original rule outcome must match. Unavailable findings
retain their historical state even if an evaluation completed later.

The native integration suite uses an isolated PostgreSQL database and fixture inserts to exercise
tenant collisions, row isolation, immutable history, wrong canonical material and missing inputs.
Production publication still requires the guarded publisher, canonical outbox intent, owning
evaluation and approval evidence, dedicated grants, and recovery and contributor acceptance defined
by the [C4 entry audit](workflow-2-decision-entry-audit.md). This migration grants no runtime read
or mutation privileges on the new table.
