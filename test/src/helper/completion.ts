import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/** fixture のカーソルの位置を表す印 */
const cursorMarker = '/*|*/'

/** test パッケージのディレクトリ */
const testDir = fileURLToPath(new URL('../../', import.meta.url))

/**
 * 補完の候補を確かめるための LanguageService。
 * test パッケージの tsconfig の設定で、`test/src/` の下にある仮想のファイルとして fixture を渡す
 * (import の解決を実ファイルと同じにするため)。起動に時間がかかるので、spec ファイルの中で使い回す
 */
export function createCompletionService() {
  const parsed = ts.parseJsonConfigFileContent(
    ts.readConfigFile(join(testDir, 'tsconfig.json'), ts.sys.readFile).config,
    ts.sys,
    testDir
  )
  const virtualFiles = new Map<string, string>()
  let fileCount = 0

  const host: ts.LanguageServiceHost = {
    getCompilationSettings: () => parsed.options,
    getScriptFileNames: () => [...virtualFiles.keys()],
    // 仮想のファイルは毎回別の名前で作るので、版は変わらない
    getScriptVersion: () => '1',
    getScriptSnapshot(fileName) {
      const text = virtualFiles.get(fileName) ?? ts.sys.readFile(fileName)
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
    },
    getCurrentDirectory: () => testDir,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: (fileName) =>
      virtualFiles.has(fileName) || ts.sys.fileExists(fileName),
    readFile: (fileName) =>
      virtualFiles.get(fileName) ?? ts.sys.readFile(fileName),
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
    realpath: ts.sys.realpath,
  }
  const service = ts.createLanguageService(host, ts.createDocumentRegistry())

  return {
    /**
     * fixture のカーソルの印 `/*|*\/` を取り除いた位置で補完し、候補の名前を返す。
     * fixture は `test/src/` の直下のファイルとして扱う (相対の import は `./helper/...` の形で書く)
     */
    completionsAt(fixture: string): string[] {
      const position = fixture.indexOf(cursorMarker)
      if (position < 0 || fixture.includes(cursorMarker, position + 1)) {
        throw new Error(`fixture must have exactly one ${cursorMarker}`)
      }
      const text =
        fixture.slice(0, position) +
        fixture.slice(position + cursorMarker.length)
      const fileName = join(testDir, 'src', `__completion-${fileCount++}__.ts`)
      virtualFiles.set(fileName, text)
      try {
        const completions = service.getCompletionsAtPosition(
          fileName,
          position,
          {}
        )
        return completions?.entries.map(({ name }) => name) ?? []
      } finally {
        virtualFiles.delete(fileName)
      }
    },
  }
}
