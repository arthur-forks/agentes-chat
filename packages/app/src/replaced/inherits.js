/** In place of `inherits`: Node's own, which the package looks for itself in a way no bundle answers. */
import util from "node:util";

export default function inherits(child, parent) {
  util.inherits(child, parent);
}
