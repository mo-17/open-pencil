import { readLocalStorageText, removeLocalStorageText, writeLocalStorageText } from '@/app/cache'

export const MOTION_RECIPE_LIBRARY_STORAGE_KEY = 'open-pencil:motion-recipe-library:v1'

export type MotionRecipeKeyValueStorage = Pick<Storage, 'getItem' | 'setItem'> &
  Partial<Pick<Storage, 'removeItem'>>

export function browserMotionRecipeStorage(): MotionRecipeKeyValueStorage | null {
  return {
    getItem: readLocalStorageText,
    setItem: writeLocalStorageText,
    removeItem: removeLocalStorageText
  }
}
