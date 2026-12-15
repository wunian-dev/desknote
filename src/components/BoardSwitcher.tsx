import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Check, Pencil, Trash2, X, Plus } from "lucide-react";
import type { Board } from "../types";

/** 悬浮提示（fixed 定位，portal 到 body，避免被遮罩/裁切） */
function HoverTip({ text, anchor }: { text: string; anchor: DOMRect }) {
  const [pos, setPos] = useState({ left: 0, top: 0, below: false });
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = tipRef.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const pad = 6;
    const left = Math.min(Math.max(pad, anchor.left + anchor.width / 2 - w / 2), window.innerWidth - w - pad);
    // 优先显示在标签下方；下方放不下就放上方
    const below = anchor.bottom + pad + h <= window.innerHeight;
    setPos({ left, top: below ? anchor.bottom + pad : Math.max(pad, anchor.top - h - pad), below });
  }, [anchor, text]);

  return createPortal(
    <div
      ref={tipRef}
      className={`hover-tip ${pos.below ? "below" : "above"}`}
      style={{ left: pos.left, top: pos.top }}
      role="tooltip"
    >
      {text}
    </div>,
    document.body,
  );
}

interface Props {
  boards: Board[];
  currentBoard: string;
  onSelect: (id: string) => void;
  /** 新建画板，传入用户输入的名称，返回新画板 id（null 表示创建失败） */
  onCreate: (name: string) => Promise<string | null>;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  /** 各画板「到点告警中」条数：用于顶栏画板名红标 + 下拉里对应画板红点 */
  alarmBoards?: Record<string, number>;
}

type Mode = "list" | "add" | { renameId: string };

