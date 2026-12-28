/*
 * ページ全体を読み直す (外枠の「再読み込み」)。画面は location・history を使わない (change tab-shell の Decision 4。eslint) ので、
 * ページ全体の読み直しはここの 1 か所に寄せる
 */
export function reloadPage() {
  window.location.reload()
}
