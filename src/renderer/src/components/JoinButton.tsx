import { JOIN_STYLE } from '../utils/instancePill'
import Button from './Button'

/** The green Join of friend details, the sheets, the linked accounts' chooser
 *  and the join confirmation. */
export default function JoinButton(props: React.ComponentProps<'button'>): React.JSX.Element {
  return <Button {...props} look="tinted" size="large" style={JOIN_STYLE} />
}
