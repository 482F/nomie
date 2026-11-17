import globals from 'globals'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'
import eslintConfigPrettier from 'eslint-config-prettier/flat'
import eslintComment from 'eslint-plugin-eslint-comments'

import pluginVue from 'eslint-plugin-vue'
import vueTsEslintConfig from '@vue/eslint-config-typescript'
import skipFormatting from '@vue/eslint-config-prettier/skip-formatting'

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
  // 同じファイルに当たる no-restricted-imports は後の設定が前の設定を置き換えるので、パッケージごとに 1 つにまとめる
  {
    files: ['client-core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex:
                '^@nomie/(client-web|test)(/|$)|(^|/)\\.\\./(client-web|test)/',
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
          ],
        },
      ],
    },
  },
  {
    files: ['client-web/**/*.{ts,vue}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^@nomie/test(/|$)|(^|/)\\.\\./test/',
              message: 'client-web は test に依存しない。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['test/**/*.ts'],
    ignores: ['test/src/helper/sql-store.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^@my/util/sql-store/node-sqlite\\.ts$',
              message:
                'テストの sqlite は test/src/helper/sql-store.ts の initSqlStore を使う (SQL_YIELD=1 で、文の実行の前に 1 拍待つ条件でも走らせるため)。',
            },
          ],
        },
      ],
    },
  },
  globalIgnores(['**/*.d.ts', 'client-web/dist/']),
])
