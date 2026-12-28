/*
 * ブラウザ (本体の Worker とページ) で、module のテキストを blob: の URL で評価する (change user-plugins の design の Decision 2)。
 * URL は取り消さない: 写しの module は再 export の module の URL を指し、動的な import は後で解決するので、取り消すと読めなくなりうる (写しの数だけで小さい)
 */
export async function importBlobModule(
  text: string
): Promise<{ url: string; module: object }> {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }))
  return { url, module: (await import(/* @vite-ignore */ url)) as object }
}
