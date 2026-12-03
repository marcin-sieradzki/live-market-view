import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const layer = (name, message) => ({ regex: `(^|/)${name}(/|$)`, message })

const NO_FEED = layer('feed', 'Only market state imports the feed adapter (ADR 0009).')
const NO_MARKET = layer('market', 'Only the Session imports market state (ADR 0009).')
const NO_SESSION = layer('session', 'Only the view imports the Session (ADR 0009).')
const NO_VIEW = layer('view', 'Nothing imports the view (ADR 0009).')

const restrict = (...patterns) => ({
  'no-restricted-imports': ['error', { patterns }],
})

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/view/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat['recommended-latest']],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['scripts/**', '*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
  // Four layers, each importing only the one below (ADR 0009). src/worker.ts wires them together.
  { files: ['src/feed/**'], rules: restrict(NO_MARKET, NO_SESSION, NO_VIEW) },
  { files: ['src/market/**'], rules: restrict(NO_SESSION, NO_VIEW) },
  { files: ['src/session/**'], rules: restrict(NO_FEED, NO_VIEW) },
  { files: ['src/view/**'], rules: restrict(NO_FEED, NO_MARKET) },
  {
    // Market state is pure: no socket, timer, fetch or DOM (ADR 0009).
    files: ['src/market/**'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...['WebSocket', 'fetch', 'setTimeout', 'setInterval', 'Date', 'performance', 'self'].map(
          (name) => ({ name, message: 'Market state is pure (ADR 0009).' }),
        ),
      ],
    },
  },
)
