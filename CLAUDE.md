# Live market view

A live crypto market view: a candlestick chart drawn by hand on canvas, an order book updated many times a second, Replay of a recorded Session, and measured rendering performance. Vite, React 19 and TypeScript, static on Vercel; data from Coinbase Advanced Trade's public feed. See `README.md`; the design is in home-repo's `designs/live-market-view`.

- Work is done when `npm run check` passes (types, lint, format, unit tests), once the app exists.
- Read the ADRs in `docs/adr/` before changing an area; the ones most often broken: no live value goes through React state (0002), the feed and market state stay in the worker (0004, 0010), a Gap is rebuilt, never patched (0007), prices are integer ticks (0011).
- UI: ui-sdk components styled with Tailwind, classes combined with `tailwind-merge`, on design D's tokens in both themes (ADR 0015); the frame loop never changes class names.
- Writing or changing React code: follow the `vercel-react-best-practices` skill (in home-repo); where a rule differs from an ADR in `docs/adr/`, the ADR wins. Its Next.js and server rules don't apply here (ADR 0001).
- Code is in four layers, each importing only the one below: feed adapter, market state, session, view (ADR 0009).
- Tests cut in at the seams in `docs/testing-seams.md` and never call Coinbase; Playwright journeys and performance runs happen on Marcin's computer.
- Use the words in `GLOSSARY.md`.
- The build skills (`to-spec`, `to-tickets`, `implement-spec`, `tdd`, `code-review`) and `vercel-react-best-practices` live in home-repo, not here; sessions start in home-repo with this repo at `repos/live-market-view`.
- Never merge a PR without Marcin's go-ahead: main deploys to production.
- Skills and this file: write them with the `writing-for-agents` skill (in home-repo).

## Agent skills

### Issue tracker

GitHub Issues in this repository, with sub-issues and native blocking. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the root. See `docs/agents/domain.md`.
