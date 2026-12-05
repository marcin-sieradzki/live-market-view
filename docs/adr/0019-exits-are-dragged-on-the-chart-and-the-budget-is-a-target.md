# Exits are dragged on the chart, and the bundle budget is a target, not a gate

Take-profit and Stop-loss stay one of each per Position (ADR 0017); version S1 on the design canvas makes them easier to set rather than adding exit Order kinds (Marcin, 2026-12-05). S2 (partial take-profits, trailing stops, Stop entries as Orders) was closer to an exchange but needed new worker rules and more code; it can come later on top of this.

- Pressing within 12 px of a Take-profit or Stop-loss line (22 px on touch) grabs it, the nearest line winning, so each line's target is at least 24 px tall (WCAG 2.2 2.5.8); a click without moving opens the edit card, the single-pointer route WCAG 2.2 2.5.7 asks of every drag; anywhere else still pans the chart. Entry, Liquidation and limit lines stay fixed. A Position without an exit shows "+ TP" and "+ SL" chips on its entry label to pull one out.
- A drag only previews: the line and its P&L label follow the pointer, snapped to the Market's tick, and release opens the edit card with that price. Nothing reaches the worker until Save or Enter; Esc puts the line back. A slipped mouse never moves a live stop.
- A price the worker would refuse (a Stop-loss at or past Liquidation, a Take-profit on the wrong side of the mid price) turns the line amber and disables Save with the reason; the worker's rules stay the only check that counts.
- The ticket sets exits by price, % or P&L $. % is the price move from the estimated fill, without leverage; P&L $ is after both fees, the chart labels' number. The chosen unit is kept in localStorage.
- "Stop-loss to breakeven" puts the stop at the Breakeven price, offered once the mid price is past it.
- The keyboard and screen-reader route is the Positions tab's Edit form; the chart card adds none. On a phone a long press on a line opens the card as a sheet; a plain drag pans.

The drag code joins the one trading chunk. With no headroom left, the budgets become targets (Marcin): 150 KB gzipped for the first load and 25 KB for the trading chunk. `npm run budget` reports going over as a warning and does not fail the check, and the README says by how much; being over is a known debt to work down, not a reason to split code or block a feature. This changes ADR 0015's budget line.
