// 1.1.0: stands in for Mermaid's optional ELK layout, which is not shipped (its licence is EPL-2.0 or GPL-3.0). A
// diagram that asks for `layout: elk` gets Mermaid's error note; every other layout works.
import { T } from '../../../shared/text'

export default class ElkNotShipped {
  layout(): Promise<never> {
    return Promise.reject(new Error(T.richText.elkMissing))
  }
}
