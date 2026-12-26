import {
  compileScript,
  compileStyle,
  compileTemplate,
  parse,
} from '@vue/compiler-sfc'
import type { CompileSfc } from './build.ts'

/*
 * Vue の SFC を、写しのビルドのための JS と CSS にする (nomie の中のビルド。change user-plugins の 2 段目)。
 * script setup と template は 1 つの JS に入れ (`inlineTemplate`)、scoped の style は SFC ごとの id で属性を付ける
 */

/** パスから SFC の id (8 桁の 16 進) を作る (同じパスなら同じ id) */
export function sfcIdOf(path: string): string {
  let hash = 0x811c9dc5
  for (const char of path) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** Vue の SFC をコンパイルする。誤りがあれば例外 (最初の誤りの文) */
export const compileSfc: CompileSfc = (source, filename) => {
  const { descriptor, errors } = parse(source, { filename })
  const [first] = errors
  if (first !== undefined) {
    throw new Error(`${filename}: ${String(first)}`)
  }
  const id = sfcIdOf(filename)
  const scoped = descriptor.styles.some((style) => style.scoped)
  const scopeId = `data-v-${id}`
  let code: string
  let lang: 'ts' | 'js' = 'js'
  if (descriptor.script !== null || descriptor.scriptSetup !== null) {
    const script = compileScript(descriptor, {
      id,
      inlineTemplate: true,
      templateOptions: {
        scoped,
        compilerOptions: { scopeId: scoped ? scopeId : undefined },
      },
    })
    lang =
      (descriptor.scriptSetup ?? descriptor.script)?.lang === 'ts' ? 'ts' : 'js'
    code = script.content.replace(/^export default /m, 'const __sfc__ = ')
  } else {
    const template = compileTemplate({
      source: descriptor.template?.content ?? '',
      filename,
      id,
      scoped,
      compilerOptions: { scopeId: scoped ? scopeId : undefined },
    })
    const [templateError] = template.errors
    if (templateError !== undefined) {
      throw new Error(`${filename}: ${String(templateError)}`)
    }
    code = `${template.code}\nconst __sfc__ = { render }`
  }
  if (!code.includes('const __sfc__ = ')) {
    throw new Error(`${filename}: the compiled script has no default export`)
  }
  if (scoped) {
    code += `\n__sfc__.__scopeId = ${JSON.stringify(scopeId)}`
  }
  code += `\n__sfc__.__file = ${JSON.stringify(filename)}\nexport default __sfc__\n`
  const css = descriptor.styles.map((style) => {
    const compiled = compileStyle({
      source: style.content,
      filename,
      id: scopeId,
      scoped: style.scoped,
    })
    const [styleError] = compiled.errors
    if (styleError !== undefined) {
      throw new Error(`${filename}: ${String(styleError)}`)
    }
    return compiled.code
  })
  return { code, lang, css }
}
