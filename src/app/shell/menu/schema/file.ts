import { PLUGIN_MENU_ACTION_IDS } from './plugin-ids'
import type { AppMenuActionItem, AppMenuGroupSchema } from './types'

/** Settings…, where each platform expects it: the macOS application menu, otherwise File. */
export const SETTINGS_MENU_ITEM = {
  id: 'settings',
  label: 'Settings…',
  shortcut: 'Mod+,'
} satisfies AppMenuActionItem

/** The File menu: documents, tabs, saving, export, and Settings outside macOS. */
export const FILE_MENU: AppMenuGroupSchema = {
  label: 'File',
  paletteIcon: 'file',
  items: [
    { id: 'new', label: 'New Design', shortcut: 'Mod+N' },
    { id: 'new-board', label: 'New Board' },
    { id: 'new-tab', label: 'New Tab', shortcut: 'Mod+T' },
    { id: 'open', label: 'Open…', shortcut: 'Mod+O' },
    { id: 'open-url', label: 'Open from URL…' },
    { id: 'open-recent', label: 'Open Recent', target: 'native' },
    { id: 'browse-files', label: 'Browse Files…', handler: 'shell' },
    { id: 'open-storage-workspace', label: 'Open Storage Workspace…', handler: 'shell' },
    { id: 'place', feature: 'document', label: 'Place…' },
    { type: 'separator' },
    { id: 'save', feature: 'document', label: 'Save', shortcut: 'Mod+S' },
    { id: 'save-as', feature: 'document', label: 'Save As…', shortcut: 'Mod+Shift+S' },
    {
      id: 'download-fig-copy',
      label: 'Download .fig Copy',
      target: 'browser',
      feature: 'document'
    },
    {
      id: 'browser-export-download',
      label: 'Download Plugin Exports Directly',
      target: 'browser',
      feature: 'document',
      checkbox: true
    },
    {
      id: 'save-copy-google-drive',
      label: 'Save Copy to Google Drive',
      target: 'native'
    },
    {
      id: 'save-copy-onedrive',
      label: 'Save Copy to OneDrive',
      target: 'native'
    },
    {
      id: 'save-copy-aliyun-drive',
      label: 'Save Copy to Aliyun Drive',
      target: 'native'
    },
    {
      id: 'save-copy-baidu-netdisk',
      label: 'Save Copy to Baidu Netdisk',
      target: 'native'
    },
    { id: 'save-to-storage', label: 'Save to Storage…' },
    { id: 'save-to', feature: 'document', label: 'Save To…' },
    {
      id: 'save-version',
      label: 'Save to Version History…',
      shortcut: 'Mod+Alt+S',
      feature: 'cloud-document'
    },
    { id: 'version-history', label: 'Show Version History', feature: 'cloud-document' },
    { type: 'separator' },
    {
      id: 'export-selection',
      feature: 'document',
      label: 'Export Selection',
      palette: { icon: 'download' },
      shortcut: 'Mod+Shift+E',
      sub: [
        {
          id: 'export-png',
          label: 'PNG',
          palette: { icon: 'download', label: 'exportSelectionAsPNG' }
        },
        {
          id: 'export-svg',
          label: 'SVG',
          palette: { icon: 'download', label: 'exportSelectionAsSVG' }
        },
        {
          id: 'export-pptx',
          label: 'PPTX',
          palette: { icon: 'download', label: 'exportSelectionAsPPTX' }
        },
        {
          id: 'export-drawio',
          label: 'draw.io',
          palette: { icon: 'download', label: 'exportSelectionAsDrawIO' }
        },
        {
          id: 'export-fig',
          label: '.fig',
          palette: { icon: 'download', label: 'exportSelectionAsFig' }
        },
        { type: 'separator' },
        { id: PLUGIN_MENU_ACTION_IDS.exportTauriReact, label: 'Tauri React Project…' },
        {
          id: PLUGIN_MENU_ACTION_IDS.exportExpoReactNative,
          label: 'Expo React Native Project…'
        },
        { id: PLUGIN_MENU_ACTION_IDS.exportFlutter, label: 'Flutter Project…' },
        { id: PLUGIN_MENU_ACTION_IDS.exportNextJs, label: 'Next.js Project…' },
        { id: PLUGIN_MENU_ACTION_IDS.exportVue, label: 'Vue Project…' },
        { id: PLUGIN_MENU_ACTION_IDS.exportCapacitor, label: 'Capacitor Project…' },
        { id: PLUGIN_MENU_ACTION_IDS.exportElectron, label: 'Electron Project…' },
        {
          id: PLUGIN_MENU_ACTION_IDS.exportWechatMiniProgram,
          label: 'WeChat Mini Program…'
        },
        { id: PLUGIN_MENU_ACTION_IDS.exportTaro, label: 'Taro Project…' },
        { id: PLUGIN_MENU_ACTION_IDS.exportUniApp, label: 'uni-app Project…' },
        { id: PLUGIN_MENU_ACTION_IDS.exportMpx, label: 'Mpx Project…' }
      ]
    },
    { type: 'separator' },
    { id: 'autosave', label: 'Autosave', checkbox: true, feature: 'local-file' },
    { id: 'close', feature: 'document', label: 'Close Tab', shortcut: 'Mod+W' },
    // ⌃Tab on every platform, as in Figma's desktop app, so it is not a MOD shortcut.
    { id: 'previous-tab', label: 'Select Previous Tab', shortcut: 'Control+Shift+Tab' },
    { id: 'next-tab', label: 'Select Next Tab', shortcut: 'Control+Tab' },
    // Windows, Linux, and the browser menu; macOS shows it in the application menu instead.
    { type: 'separator' },
    { ...SETTINGS_MENU_ITEM, handler: 'shell' }
  ]
}
