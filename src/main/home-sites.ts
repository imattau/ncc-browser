import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { normalizeHomeSite, type HomeSite } from '@shared/home-sites'

const LIMIT = 40

/** Durable saved-site list shared by desktop shortcut management and browser chrome. */
export class HomeSiteStore {
  constructor(private readonly filePath: string) {}

  list(): HomeSite[] {
    try {
      if (!existsSync(this.filePath)) return []
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
      if (!Array.isArray(parsed)) return []
      return parsed.map(normalizeHomeSite).filter((site): site is HomeSite => site !== null).slice(0, LIMIT)
    } catch {
      return []
    }
  }

  save(value: unknown): HomeSite[] {
    const site = normalizeHomeSite(value)
    if (!site) throw new Error('This page address cannot be saved as an app.')
    const next = [site, ...this.list().filter((entry) => entry.url !== site.url)].slice(0, LIMIT)
    this.write(next)
    return next
  }

  remove(id: string): HomeSite[] {
    const next = this.list().filter((entry) => entry.id !== id)
    this.write(next)
    return next
  }

  private write(sites: HomeSite[]): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const temporary = `${this.filePath}.tmp`
    writeFileSync(temporary, `${JSON.stringify(sites, null, 2)}\n`, 'utf8')
    renameSync(temporary, this.filePath)
  }
}
