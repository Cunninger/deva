/**
 * 对话阅读宽度（设置 → 通用与外观）：default（668px）/ wide（860px）。
 * - 存 ~/.deva/config.json 的 `chatWidth`；缺省或无效值按 `default`。
 * - 生效方式：写 <html data-chat-width="wide">（default 不写属性）。
 */

export type ChatWidth = 'default' | 'wide'

function isChatWidth(v: unknown): v is ChatWidth {
  return v === 'default' || v === 'wide'
}

/** 从 config.json 同步读取（首帧用）。 */
export function readChatWidth(): ChatWidth {
  try {
    const v = window.deva?.config?.getSync()?.chatWidth
    if (isChatWidth(v)) return v
  } catch {
    /* 纯 web 预览不可用时回退默认 */
  }
  return 'default'
}

/** 应用到页面。 */
export function applyChatWidth(width: ChatWidth): void {
  const root = document.documentElement
  if (width === 'wide') root.setAttribute('data-chat-width', 'wide')
  else root.removeAttribute('data-chat-width')
}

/** 立即生效并落盘。 */
export function saveChatWidth(width: ChatWidth): void {
  applyChatWidth(width)
  void window.deva?.config?.set({ chatWidth: width })
}
