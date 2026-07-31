# LedgerView CSS Cleanup Plan

## Status: Deferred (Too risky for incremental edits)

## Problem
- 2266 lines of CSS with 3 overlapping layers
- 68 dead CSS rules (285 lines) - selectors reference non-existent classes
- 70 duplicate selectors across three generations of styles
- High risk of visual regression with manual edits

## Dead CSS Rules to Remove
```
.ip-header, .ip-info*, .ip-total*, .ip-stats, .ip-stat-*
.contact-tag, .contact-person, .contact-phone
.ip-sidebar-profile, .profile-contact-chip, .profile-remark-card
.ip-timeline-header, .cust-avatar, .ledger-action-bar
.pv-toolbar, .pv-label, .pv-spacer
.ledger-card-main, .ledger-card-title-line, .ledger-card-middle
.ledger-inline-contact
```

## Duplicate Selectors (appear 2-3 times)
```
.ledger-workspace .ip-body (lines 1764, 2174)
.ledger-workspace .ip-tx (lines 1797, 2189)
.tx-content (lines 1830, 2192)
.profile-balance-card (lines 1575, 2095)
.ledger-page-actions :deep(.p-button) (lines 883, 1147)
```

## Recommendation
Instead of risky manual CSS surgery on a 2266-line file:

### Option A: Use a CSS tool
Run `csso` or `postcss` with `cssnano` to programmatically:
1. Remove unused selectors (requires HTML template analysis)
2. Merge duplicate rules
3. Optimize output

### Option B: Visual regression testing first
1. Screenshot current UI in all states
2. Make CSS changes
3. Compare screenshots
4. Fix any regressions

### Option C: Extract to separate stylesheet
1. Move all `.ledger-*` styles to `src/styles/ledger-view.css`
2. Clean up in isolation
3. Re-import cleaned version
4. Easier to review in separate file

## Current Action
Skipping P0 CSS cleanup to focus on P1 composable extraction (lower risk, clear boundaries).
