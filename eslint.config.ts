import globals from 'globals'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'
import type { Linter } from 'eslint'
import eslintConfigPrettier from 'eslint-config-prettier/flat'
import eslintComment from 'eslint-plugin-eslint-comments'

import pluginVue from 'eslint-plugin-vue'
import vueTsEslintConfig from '@vue/eslint-config-typescript'
import skipFormatting from '@vue/eslint-config-prettier/skip-formatting'
import nomieRules from '@nomie/eslint-rules/device-local-reason.ts'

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

/** sender: Node で動く送り手。画面・test・ほかのアプリに依存しない */
const senderPatterns: ImportPattern[] = [
  {
    regex:
      '^@nomie/(client-web|client-tauri|test)(/|$)|(^|/)\\.\\./(client-web|client-tauri|test)/',
    message: 'sender は client-web・client-tauri・test に依存しない。',
  },
  {
    regex: '^(vue$|vue/|@vue/)',
    message: 'sender は画面に依存しない。',
  },
]

/** client-web: test に依存しない */
const webPatterns: ImportPattern[] = [
  {
    regex: '^@nomie/test(/|$)|(^|/)\\.\\./test/',
    message: 'client-web は test に依存しない。',
  },
]

/**
 * client-core のうち、画面の側が使える module (境の画面の側・エラー・同じワークスペースのキー・handle の規則・端末の印と本体の起動の引数・定義と型、
 * つながないワークスペースの判定・ユーザーのプラグインの写しと読み込みと公開する API (change user-plugins。DB と接続を持たない))
 */
const uiCoreModules =
  '(terminal-channel/(connect|type|text-packet)|errors|workspace-key|handle|query-language|device-mark|host-start|plugin/type|local-workspace|plugin-api|plugin-format)\\.ts$|plugin/(definer|builtin)/|user-plugin/'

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

/** client-web の本体の側 (web 版の Worker の入口 host.ts と、Tauri の PC 版と共に使う host-side/) を import する */
const hostModule = '^\\.{1,2}/(.*/)?(host\\.ts|host-side/.*)$'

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

/** 画面の URL を文字列で組み立てる書き方 (`/w/` か `#/w/` で始まる文字列と template literal の断片)。esquery の正規表現の `/` は `/` で書く */
const urlStringMessage =
  'URL を文字列で組み立てない。shell/url.ts の関数 (route の名前と params) を使う。'
const urlStringSelectors = [
  {
    selector: 'Literal[value=/^#?\\u002Fw\\u002F/]',
    message: urlStringMessage,
  },
  {
    selector: 'TemplateElement[value.raw=/^#?\\u002Fw\\u002F/]',
    message: urlStringMessage,
  },
]

/** restrictImports の規則に、URL を文字列で組み立てる書き方の禁止を足す (no-restricted-syntax は同じ規則を後の設定が置き換えるので、1 つの設定に並べる) */
function withUrlRules(rules: ReturnType<typeof restrictImports>) {
  return {
    ...rules,
    'no-restricted-syntax': [
      ...rules['no-restricted-syntax'],
      ...urlStringSelectors,
    ],
    // .vue のテンプレートは no-restricted-syntax が見ないので、テンプレートの式の中の文字列と、RouterLink の静的な to を禁じる
    'vue/no-restricted-syntax': ['error', ...urlStringSelectors],
    'vue/no-restricted-static-attribute': [
      'error',
      { key: 'to', element: 'RouterLink', message: urlStringMessage },
      { key: 'to', element: 'router-link', message: urlStringMessage },
    ],
  } satisfies Linter.RulesRecord
}

/**
 * restrictImports の規則に、登録のパスワードの列を表の定義から引く書き方の禁止を足す (change `os-secret-store` の design の Decision 4)。
 * 2 列を書くのは `registration-password.ts` の `writePasswords` だけで、そこは分割代入で引くので、この selector に当たらない。
 * 守れない: ほかのファイルでの分割代入と、列名を文字列で書いた文 (どちらもテストが行の文字列を読んで確かめる)
 */
function withPasswordColumnRules(rules: ReturnType<typeof restrictImports>) {
  const message =
    '登録のパスワードの列は registration-password.ts の writePasswords だけが書く (鍵があれば暗号文だけを書くため)。'
  return {
    ...rules,
    'no-restricted-syntax': [
      ...rules['no-restricted-syntax'],
      {
        selector:
          "MemberExpression[object.name='registrationColumns'][property.name=/^(serverPass|workspacePass)$/]",
        message,
      },
      {
        selector:
          "MemberExpression[object.property.name='columns'][property.name=/^(serverPass|workspacePass)$/]",
        message,
      },
    ],
  } satisfies Linter.RulesRecord
}

