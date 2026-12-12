/**
 * Writes `text` into `element` for the frame loop. When the element already holds one text node,
 * its data changes in place: replacing the node (what `textContent =` does) is a removal and an
 * insertion, which re-checks every `:has()` rule up to the root and rebuilds the text's layout
 * object. Empty text still removes the node, so `:empty` keeps matching as before.
 */
export function setText(element: Node, text: string): void {
  const first = element.firstChild
  if (text !== '' && first !== null && first === element.lastChild && first instanceof Text) {
    if (first.data !== text) first.data = text
  } else {
    element.textContent = text
  }
}
