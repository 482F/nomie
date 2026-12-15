import globals from 'globals'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'
import type { Linter } from 'eslint'
import eslintConfigPrettier from 'eslint-config-prettier/flat'
import eslintComment from 'eslint-plugin-eslint-comments'

import pluginVue from 'eslint-plugin-vue'
import vueTsEslintConfig from '@vue/eslint-config-typescript'
import skipFormatting from '@vue/eslint-config-prettier/skip-formatting'

/**
 * import を禁じる pattern。regex は、パッケージ名と相対パスで書いた import の両方を押さえる。
 * `allowImportNames` は静的な import で許す名前 (動的な import() はモジュール全体を受け取るので、名前によらず禁じる)
 */
type ImportPattern = {
  regex: string
  message: string
  allowImportNames?: string[]
}

/**
 * pattern の一覧から、静的な import を禁じる規則 (no-restricted-imports) と、動的な import() を禁じる規則 (no-restricted-syntax) を作る
 * (no-restricted-imports は動的な import() を見ない)。esquery の正規表現は `/` を含められないので、`\u002F` に置き換える
 */
function restrictImports(patterns: readonly ImportPattern[]) {
  return {
    'no-restricted-imports': [
      'error',
      {
        patterns: patterns.map(({ regex, message, allowImportNames }) => ({
          regex,
          message,
          ...(allowImportNames ? { allowImportNames } : {}),
        })),
      },
    ],
    'no-restricted-syntax': [
      'error',
      ...patterns.map(({ regex, message }) => ({
        selector: `ImportExpression[source.value=/${regex.replaceAll('/', '\\u002F')}/]`,
        message,
      })),
    ],
  } satisfies Linter.RulesRecord
}

/** client-core: ブラウザでも動き、画面と test に依存しない */
const corePatterns: ImportPattern[] = [
  {
    regex: '^@nomie/(client-web|test)(/|$)|(^|/)\\.\\./(client-web|test)/',
    message: 'client-core は client-web と test に依存しない。',
  },
  {
    regex: '^(vue$|vue/|@vue/)',
    message: 'client-core は画面に依存しない。',
  },
  {
    regex: '^node:',
    message:
      'client-core はブラウザでも動く。Node の機能は、使う側が interface 越しに渡す。',
  },
  {
    regex: '^@my/util/sql-store/(?!interface\\.ts$)',
    message:
      'SQL は @my/util/sql-store/interface.ts の sqlStoreI 越しに使う。実装は使う側が選ぶ。',
  },
]

/** client-web: test に依存しない */
const webPatterns: ImportPattern[] = [
  {
    regex: '^@nomie/test(/|$)|(^|/)\\.\\./test/',
    message: 'client-web は test に依存しない。',
  },
]

/** client-core のうち、画面の側が使える module (境の画面の側・エラー・同じワークスペースのキー・定義と型) */
const uiCoreModules =
  '(terminal-channel/(connect|type)|errors|workspace-key|plugin/type)\\.ts$|plugin/(definer|builtin)/'

/** client-web: 接続 (pinipi のクライアント) は本体の Worker の入口だけが使う */
const pinipiClientPattern: ImportPattern = {
  regex: '^@pinipi/client(/|$)',
  message: '接続は本体が持つ。host.ts の外で pinipi のクライアントを使わない。',
}

/** client-web の画面: 本体 (DB と接続) を持たず、境の向こうの端末の層を使う */
const webUiPatterns: ImportPattern[] = [
  {
    regex: `^@nomie/client-core/(?!${uiCoreModules})|(^|/)client-core/src/(?!${uiCoreModules})`,
    message:
      '画面は境の向こうの端末の層 (terminal-channel/connect.ts) と、エラー・定義・型だけを使う。本体の側は host.ts だけが組み立てる。',
  },
  pinipiClientPattern,
  {
    regex: '^@my/util/sql-store(/|$)',
    message: 'DB は本体が持つ。host.ts の外で sql-store を使わない。',
  },
]

/**
 * ブラウザでの確認用のページ (client-web/scripts/check-page): 画面の規則のうち、本体を通さずに DB を直接書き換えるのに要るものだけを外す
 * (sql-store、DB を store にする関数 (workspace.ts)、形式の記録の表 (internal-tables.ts))。接続 (pinipi) は使わない
 */
const checkPagePatterns: ImportPattern[] = [
  {
    regex: `^@nomie/client-core/(?!${uiCoreModules}|(workspace|internal-tables)\\.ts$)|(^|/)client-core/src/(?!${uiCoreModules}|(workspace|internal-tables)\\.ts$)`,
    message:
      '確認用のページは、画面の module と、DB を直接書き換えるのに要る workspace.ts と internal-tables.ts だけを使う。',
  },
  pinipiClientPattern,
]

/** client-web の host.ts (本体の Worker の入口) を import する */
const hostModule = '^\\.{1,2}/(.*/)?host\\.ts$'

/** client-web の画面: ページの端末の層 (terminal.ts。import すると本体の Worker を作る) は、アプリを組み立てる main.ts だけが使う */
const pageTerminalPattern: ImportPattern = {
  regex: '^\\.{1,2}/(.*/)?terminal\\.ts$',
  message:
    'ページの端末の層 (terminal.ts) は main.ts だけが import する。部品は useTerminal・useWorkspace (src/workspace) で受け取る。',
}

