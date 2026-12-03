// Where each panel sits and how much room it takes, shared by the panels, their error boxes and
// the empty boxes that hold the trading panels' place until their chunk loads, so nothing moves
// (ADR 0017). Below md (a phone) the panels stack: chart, Positions panel, side panel, with the
// ticket in a sheet. From md to lg the chart and the Positions panel take the full width, the
// side panel and the ticket share the row under them. From lg, layout T2 fits the window.
export const CHART_PLACE = 'md:col-span-2 md:row-start-1 lg:col-span-1 lg:col-start-1'
export const SIDE_PLACE =
  'max-md:order-2 md:col-start-1 md:row-start-3 lg:col-start-2 lg:row-start-1'
export const TICKET_PLACE =
  'min-h-[400px] max-md:hidden md:col-start-2 md:row-start-3 lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:min-h-0'
export const POSITIONS_PLACE =
  'min-h-[208px] max-md:order-1 md:col-span-2 md:row-start-2 lg:col-start-1 lg:min-h-0'
