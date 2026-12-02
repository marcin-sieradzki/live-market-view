# Prices are never announced automatically

The price changes many times a second; a live region announcing it would make a screen reader unusable and fail WCAG 2.2's intent for status messages. So nothing market-related is announced on its own. The P key reads a one-line summary on demand: price, change, best bid and ask, and Connection state. The only automatic, polite announcements are changes of Connection state and Gaps. Do not add `aria-live` to prices, the book or trades.