/** 顶栏画板切换器：点击当前画板弹出下拉，列出全部画板，可就地新建 / 重命名 / 删除 */
export default function BoardSwitcher({
  boards,
  currentBoard,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  alarmBoards,
}: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const [mode, setMode] = useState<Mode>("list");
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [tip, setTip] = useState<{ text: string; rect: DOMRect } | null>(null);

  const current = boards.find((b) => b.id === currentBoard);
  const alarmTotal = Object.values(alarmBoards ?? {}).reduce((a, b) => a + b, 0);
  const showTip = (text: string) => (e: React.MouseEvent<HTMLElement>) => {
    setTip({ text, rect: e.currentTarget.getBoundingClientRect() });
  };
  const hideTip = () => setTip(null);

  // 菜单打开 / 窗口缩放 / 失焦时收起提示，避免残影
  useEffect(() => {
    if (open) setTip(null);
  }, [open]);
  useEffect(() => {
    const hide = () => setTip(null);
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    return () => {
      window.removeEventListener("resize", hide);
      window.removeEventListener("blur", hide);
    };
  }, []);

  // 关闭时复位编辑态
  useEffect(() => {
    if (!open) {
      setMode("list");
      setDraft("");
      setBusy(false);
    }
  }, [open]);

  // 进入新建 / 重命名态后自动聚焦并选中文本。
  // 用 useLayoutEffect + 同步 focus（不用 setTimeout）：避免抽屉里其它组件抢焦点，
  // 也避免焦点还没落到输入框时用户就按 Ctrl+V（粘贴会跑去别处）。
  useLayoutEffect(() => {
    if (!open || mode === "list") return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [open, mode]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const computePos = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    // 防止菜单超出窗口右/下边界
    const rows = boards.length + 1;
    const menuH = Math.min(window.innerHeight * 0.6, rows * 32 + 14);
    const top =
      r.bottom + 4 + menuH > window.innerHeight
        ? Math.max(4, r.top - menuH - 4)
        : r.bottom + 4;
    const left = Math.min(r.left, Math.max(4, window.innerWidth - 220));
    setPos({ top, left });
  };

  const toggle = () => {
    if (!open && btnRef.current) computePos();
    setOpen((o) => !o);
  };

  // 窗口缩放 / 失焦时菜单位置失效，直接关闭
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  const startAdd = () => {
    setDraft("");
    setMode("add");
  };

  const startRename = (b: Board) => {
    setDraft(b.name);
    setMode({ renameId: b.id });
  };

  const cancelEdit = () => {
    setMode("list");
    setDraft("");
  };

  const submit = async () => {
    if (busy) return;
    if (mode === "add") {
      setBusy(true);
      try {
        const id = await onCreate(draft.trim());
        // 新建后自动切到该画板，无需再手动选
        if (id) onSelect(id);
        setMode("list");
        setDraft("");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (mode !== "list") {
      const name = draft.trim();
      if (name) onRename(mode.renameId, name);
      cancelEdit();
    }
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      void submit();
    }
    if (e.key === "Escape") {
      e.preventDefault();
      // 仅退出编辑态，不关闭整个菜单
      cancelEdit();
    }
  };

  const menu = (
    <div
      ref={menuRef}
      className="board-menu"
      style={{ top: pos.top, left: pos.left }}
      data-tauri-drag-region="false"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {boards.map((b) =>
        typeof mode === "object" && mode.renameId === b.id ? (
          <div className="board-menu-edit" key={b.id}>
            <input
              ref={inputRef}
              className="board-menu-input"
              value={draft}
              maxLength={30}
              placeholder="画板名称"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onInputKeyDown}
            />
            <button
              type="button"
              className="board-menu-mini"
              title="保存（Enter）"
              onClick={() => void submit()}
            >
              <Check size={13} />
            </button>
            <button type="button" className="board-menu-mini" title="取消（Esc）" onClick={cancelEdit}>
              <X size={13} />
            </button>
          </div>
        ) : (
          <div className="board-menu-row" key={b.id}>
            <button
              type="button"
              className={`board-menu-item ${b.id === currentBoard ? "active" : ""}`}
              onMouseEnter={showTip(b.name)}
              onMouseLeave={hideTip}
              onClick={() => {
                onSelect(b.id);
                setOpen(false);
              }}
            >
              <span>{b.name}</span>
              {!!alarmBoards?.[b.id] && (
                <span className="board-menu-alarm" title={`${alarmBoards[b.id]} 条提醒告警中`}>
                  {alarmBoards[b.id] > 9 ? "9+" : alarmBoards[b.id]}
                </span>
              )}
              {b.id === currentBoard && <Check size={13} />}
            </button>
            <button
              type="button"
              className="board-menu-mini"
              title="重命名"
              onClick={() => startRename(b)}
            >
              <Pencil size={12} />
            </button>
            {b.id !== "inbox" && (
              <button
                type="button"
                className="board-menu-mini danger"
                title="删除画板"
                onClick={() => onDelete(b.id)}
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>
        ),
      )}

      <div className="board-menu-foot">
        {mode === "add" ? (
          <>
            <input
              ref={inputRef}
              className="board-menu-input"
              value={draft}
              maxLength={30}
              placeholder="新画板名称"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onInputKeyDown}
            />
            <button
              type="button"
              className="board-menu-mini"
              title="创建（Enter）"
              disabled={busy}
              onClick={() => void submit()}
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              className="board-menu-mini"
              title="取消（Esc）"
              onClick={cancelEdit}
            >
              <X size={13} />
            </button>
          </>
        ) : (
          <button type="button" className="board-menu-add" onClick={startAdd}>
            <Plus size={13} />
            新建画板
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <button
        type="button"
        ref={btnRef}
        className="board-switch"
        data-tauri-drag-region="false"
        title={alarmTotal > 0 ? `切换画板（有 ${alarmTotal} 条提醒告警中）` : "切换画板"}
        onMouseDown={(e) => e.stopPropagation()}
        onMouseEnter={current ? showTip(current.name) : undefined}
        onMouseLeave={hideTip}
        onClick={toggle}
      >
        {current?.name ?? "画板"}
        {alarmTotal > 0 && <span className="board-alarm-dot">{alarmTotal > 9 ? "9+" : alarmTotal}</span>}
        <ChevronDown size={12} />
      </button>
      {open && createPortal(menu, document.body)}
      {tip && !open && <HoverTip text={tip.text} anchor={tip.rect} />}
    </>
  );
}
