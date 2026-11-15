import type { Fill } from '@open-pencil/scene-graph'
import { BLACK } from '@open-pencil/scene-graph/constants'

import { readFixtureBytes } from '../paths'

export const AVATAR_PNG = readFixtureBytes('avatar/two-pixels.png')

export function avatarImageFill(imageHash = 'avatar-fixture'): Fill {
  return {
    type: 'IMAGE',
    imageHash,
    imageScaleMode: 'FILL',
    color: { ...BLACK },
    opacity: 1,
    visible: true
  }
}
