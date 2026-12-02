# Painting happens in one animation-frame loop, outside React

Feed messages arrive many times a second; routing them through React state would re-render on every message and make frame times depend on React's reconciliation. So React renders only the shell and the controls a person changes (symbol, interval, theme, tab, replay controls), and one `requestAnimationFrame` loop reads the latest market state and paints the chart, the order book and the status bar. No feed message ever causes a React render. Do not move live values into React state or context.

The order book stays a DOM `<table>` of 16 ask rows and 16 bid rows, created once, so screen readers get real table semantics. The loop writes `textContent` and a depth-bar CSS variable only into cells whose value changed. A table library such as TanStack Table was rejected: with a fixed 32 rows it has nothing to virtualise, and it would put the book back on React's render path. Move the book to canvas only if measurements show the table is the bottleneck.

The few controls (tabs, segmented controls, the scrubber, buttons) are written by hand on native elements, not taken from a component library, to keep the bundle and the measurements small.