/** client-web の画面 (src) の import の規則: 上の pattern と、ページの端末の層 */
const webSrcPatterns: ImportPattern[] = [
  ...webPatterns,
  ...webUiPatterns,
  {
    regex: hostModule,
    message:
      'host.ts は本体の Worker の入口で、どこからも import しない (ページは terminal.ts で Worker として作る)。',
  },
  pageTerminalPattern,
]

/** test: DOM のテストの道具は、DOM のテストと helper/dom.ts だけが使う */
const testDomToolPatterns: ImportPattern[] = [
  {
    regex: '^(@vue/test-utils|happy-dom)(/|$)',
    message:
      '@vue/test-utils と happy-dom は、*.dom.spec.ts と test/src/helper/dom.ts だけが使う (それ以外の spec は node の環境で動く)。',
  },
]

/**
 * DOM のテスト (`*.dom.spec.ts`) が import できるもの (許す一覧)。本体の側は helper/dom.ts が Worker で動かすので、
 * DOM のテストは本体の側の module も、本体の側を同じプロセスで動かす helper も使わない
 */
const domSpecAllowed = `(vitest|vue|vue-router|@vue/test-utils)$|@nomie/client-web/src/(workspace|shell|ui|user-plugins)/|@nomie/client-core/(${uiCoreModules})|(\\.\\./)+helper/(dom|user-plugin|sendable-plugin)\\.ts$|\\./dom\\.ts$|\\./[^/]+\\.dom\\.spec\\.ts$`

const domSpecPatterns: ImportPattern[] = [
  {
    regex: `^(?!${domSpecAllowed})`,
    message:
      'DOM のテストが import できるのは vitest・vue・vue-router・@vue/test-utils・client-web の src/workspace・src/shell・src/ui・src/user-plugins・client-core の画面の module・helper/dom.ts・helper/user-plugin.ts・helper/sendable-plugin.ts だけ (本体の側は helper/dom.ts が Worker で動かす)。',
  },
]

/** helper/dom.ts が import できるもの: DOM のテストの一覧に、Worker を起こすのに要るもの (Node の Worker と URL、Worker とやりとりする型) を足す */
const domHelperPatterns: ImportPattern[] = [
  {
    regex: `^(?!${domSpecAllowed}|node:(worker_threads|url)$|\\./host-worker-type\\.ts$)`,
    message:
      'helper/dom.ts が import できるのは、DOM のテストの一覧と、node:worker_threads・node:url・host-worker-type.ts だけ (本体の側は Worker の中で動かす)。',
  },
]

