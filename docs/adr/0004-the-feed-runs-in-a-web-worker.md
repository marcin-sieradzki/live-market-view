# The feed runs in a Web Worker

The WebSocket, JSON parsing and the upkeep of market state run in a dedicated Web Worker from the start, so a burst of messages can never block painting or input on the main thread. The main thread only paints. This was chosen over starting on the main thread and moving later; the README's before and after numbers come from other changes, measured under the stress mode (ADR 0008).
