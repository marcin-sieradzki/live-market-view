# A client-only Vite app, with no server of our own

Everything on screen comes from Coinbase's public WebSocket and REST APIs, which a browser can call directly without an account, so there is nothing for a server to render or hide. The app is Vite, React 19 and TypeScript, built to static files and hosted on Vercel at market.marcinsieradzki.com. Next.js, used in Marcin's other projects, was rejected: server rendering adds nothing when every value is live, and it would add a server runtime to reason about in the performance numbers.

The React Compiler (`babel-plugin-react-compiler`) is switched on in the Vite build (Marcin, 2026-12-03), so the shell is memoised without hand-written `useMemo` and `useCallback`. It does not touch the frame loop, which runs outside React (ADR 0002). No router: the app is one screen, and UI state lives in Zustand (ADR 0016).