/** 画面が使わないページの大域 (`location` などと、`window.location` などの形) を禁じる規則 */
function pageGlobalRules(names: string[]) {
  const message = (name: string) =>
    name === 'confirm'
      ? '確かめのダイアログは shell/confirm.ts の askConfirm で答えを待つ (Tauri の PC 版の window.confirm は Promise を返す)。'
      : '画面は location・history を使わない (タブはメモリの履歴で動く)。移動は router、読み直しは shell/reload.ts。'
  return {
    'no-restricted-globals': [
      'error',
      ...names.map((name) => ({ name, message: message(name) })),
    ],
    'no-restricted-properties': [
      'error',
      ...['window', 'globalThis', 'self'].flatMap((object) =>
        names.map((property) => ({
          object,
          property,
          message: message(property),
        }))
      ),
    ],
  }
}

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
  // 端末固有の設定 (deviceLocal) を使う行に、使う理由の注記を求める (change device-local-timer の Decision 4)。
  // 対象はプラグインのコード (ビルトイン・共通の端末の部分・テスト用のプラグイン・UI プラグイン)。
  // 規則のテストは test/src/eslint-rules/device-local-reason.spec.ts。
  // 本体の端末固有の設定の口と「この端末だけの設定」の画面は、プラグインの使用でないので対象にしない
  {
    files: [
      'client-core/src/plugin/**/*.ts',
      'client-web/src/ui/**/*.{ts,vue}',
      'test/src/helper/**/*.ts',
    ],
    // 定義の builder は宣言を扱うだけで、端末固有の設定を使わない
    ignores: ['client-core/src/plugin/definer/**'],
    plugins: { nomie: nomieRules },
    rules: { 'nomie/device-local-reason': 'error' },
  },
  // パッケージの依存の向きと、動く環境の境界 (CLAUDE.md の「規約」)。
  // 同じファイルに当たる設定では、同じ規則は後のものが前のものを置き換えるので、ファイルの組ごとに、当たる pattern をすべて並べる
  {
    files: ['client-core/**/*.ts'],
    rules: withPasswordColumnRules(restrictImports(corePatterns)),
  },
  {
    files: ['sender/**/*.ts'],
    rules: restrictImports(senderPatterns),
  },
  // user を指定して operator を呼ぶ内部の口は、本体のログインと送り手の登録 (workspace.ts) だけが使う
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
            'operateAs (user を指定した operator) は workspace.ts のログインと送り手の登録だけが使う。',
        },
      ],
    },
  },
  {
    files: ['client-web/**/*.{ts,vue}'],
    ignores: [
      'client-web/src/host.ts',
      'client-web/src/host-side/**',
      'client-web/scripts/check-page/**',
    ],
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
  // 同じ規則を置き換えるので、上の pattern をすべて並べ、terminal.ts を足す (確認用のページは今の設定のまま terminal.ts を使う)。
  // URL を文字列で組み立てる書き方も禁じる (URL を組み立てる shell/url.ts と router.ts は、import の規則だけの設定に分ける)
  {
    files: ['client-web/src/**/*.{ts,vue}'],
    ignores: [
      'client-web/src/host.ts',
      'client-web/src/host-side/**',
      'client-web/src/main.ts',
      'client-web/src/shell/url.ts',
      'client-web/src/shell/router.ts',
    ],
    rules: withUrlRules(restrictImports(webSrcPatterns)),
  },
  // 画面は location・history を使わない (change tab-shell の Decision 4)。Tauri 版のタブはメモリの履歴なので、ページの URL を読むと位置を取り違える。
  // 除くのは、タブの外枠と、ページ全体を読み直す 1 か所。
  // 確かめのダイアログは shell/confirm.ts の askConfirm を通す (Tauri の PC 版の window.confirm は答えの Promise を返し、boolean として読むと待たずに「はい」になる)
  {
    files: [
      'client-web/src/ui/**/*.{ts,vue}',
      'client-web/src/shell/**/*.{ts,vue}',
    ],
    ignores: [
      'client-web/src/shell/tabs/**',
      'client-web/src/shell/reload.ts',
      'client-web/src/shell/confirm.ts',
    ],
    rules: pageGlobalRules(['location', 'history', 'confirm']),
  },
  {
    files: [
      'client-web/src/shell/tabs/**/*.{ts,vue}',
      'client-web/src/shell/reload.ts',
      'client-web/src/tauri/**/*.{ts,vue}',
    ],
    rules: pageGlobalRules(['confirm']),
  },
  {
    files: ['client-web/src/shell/url.ts', 'client-web/src/shell/router.ts'],
    rules: restrictImports(webSrcPatterns),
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
        regex: '^\\.{1,2}/(?!host-side/[^/]+\\.ts$)',
        message:
          'host.ts (本体の Worker の入口) は client-web の module のうち host-side/ だけを import する (ページの module を本体の Worker に入れない)。',
      },
    ]),
  },
  {
    files: ['client-web/src/host-side/**/*.ts'],
    rules: restrictImports([
      ...webPatterns,
      {
        regex: '^(?!\\./[^/]+\\.ts$)\\.{1,2}/',
        message:
          'host-side/ (本体の側) は host-side/ の中だけを import する (ページの module と、web 版のタブの引き継ぎのロックを持つ host.ts を入れない)。',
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
      ...testDomToolPatterns,
    ]),
  },
  {
    files: ['test/src/helper/sql-store.ts'],
    rules: restrictImports([
      ...testHostPatterns,
      ...testWebPatterns,
      ...testDomToolPatterns,
    ]),
  },
  {
    files: ['test/src/helper/terminal.ts'],
    rules: restrictImports([
      ...testSqlitePatterns,
      ...testWebPatterns,
      ...testDomToolPatterns,
    ]),
  },
  // DOM のテストと helper/dom.ts: 同じ規則を置き換えるので、今の test の pattern も並べ直し、許す一覧に合わない import を禁じる
  {
    files: ['test/**/*.dom.spec.ts'],
    rules: restrictImports([
      ...testSqlitePatterns,
      ...testHostPatterns,
      ...testWebPatterns,
      ...domSpecPatterns,
    ]),
  },
  {
    files: ['test/src/helper/dom.ts'],
    rules: restrictImports([
      ...testSqlitePatterns,
      ...testHostPatterns,
      ...testWebPatterns,
      ...domHelperPatterns,
    ]),
  },
  globalIgnores([
    '**/*.d.ts',
    'client-web/dist/',
    // Android の本体の bundle (build:engine の出力)
    'client-web/dist-engine/',
    // Tauri と Gradle のビルドの成果物 (client-tauri は JavaScript のコードを持たない)
    'client-tauri/src-tauri/target/',
    'client-tauri/src-tauri/gen/',
  ]),
])
