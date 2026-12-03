# Prices are never announced automatically

The price changes many times a second; a live region announcing it would make a screen reader unusable and fail WCAG 2.2's intent for status messages. So nothing market-related is announced on its own. The P key reads a one-line summary on demand: price, change, best bid and ask, and Connection state. The only automatic, polite announcements are changes of Connection state and Gaps. Do not add `aria-live` to prices, the book or trades.

## As built: the Paper account (ADR 0017, 2026-12-03)

Fills, Take-profits, Stop-losses, Liquidations and the one summary of what was caught up while the tab was closed are announced politely through the same live region: what happened and the money it made or lost, never a price. Each also shows as a toast. The toasts are built by hand and are not live regions: ui-sdk's Toast brings live regions of its own, which would announce the toast's text, prices included, a second time.
