import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * 依据容器宽/高给工作模式设置自适应字号：
 * 窄条收小字号、宽大放大字号。
 * compact 仅「吸附上/下边」时成立（宽 > 1000 且 高 < 300）：此时列表切换为
 * 横向自动换行的紧凑卡片条；窗口拉高超过阈值即恢复普通纵向卡片列表。
 */
export function useAutoFit(
  ref: RefObject<HTMLElement | null>,
  deps: unknown[] = [],
): { scale: number; compact: boolean } {
  const [fit, setFit] = useState({ scale: 1, compact: false });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      // 以 320 逻辑宽为基准：120~480 映射 0.82~1.12
      const sw = Math.min(1.12, Math.max(0.82, w / 320));
      // 仅吸附上下边（全宽 + 矮）时启用横向紧凑布局；普通窄窗口永不触发
      const compact = w > 1000 && h < 300;
      setFit((prev) =>
        Math.abs(prev.scale - sw) < 0.01 && prev.compact === compact
          ? prev
          : { scale: sw, compact },
      );
    };
    apply();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(apply);
      ro.observe(el);
    }
    window.addEventListener("resize", apply);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", apply);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return fit;
}
