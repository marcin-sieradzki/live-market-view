# ui-sdk components, styled with Tailwind and tailwind-merge

The controls and panels (tabs, segmented controls, the scrubber, buttons, menus, dialogs) are ui-sdk components (`@ui-sdk/react`), styled with Tailwind; class lists are combined with `tailwind-merge`, so a caller's classes override a component's defaults instead of fighting them. Marcin chose this on 2026-12-02 over hand-written controls: ui-sdk brings tested keyboard, focus and ARIA behaviour, the same base as Strait Watch, and Tailwind keeps the design's tokens in one place. Design D's tokens (home-repo `designs/live-market-view`) are CSS variables that switch with the theme; Tailwind's theme and ui-sdk's `--ui-*` tokens both read them, and the canvas painters read the same variables once per theme change.

Two rules keep this off the hot path (ADR 0002):

- The animation-frame loop never changes class names. It writes text, CSS variables or `data-*` attributes, and Tailwind classes react to those; `tailwind-merge` runs only during React renders.
- A ui-sdk component that shows a live value, such as the scrubber's Playhead, gets a new value from React at most four times a second; anything that must move every Frame is painted by the loop.

The 150 KB gzipped bundle budget stays; if ui-sdk pushes past it, that is a finding for the README, not a reason to raise the budget silently.
