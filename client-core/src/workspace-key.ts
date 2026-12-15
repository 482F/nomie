import { normalizeWorkspaceName } from '@pinipi/client/workspace-secret.ts'

/**
 * 同じワークスペースを見分けるキー。サーバの URL の文字列と、pinipi の正規化 (NFKC) を通したワークスペースの名前の組から作る。
 * サーバの URL は正規化しない (同じサーバを違う書き方の URL で開くと、別のワークスペースになる)。
 * 端末の層 (同じワークスペースを 2 つ開かない) と、画面の側の突き合わせが使う
 */
export function workspaceKey(serverUrl: string, workspaceName: string): string {
  return JSON.stringify([serverUrl, normalizeWorkspaceName(workspaceName)])
}

/** 2 つのワークスペースの名前が、pinipi の正規化 (NFKC) を通して同じか。URL から登録を探す画面が使う (正規化を 1 か所に閉じる) */
export function isSameWorkspaceName(a: string, b: string): boolean {
  return normalizeWorkspaceName(a) === normalizeWorkspaceName(b)
}
