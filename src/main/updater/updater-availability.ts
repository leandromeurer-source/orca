import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

/** False for dev runs and for unpublished packages (e.g. Onça), which have no feed config to download with. */
export function isAppUpdaterAvailable(): boolean {
  // resourcesPath only exists under Electron.
  return (
    app.isPackaged &&
    (!process.resourcesPath || existsSync(join(process.resourcesPath, 'app-update.yml')))
  )
}
