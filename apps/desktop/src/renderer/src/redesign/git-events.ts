/**
 * Git 工作区变更通知（渲染层进程内轻量事件总线）。
 *
 * 只在 GitWidget 写操作成功后派发，通知双层输入框摘要条与右侧只读审阅面板刷新；
 * 严禁在 useGitStatus.refresh() 内调用，以免形成递归刷新循环。
 */

type Listener = (root: string) => void

const listeners = new Set<Listener>()

export function emitGitWorkspaceChanged(root: string): void {
  if (!root) return
  for (const fn of listeners) fn(root)
}

export function onGitWorkspaceChanged(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
