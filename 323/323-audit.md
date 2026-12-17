# Interaction audit for #323

Baseline e79b4be. The linked PR identifies the tested revision. Use the paired captures with the control inventory. All accounts, products and writes are local fixtures.

## Reading the inventory

Each row groups a fixture label, route family, enclosing landmark or row, element and style. Digits and IDs are normalized. The most compact observed rectangle is given in CSS pixels. Insets measure the space from the control to its immediate parent on all four sides, including siblings. They are not CSS padding values. The event column distinguishes observed actions from controls that were only rendered. The variant column includes targeted activation probes and combines identical styles across fixtures, including active router links. A click event alone does not establish a successful mutation. The browser journeys assert results, rejected writes, focus return, disabled controls and access changes.

## Findings and reproduction

| Screen and action | Baseline | Resolution in #323 |
| --- | --- | --- |
| Owner, workspace Products, hover Members at 320, 768 and 1440 | Rectangular background met the label without inline padding | Match product tabs with a text highlight and 4px horizontal padding. Menu rows retain the larger rounded hover background. |
| Owner, product backlog, tab into Open or an Explorer row, 320 to 1440 where visible | A 2px outline with 4px offset crossed adjacent controls and the 4px filter inset | Inset grouped outlines by 2px. Click inside Open, then in the gutter. Only the first click changes the selection. Disabled rank controls retain keyboard focus without moving work. |
| Owner, workspace list, tab into first or last link | Outer focus ring clipped by rounded list | Draw inside the row. |
| Signed out, enrollment and recovery return links at 1280, owner in branch breadcrumbs and sprint reference links | Standalone actions as small as 16 to 23px high | Minimum 24px target. Preserve inline prose links and larger touch controls. |
| Owner, successful change, dismiss confirmation | 20px square at toast corner | 24px square. The corner overlap belongs to the dismiss control and keeps message content clear. |

Light and dark layout probes at 320, 820 and 1440 covered security, profile, account, join, products, settings, members, structure, releases, backlog, sprint and detail. They checked the centers and four interior edge points of 1,040 visible instances, with no adjacent hits or page overflow. The full journeys additionally cover account entry and recovery, role changes, menus, creation, dialogs, long labels, panel dismissal, conflicts, keyboard focus return and loading states. The underlined product name in a duplicate-name alert wraps as part of a sentence. It remains inline by design.

V2 has no workspace membership navigation. Compare its main tabs with the workspace tabs, and its card identifier with the independently linked app reference. The application preserves disabled priority slots. At 820px Explorer remains docked in the application and collapses in V2. At 320px the application keeps the full creation target on a separate line.

The checks sampled repeated controls across layouts. Native device prompts, OS menus, physical touch hardware and every possible combination of data, role and state were outside this Chromium run. Touch emulation and keyboard replay supplement the ordinary pointer journeys. Each is a separate run. No external credentials or live writes were used.

Across 108 observed style variants, both input paths were exercised. The React Aria close button uses keyboard press handling, so the DOM click column records pointer only. A dedicated Enter test asserted that the inspector closed. The 320px touch runs started from fresh documents in each theme and opened and closed Explorer, tapped filter padding, opened an item and dismissed the inspector. Some exploratory probes based on position skipped controls when the order changed. Named probes and focused journeys covered the remaining variants. The matrix records the evidence per fixture rather than assuming every repeated instance was activated.
