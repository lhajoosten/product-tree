# Product Tree · Workspace 02 integration review

**Keep #507 open.** The product routes support planning, inspection and a revision-bound review of eligible non-code work. A controlled response can demonstrate a UI transition. It cannot establish an agent claim, a provider verdict or a live release.

## Compare the same task

These are **projected control activations from source**, comparing the prior workspace with #504–#506. No timed sessions, click telemetry or physical key counts are implied. Count a button, disclosure, checkbox, committed select value, confirmation or Escape once. Exclude scrolling, focus traversal, text entry and network waits. For keyboard review, Tab to controls, use Space for checkboxes, arrows to choose options and Enter to activate. Repeat with pointer or touch.

| Starting point and goal                                                             | Prior path                                                             | Updated path                                                                                          |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Open PBI inspector → read execution events                                          | **3** · Open full PBI → Actions and history → History                  | **1** · Execution … History                                                                           |
| Open inspector over the whole Backlog at 390 px → assigned release readiness        | **3** · Close details → Releases → View scope for the assigned release | **1** · Select the release name in the inspector                                                      |
| Whole Backlog → assign two unscheduled PBIs to one release, ending back in the list | **4** · Pick Release for each row and confirm each change              | **8** · Select PBIs → two checkboxes → Edit planning → Change to Release → destination → Apply → Done |

The inline path remains available. Batch planning trades extra steps on small selections for one preview and one confirmation. For _n_ eligible rows and no errors, inline release assignment takes _2n_ activations and the batch takes _n + 6_. The batch saves activations from seven rows onward. Neither path reduces the number of membership writes.

## Review one PBI end to end

Start with [#508](https://github.com/lhajoosten/product-tree/pull/508) for navigation, filters and the inspector. The follow-up builds on that branch. Check [the API field map](docs/execution-handoff.md) before enabling any additional execution actions.

The [browser walkthrough](e2e/synchronized-work.pw.ts) uses controlled Meal Picker responses. Search for **plan, start, revise evidence**. Track **Send a VAT invoice** under Ordering → Checkout by its generated PBI ID. The same record stays in Payment recovery throughout.

1. In Backlog, select the invoice and preview release Checkout 1.4. Apply the release change and open Sprints → List.
2. Open that invoice, choose Start work and confirm. The fixture starts with an eligible PBI. There is no claim step. The server has no authoritative claim field (#30).
3. Submit the first runbook. Request changes to include the original invoice number. Check that the reason is visible, then submit revision 2 of the runbook against the unchanged specification.
4. Read the updated evidence. Confirm implementation explicitly. The fixture models permitted actions under a solo policy. It does not establish separation between reviewer and implementer.
5. Follow the assigned release to Whole release. The PBI still awaits approval. Return to Sprints and check the same sprint, List mode and PBI ID.

## Additional checks

- **Context** — Open a deep link, switch between the board and lists, use Back and switch product. In a long backlog, return through the Explorer and compare the selected row, keyboard focus and scroll position. Reveal hidden work without writing or widening the active feature.
- **Planning** — Cancel a preview with no writes, then force a conflict on one of two assignments. Only that assignment is retried. Compare the original ordering, feature, estimates, sprint membership and untouched refund. Check changed estimates, a lost response and viewer permissions in [the planning tests](src/features/products/components/BatchPlanning.test.tsx).
- **Review** — Check stale revision recovery, offline and pending controls, denial after cached success and missing evidence. The [handoff tests](src/features/products/components/InspectorHandoff.test.tsx) also cover action permissions and refreshed specification revisions.
- **Layout** — The browser suite captures the board and inspector at 390, 820 and 1440 px in both themes. It checks long text, overflow, Escape and focus return. The loading suite also compares the header and body positions before and after loading at 320 px.

## Reproduce from the frontend directory

```sh
pnpm typecheck && pnpm lint && pnpm format:check
pnpm test --maxWorkers=2
pnpm check:bones
pnpm exec vite build
pnpm test:browser --workers=2 synchronized-work loading.pw --reporter=html
```

Open the Playwright report for the planning, evidence and responsive screenshots. The review PR records the broader regression run and environment.

## Keep open before integration

- [ ] Measure keyboard and pointer counts in user sessions, independently of the projections above.
- [ ] Verify on the pinned browser and live API. Test conflicting claims under #30 and a failed provider check followed by trusted new evidence under #86 and #91–#93. Test release acceptance (#27) separately from publication authorization (#28).
- [ ] Account for concurrent estimate changes. Planning rechecks estimates before a batch and on conflict or retry. A change during successful writes can still occur because the API does not accept an expected estimate.
