import { diffChanges, diffCreate, diffVisual, evalCode } from '#core/tools/analyze'
import { calc } from '#core/tools/calc'
import { render, createModule } from '#core/tools/create'
import { describe } from '#core/tools/describe'
import { getDesignBrief } from '#core/tools/describe/brief/index'
import {
  applyMotionPreset,
  applyMotionRecipe,
  applyMotionSpec,
  applyTeamMotionLibraryEntry,
  clearGeneratedEffect,
  clearMotion,
  clearMotionDrivers,
  clearMotionScene,
  clearMotionTransitionKey,
  clearPrototype,
  ensureFormValueBindings,
  manageTeamMotionLibraryRegistry,
  reviewTeamMotionLibraryUpdate,
  setDocStates,
  setFill,
  setLayout,
  setLayoutChild,
  setMotionTransitionKey,
  setRadius,
  setServerWorkflows,
  setStroke,
  setSupabaseConfig,
  setText,
  setTextProperties,
  updateNode,
  setTranslations,
  setWorkflows,
  updateGeneratedEffect,
  updateLowcodeNode,
  updateLowcodeNodes,
  updateModule,
  updateMotion,
  updateMotionDrivers,
  updateMotionScene,
  updatePageRoute,
  updatePrototype,
  verifyTeamMotionLibrary
} from '#core/tools/modify'
import {
  findNodes,
  getJSX,
  getNode,
  getSelection,
  auditApplicationRuntimeTool,
  auditFormControls,
  auditNavigation,
  listModules,
  listMotionPresets,
  readDocStates,
  readGeneratedEffect,
  readLowcodeNode,
  readLowcodeNodes,
  readModule,
  readMotion,
  readMotionDrivers,
  readMotions,
  readMotionScene,
  readMotionTransitionKey,
  readPageRoute,
  readPrototype,
  readServerWorkflows,
  readSupabaseConfig,
  readTranslations,
  readWorkflows
} from '#core/tools/read'
import type { ToolDef } from '#core/tools/schema'
import { stockPhoto } from '#core/tools/stock-photo'
import {
  batchUpdate,
  deleteNodes,
  reparentNode,
  reparentNodes
} from '#core/tools/structure'
import { viewportZoomToFit, exportMotionAnimation } from '#core/tools/vector'
import { webSearch } from '#core/tools/web-search'

/**
 * Curated 50+ tools registered by default in AI chat with a smaller schema than ALL_TOOLS.
 * Covers common design sessions: render, describe, modify, structure, lowcode, and Motion.
 */
export const CORE_TOOLS: ToolDef[] = [
  // Read
  getSelection,
  getDesignBrief,
  getNode,
  findNodes,
  getJSX,

  listModules,
  readModule,
  readPageRoute,
  auditNavigation,
  auditApplicationRuntimeTool,
  auditFormControls,
  // Read — lowcode (Phase 3 §3)
  readLowcodeNode,
  readLowcodeNodes,
  readDocStates,
  readSupabaseConfig,
  readTranslations,
  readWorkflows,
  readServerWorkflows,
  readGeneratedEffect,
  readMotion,
  readMotions,
  readMotionDrivers,
  readMotionScene,
  readPrototype,
  readMotionTransitionKey,
  listMotionPresets,
  // Create
  render,
  createModule,
  // Modify
  updateNode,
  updateModule,
  setLayout,
  setLayoutChild,
  setRadius,
  setFill,
  setStroke,
  setText,
  setTextProperties,
  // Modify — lowcode (Phase 3 §3)
  updateLowcodeNode,
  updateLowcodeNodes,
  ensureFormValueBindings,
  updatePageRoute,
  setDocStates,
  setSupabaseConfig,
  setTranslations,
  setWorkflows,
  setServerWorkflows,
  applyMotionPreset,
  applyMotionRecipe,
  verifyTeamMotionLibrary,
  reviewTeamMotionLibraryUpdate,
  manageTeamMotionLibraryRegistry,
  applyTeamMotionLibraryEntry,
  applyMotionSpec,
  updateMotion,
  clearMotion,
  updateMotionScene,
  clearMotionScene,
  updateMotionDrivers,
  clearMotionDrivers,
  updatePrototype,
  clearPrototype,
  setMotionTransitionKey,
  clearMotionTransitionKey,
  updateGeneratedEffect,
  clearGeneratedEffect,
  // Structure
  deleteNodes,
  reparentNode,
  reparentNodes,
  batchUpdate,
  // Stock photos and the web
  stockPhoto,
  webSearch,
  // Inspect & utility
  describe,
  diffChanges,
  diffCreate,
  diffVisual,
  calc,
  evalCode,
  exportMotionAnimation,
  viewportZoomToFit
]
