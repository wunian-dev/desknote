import { Minus, X, ArrowLeft, Plus, Pin, PinOff, Maximize2 } from "lucide-react";
import type { ReactNode } from "react";
import type { Settings } from "../types";

interface Props {
  settings: Settings;
  tabs?: ReactNode;
  onToggleMode: () => void;
  onTogglePin: () => void;
  onMinimize: () => void;
  onClose: () => void;
  onAddBoard: () => void;
}

export default function TopBar({
  settings,
  tabs,
  onToggleMode,
  onTogglePin,
  onMinimize,
  onClose,
  onAddBoard,
}: Props) {
  const isWork = settings.mode === "work";
  return (
    <div className="topbar">
      <div className="drag-region topbar-drag" data-tauri-drag-region="deep">
        <span className="title">{isWork ? "工作模式" : "DeskNote"}</span>
        {isWork && tabs}
      </div>

      {isWork ? (
        <>
          <button
            className="icon-btn"
            title={`置顶：${settings.workAlwaysOnTop ? "开" : "关"}（点击切换）`}
            aria-pressed={settings.workAlwaysOnTop}
            onClick={onTogglePin}
          >
            {settings.workAlwaysOnTop ? <Pin size={17} /> : <PinOff size={17} />}
          </button>
          <button className="icon-btn" title="新建画板" onClick={onAddBoard}>
            <Plus size={17} />
          </button>
          <button className="icon-btn" title="返回正常模式（设置 / 历史）" onClick={onToggleMode}>
            <ArrowLeft size={17} />
          </button>
        </>
      ) : (
        <button className="icon-btn" title="进入工作模式" onClick={onToggleMode}>
          <Maximize2 size={17} />
        </button>
      )}

      <button className="icon-btn" title="最小化" onClick={onMinimize}>
        <Minus size={17} />
      </button>
      <button className="icon-btn" title="关闭" onClick={onClose}>
        <X size={17} />
      </button>
    </div>
  );
}
