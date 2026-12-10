import { execFile } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const execFileAsync = promisify(execFile)
const SCRIPT = path.join(
  import.meta.dirname,
  '..',
  'bin',
  'migration-create.ts',
)

// Runs the real script as an ES module (the server package is "type": "module")
// against a scratch copy of the bin/ + src/migrations/ layout.
describe('bin/migration-create', () => {
  let root: string
  let migrations: string

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'plc-migration-create-'))
    migrations = path.join(root, 'src', 'migrations')
    await fs.mkdir(path.join(root, 'bin'))
    await fs.mkdir(migrations, { recursive: true })
    await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}')
    await fs.writeFile(path.join(migrations, 'index.ts'), '')
    await fs.copyFile(SCRIPT, path.join(root, 'bin', 'migration-create.ts'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('writes the migration next to the script and exports it with a .js specifier', async () => {
    await execFileAsync(process.execPath, [
      path.join(root, 'bin', 'migration-create.ts'),
      'add-thing',
    ])

    const files = (await fs.readdir(migrations)).filter((f) => f !== 'index.ts')
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/^\w+-add-thing\.ts$/)
    const base = files[0].replace(/\.ts$/, '')
    const index = await fs.readFile(path.join(migrations, 'index.ts'), 'utf8')
    expect(index).toBe(
      `export * as _${base.replace(/-add-thing$/, '')} from './${base}.js'\n`,
    )
  })
})
