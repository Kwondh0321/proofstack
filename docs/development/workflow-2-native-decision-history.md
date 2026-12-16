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

The publication envelope binds the exact decision reference, scope and lexical decision cut.
The retry identity binds the original request and accountable publisher without replacing the
original authentication receipt or decision cut. The internal storage adapter inserts the record
and its event in a single SQL statement. An outbox key collision rolls back that statement. An
exact retry verifies the retained event before returning the first receipt. The adapter requires
the caller's exact READ COMMITTED scope and a separately authorized, guarded publication context.

The publisher source reader rechecks the original OIDC session or private service credential and
holds its guards on the same client. It locks and reads the exact original input and complete
installation target selection, checks the active publisher list and candidate target, and rejects
candidate or policy authors as publishers. This step requires a valid input and live credential at
the captured native cut.

The original evaluation actor reader recomputes the retained result and routes reads for sealed
source records through the owning policy readers. It compares each full-body digest and original
receipt instant before extracting fixed actor fields. The independent publisher reader takes the
policy metadata guard and checks the migration ledger on the same client. It follows every planned
request from the retained input to its exact completed job, snapshot and result. It rejects an
unavailable evaluation, an incomplete evaluator inventory or a publisher present in any original
evaluator inventory. Current approval and control authority are still required for final publication.

Review census acquisition takes the native approval and reviewer guards on that same client before
enumerating exact normal approval and rule exception subjects. Subjects come from the original
candidate, selection, policy rules and sealed evaluation. Each subject retains its complete approval
and revocation history. The reader resolves each distinct reviewer's target root and lifecycle once
and preserves absent roots. These inventories require current grant, credential and control checks
before a publication cut can be resolved.

The exception control reader retains each original approval digest, control index and descriptor
and acquires all referenced artifact guards before reading catalog rows. It reads each physical
catalog once and returns only the sanitized metadata, ownership and validated full-record digest.
Missing or mismatched catalogs remain explicit. Content verification runs separately outside the
guarded transaction. A later publication step must compare that verified content's catalog and
receipt with the guarded observation. The content reader releases the discovery transaction before
opening any object, reserves bytes before the read, and requires the publisher's artifact capability
at discovery and recheck. Its process-local capture binds the authenticated request and original
verification budget. Final acquisition pairs it with fresh guarded catalogs by exact approval digest,
control index and descriptor. Current controls and review authority still need evaluation before a
decision can be written.

The policy-cut reader holds each original policy version's native guard before reading its
record and terminal history. It verifies exact supersession lineage, obtains the database time
after those reads, and re-evaluates installation selection and publisher authority at that cut.
It rejects the exact original-input or publisher-credential expiry boundary. Withdrawn,
superseded, expired and unavailable policies remain explicit inputs to the decision engine.

The final cut reads the recovery epoch under the existing metadata guard. It retains each complete
original job graph, snapshot pages, validated result, deciding attempt and sealed prerequisite facts
alongside actor provenance. An older result stays historical and is marked stale for decision
computation. A future result epoch or an invalid native epoch aborts acquisition.

Before that cut the publisher guards each exact OIDC session named by an original rule-exception
review. It derives and guards the owning identity binding, then reads the session again. Reused
bindings are read once. Missing sessions and inactive grants remain available to the subsequent
exception eligibility calculation as explicit observations.

The exception quorum reader applies the requirement from the exact installation selection to a
known waivable violation from a current, applicable evaluation. It binds the retained exception
approvals to their original reviewers, current authority histories and the associated control
observations. Reviewer basis verification and final decision publication remain separate gates.

The native integration suite uses an isolated PostgreSQL database and fixture inserts to exercise
tenant collisions, row isolation, immutable history, wrong canonical material and missing inputs.
Production publication still requires the guarded publisher, canonical outbox intent, owning
evaluation and approval evidence, dedicated grants, and recovery and contributor acceptance defined
by the [C4 entry audit](workflow-2-decision-entry-audit.md). This migration grants no runtime read
or mutation privileges on the new table.
