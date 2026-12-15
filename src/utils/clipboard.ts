import type { ViewItem } from "../App";

/** 复制待办内容：文本复制文字，图片复制位图到剪贴板 */
export async function copyItem(it: ViewItem): Promise<void> {
  if (it.type === "image") {
    if (!it.imageUrl) return;
    const blob = await (await fetch(it.imageUrl)).blob();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  } else {
    await navigator.clipboard.writeText(it.text);
  }
}
