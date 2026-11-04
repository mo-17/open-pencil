import type { SceneNode } from '@open-pencil/scene-graph'

import { componentPropertyValue, componentPropertyVariableValue } from './assignments/values'
import { getOrCreatePropertyGuid, type SceneNodeToKiwiContext } from './context'
import { slotContentAssignment } from './slots'

export function serializeComponentPropertyAssignments(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  localIdCounter: { value: number }
) {
  return Object.entries(node.componentPropertyAssignments)
    .map(([propertyId, value]) => {
      const definition = context.componentPropertyDefinitionsById.get(propertyId)
      if (!definition) return null
      if (definition.type === 'SLOT')
        return slotContentAssignment(
          context,
          node,
          propertyId,
          getOrCreatePropertyGuid(context, propertyId, localIdCounter),
          localIdCounter
        )
      return {
        defID: getOrCreatePropertyGuid(context, propertyId, localIdCounter),
        value: componentPropertyValue(definition.type, value, context, localIdCounter),
        varValue: componentPropertyVariableValue(definition.type, value, context, localIdCounter)
      }
    })
    .filter((assignment): assignment is NonNullable<typeof assignment> => assignment !== null)
}