/** test: sqlite は helper の sql-store.ts を通す */
const testSqlitePatterns: ImportPattern[] = [
  {
    regex: '^@my/util/sql-store/node-sqlite\\.ts$',
    message:
      'テストの sqlite は test/src/helper/sql-store.ts の initSqlStore を使う (SQL_YIELD=1 で、文の実行の前に 1 拍待つ条件でも走らせるため)。',
  },
]

/** test: client-web のうち、本体の Worker を作る・本体の Worker の入口・アプリの組み立ては、import すると動き出すので使わない */
const testWebPatterns: ImportPattern[] = [
  {
    regex:
      '^@nomie/client-web/src/(terminal|host|main)\\.ts$|(^|/)client-web/src/(terminal|host|main)\\.ts$',
    message:
      'test は client-web の terminal.ts (本体の Worker を作る)・host.ts (本体の Worker の入口)・main.ts (アプリの組み立て) を import しない。端末の層は test/src/helper/terminal.ts で用意する。',
  },
]

/** test: 本体の側 (開く関数・端末の層・境の本体の側) は helper の terminal.ts だけが使う */
const testHostPatterns: ImportPattern[] = [
  {
    regex:
      '^@nomie/client-core/(workspace|terminal|terminal-channel/serve)\\.ts$|(^|/)client-core/src/(workspace|terminal|terminal-channel/serve)\\.ts$',
    message:
      '本体の側 (workspace.ts・terminal.ts・terminal-channel/serve.ts) は test/src/helper/terminal.ts だけが import する (画面の側のテストは通り道を通す)。',
  },
]

export default defineConfig([
  tseslint.configs.recommended,
  eslintConfigPrettier,
  {
    plugins: {
      'eslint-comments': eslintComment,
    },
    rules: {
      'eslint-comments/require-description': ['error', { ignore: [] }],
    },
  },
  ...pluginVue.configs['flat/essential'],
  ...vueTsEslintConfig(),
  skipFormatting,
  {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts,vue}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-empty-object-type': ['off'],
      '@typescript-eslint/no-explicit-any': ['off'],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/no-this-alias': ['off'],
    },
  },
  // パッケージの依存の向きと、動く環境の境界 (CLAUDE.md の「規約」)。
  // 同じファイルに当たる設定では、同じ規則は後のものが前のものを置き換えるので、ファイルの組ごとに、当たる pattern をすべて並べる
  {
    files: ['client-core/**/*.ts'],
    rules: restrictImports(corePatterns),
  },
  // user を指定して operator を呼ぶ内部の口は、本体のログイン (workspace.ts) だけが使う
  // (手元の operation の user をログイン中のユーザ以外にできるため)
  {
    files: ['client-core/**/*.ts'],
    ignores: ['client-core/src/workspace.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          property: 'operateAs',
          message:
            'operateAs (user を指定した operator) は workspace.ts のログインだけが使う。',
        },
      ],
    },
  },
  {
    files: ['client-web/**/*.{ts,vue}'],
    ignores: ['client-web/src/host.ts', 'client-web/scripts/check-page/**'],
    rules: restrictImports([
      ...webPatterns,
      ...webUiPatterns,
      {
        regex: hostModule,
        message:
          'host.ts は本体の Worker の入口で、どこからも import しない (ページは terminal.ts で Worker として作る)。',
      },
    ]),
  },
  // 同じ規則を置き換えるので、上の pattern をすべて並べ、terminal.ts を足す (確認用のページは今の設定のまま terminal.ts を使う)
  {
    files: ['client-web/src/**/*.{ts,vue}'],
    ignores: ['client-web/src/host.ts', 'client-web/src/main.ts'],
    rules: restrictImports([
      ...webPatterns,
      ...webUiPatterns,
      {
        regex: hostModule,
        message:
          'host.ts は本体の Worker の入口で、どこからも import しない (ページは terminal.ts で Worker として作る)。',
      },
      pageTerminalPattern,
    ]),
  },
  {
    files: ['client-web/scripts/check-page/**/*.ts'],
    rules: restrictImports([
      ...webPatterns,
      ...checkPagePatterns,
      {
        regex: hostModule,
        message:
          'host.ts は本体の Worker の入口で、どこからも import しない (ページは terminal.ts で Worker として作る)。',
      },
    ]),
  },
  {
    files: ['client-web/src/host.ts'],
    rules: restrictImports([
      ...webPatterns,
      {
        regex: '^\\.{1,2}/',
        message:
          'host.ts (本体の Worker の入口) は client-web の module を import しない (ページの module を本体の Worker に入れない)。',
      },
    ]),
  },
  {
    files: ['test/**/*.ts'],
    ignores: ['test/src/helper/sql-store.ts', 'test/src/helper/terminal.ts'],
    rules: restrictImports([
      ...testSqlitePatterns,
      ...testHostPatterns,
      ...testWebPatterns,
    ]),
  },
  {
    files: ['test/src/helper/sql-store.ts'],
    rules: restrictImports([...testHostPatterns, ...testWebPatterns]),
  },
  {
    files: ['test/src/helper/terminal.ts'],
    rules: restrictImports([...testSqlitePatterns, ...testWebPatterns]),
  },
  globalIgnores(['**/*.d.ts', 'client-web/dist/']),
])
