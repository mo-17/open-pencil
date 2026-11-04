import { open } from '@tauri-apps/plugin-dialog'

export async function chooseOutputDirectory(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Choose an empty folder for the microfrontend build'
  })
  return typeof selected === 'string' ? selected : null
}
