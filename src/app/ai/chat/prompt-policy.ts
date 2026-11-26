import { systemPrompt } from '@/app/ai/chat/system-prompt'
import BUILTIN_PLUGIN_AI_INSTRUCTIONS from '@/app/ai/tools/builtin/instructions.md?raw'
import BUSINESS_AI_INSTRUCTIONS from '@/app/ai/tools/business.md?raw'
import COMMERCE_AI_INSTRUCTIONS from '@/app/ai/tools/commerce.md?raw'
import PERSONAL_NOTES_AI_INSTRUCTIONS from '@/app/ai/tools/personal-notes.md?raw'
import SINGLE_SKU_SHOP_AI_INSTRUCTIONS from '@/app/ai/tools/single-sku-shop.md?raw'

export type AIChatPromptMode = 'direct' | 'delegated'

/**
 * Direct owns OpenPencil's local ToolSet, while delegated ACP/Harness agents own their own tools.
 * Keep local built-in-plugin instructions out of transports that cannot call the facade.
 */
export function designSystemPromptFor(mode: AIChatPromptMode): string {
  const prompt = systemPrompt()
  return mode === 'direct'
    ? [
        prompt,
        BUILTIN_PLUGIN_AI_INSTRUCTIONS,
        PERSONAL_NOTES_AI_INSTRUCTIONS,
        SINGLE_SKU_SHOP_AI_INSTRUCTIONS,
        COMMERCE_AI_INSTRUCTIONS,
        BUSINESS_AI_INSTRUCTIONS
      ].join('\n\n')
    : prompt
}
