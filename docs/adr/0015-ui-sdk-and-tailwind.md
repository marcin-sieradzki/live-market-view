# ui-sdk components, styled with Tailwind and tailwind-merge

The controls and panels (tabs, segmented controls, the scrubber, buttons, menus, dialogs) are ui-sdk components (`@ui-sdk/react`), styled with Tailwind; class lists are combined with `tailwind-merge`, so a caller's classes override a component's defaults instead of fighting them. Marcin chose this on 2026-12-02 over hand-written controls: ui-sdk brings tested keyboard, focus and ARIA behaviour, the same base as Strait Watch, and Tailwind keeps the design's tokens in one place. Design D's tokens (home-repo `designs/live-market-view`) are CSS variables that switch with the theme; Tailwind's theme and ui-sdk's `--ui-*` tokens both read them, and the canvas painters read the same variables once per theme change.

Two rules keep this off the hot path (ADR 0002):

- The animation-frame loop never changes class names. It writes text, CSS variables or `data-*` attributes, and Tailwind classes react to those; `tailwind-merge` runs only during React renders.
- A ui-sdk component that shows a live value, such as the scrubber's Playhead, gets a new value from React at most four times a second; anything that must move every Frame is painted by the loop.

The 150 KB gzipped bundle budget stays; if ui-sdk pushes past it, that is a finding for the README, not a reason to raise the budget silently. Paper trading (ADR 0017) split it: the first load stays within 150 KB, and the trading chunks, loaded after the first live Frame or Order, share a 25 KB cap of their own; `npm run budget` checks both. Since ADR 0019 both are targets: going over warns, it does not fail.

On a phone the ticket sheet is a native modal `<dialog>`, not ui-sdk's Drawer or Dialog, which would add 18–32 KB to the trading chunks (#28).

## Where we left design D for contrast

Measured by `scripts/contrast.mjs`, which runs in `npm run check`:

- The price pill's tint peaks at `--tint-peak` (16% dark, 6% light), not design D's 20%: at 20% the change text fell to 3.7:1 in light.
- The light theme's live accent is a darker gradient (`#2f6fdc` → `#7c5ce6` → `#c93d8a`); design D's reached only 2.7:1 on white, below 3:1 for the price line, dot and tab underline.
- The focus ring uses `--acc`, not `--live-1`, which was 2.6:1 on white.

## As built: tailwind-merge sized to the app (2026-12-04)

To make room for the Market tabs (ADR 0018) inside 150 KB, `cn` builds tailwind-merge with `createTailwindMerge` and only the class groups the view writes, instead of its full default config (about 7 KB gzipped). `cn.test.ts` joins every pair of classes found in the view's sources with both and fails on any difference, so a class from a group missing here fails a test before it reaches the screen.
