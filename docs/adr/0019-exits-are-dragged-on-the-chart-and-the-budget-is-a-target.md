# Exits are dragged on the chart, and the bundle budget is a target, not a gate

Take-profit and Stop-loss stay one of each per Position (ADR 0017); version S1 on the design canvas makes them easier to set rather than adding exit Order kinds (Marcin, 2026-12-05). S2 (partial take-profits, trailing stops, Stop entries as Orders) was closer to an exchange but needed new worker rules and more code; it can come later on top of this.

- Pressing within 12 px of a Take-profit or Stop-loss line (22 px on touch) grabs it, the nearest line winning, so each line's target is at least 24 px tall (WCAG 2.2 2.5.8); a click without moving opens the edit card, the single-pointer route WCAG 2.2 2.5.7 asks of every drag; anywhere else still pans the chart. Entry, Liquidation and limit lines stay fixed. A Position without an exit shows "+ TP" and "+ SL" chips on its entry label to pull one out.
- A drag only previews: the line and its P&L label follow the pointer, snapped to the Market's tick, and release opens the edit card with that price. Nothing reaches the worker until Save or Enter; Esc puts the line back. A slipped mouse never moves a live stop.
- A price the worker would refuse (a Stop-loss at or past Liquidation, a Take-profit on the wrong side of the mid price) turns the line amber and disables Save with the reason; the worker's rules stay the only check that counts.
- The ticket sets exits by price, % or P&L $. % is the price move from the estimated fill, without leverage; P&L $ is after both fees, the chart labels' number. The chosen unit is kept in localStorage.
- "Stop-loss to breakeven" puts the stop at the Breakeven price, offered once the mid price is past it.
- The keyboard and screen-reader route is the Positions tab's Edit form; the chart card adds none. On a phone a long press on a line opens the card as a sheet; a plain drag pans.

The drag code joins the one trading chunk. With no headroom left, the budgets become targets (Marcin): 150 KB gzipped for the first load and 25 KB for the trading chunk. `npm run budget` reports going over as a warning and does not fail the check, and the README says by how much; being over is a known debt to work down, not a reason to split code or block a feature. This changes ADR 0015's budget line.

## As built (2026-12-05)

Settled while building it (spec #45, tickets #46–#53):

- % and P&L $ are signed as typed: +1 is the price up 1% and -25 a loss of $25, whichever side the Position is on. A long's Stop-loss in % is typed as -1; the worker still refuses one on the wrong side (#48).
- P&L $ in the ticket is what the Position the Order would leave makes there, so it counts a Position already held. An exit typed as a price goes to the worker with the estimate, as before; one typed in % or P&L $ is worked out from the estimate when the Order is placed (#48).
- Breakeven is rounded to the tick on the gaining side, so a close there never nets under $0; it nets up to one tick's worth over (#47).
- "Stop-loss to breakeven" saves at once, from the Edit form and from the card, keeping the Take-profit as typed (#47, #50).
- A finger's tap on a line does nothing; only a long press of 500 ms grabs it. A tap on a chip opens the card, as a chip is a button (#49, #51).
- A line can be dragged again while the card is open; the card keeps what it proposed for the other line. Typing in the card moves the lines too (#50).
- The card's Save is switched off, with the reason, by the frame loop against the Mid price of that Frame; Enter does nothing while it is off (#50).
- Saved exits are announced politely as which are set, never a price (ADR 0014), from the card and the Edit form alike (#50).
- The Market picker's 36 KB cap is a target too: `npm run budget` fails only when there is no build to measure (#46).
- The first load is 0.5 KB over its target and the trading chunks 5.1 KB over theirs (README, Bundle size).
