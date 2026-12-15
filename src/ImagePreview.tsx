import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "./api";

/**
 * 独立图片预览窗口（label: image-preview）：
 * 屏幕居中显示大图，点击任意处 / Esc 关闭。
 */
export default function ImagePreview() {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .getPreviewImage()
      .then((d) => {
        if (!alive) return;
        if (d) setSrc(d);
        else setFailed(true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void getCurrentWindow().close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      alive = false;
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div className="preview-root" onClick={() => void getCurrentWindow().close()}>
      {src ? (
        <img src={src} alt="放大查看" draggable={false} />
      ) : (
        <div className="preview-hint">{failed ? "图片加载失败" : "加载中…"}</div>
      )}
    </div>
  );
}
