import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Undo2,
  Trash2,
  Check,
  ImageIcon,
  ArrowUp,
  Copy,
  CheckCheck,
  PenLine,
  ClipboardPaste,
  X,
  Bell,
} from "lucide-react";
import type { Settings } from "../types";
import type { ViewItem } from "../App";
import { useAutoFit } from "../hooks/useAutoFit";
import { copyItem } from "../utils/clipboard";
import { inkToPng, type InkStroke } from "../utils/ink";
import InkPad from "./InkPad";
import { api } from "../api";
import { startAlarm, stopAlarm } from "../utils/alarm";
import { listen } from "@tauri-apps/api/event";

const EMPTY_HINT = "记一条待办… 手写 / 粘贴 / 拖入图片";
const FOCUS_HINT = "Enter 换行，Ctrl+Enter 挂上画板";

/** 紧凑模式（吸附上下边）下的悬停详情：fixed 定位 + portal，完整显示被省略号截断的文本 */
function CompactTip({ text, anchor }: { text: string; anchor: DOMRect }) {
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const pad = 6;
    const left = Math.min(Math.max(pad, anchor.left), Math.max(pad, window.innerWidth - w - pad));
    // 吸附在下边上时通常放上方，吸在上边时放下方；上下都放不下时取空间更大的一侧并贴边
    const below = anchor.bottom + pad + h <= window.innerHeight;
    const aboveTop = anchor.top - h - pad;
    const top = below ? anchor.bottom + pad : Math.max(pad, aboveTop);
    setPos({ left, top, below });
  }, [text, anchor]);

  // 详情里的文本可能很长，限制宽度并允许内部纵向滚动
  return createPortal(
    <div
      ref={tipRef}
      className={`hover-tip compact-tip ${pos?.below ? "below" : "above"}`}
      style={pos ? { left: pos.left, top: pos.top } : { left: "0px", top: "0px", visibility: "hidden" }}
      role="tooltip"
    >
      {text}
    </div>,
    document.body,
  );
}

/** 提醒时间显示：完整（今天 18:30 / 明天 09:00 / 12-20 14:00） */
function fmtRemind(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const tomorrow = new Date(now.getTime() + 86400000);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  if (sameDay) return `今天 ${hm}`;
  if (isTomorrow) return `明天 ${hm}`;
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${hm}`;
}
/** 卡片按钮上的短显示：今天 18:30 → 18:30；其它 → 12-20 14:00 */
function fmtRemindShort(ts: number): string {
  const s = fmtRemind(ts);
  return s.startsWith("今天 ") ? s.slice(3) : s;
}

/** 提醒时间面板：年月日时分，直接在 body 上 fixed 定位（避免被卡片裁剪） */
function RemindPanel({
  anchor,
  value,
  onCancel,
  onSave,
}: {
  anchor: DOMRect;
  value: number | null;
  onCancel: () => void;
  onSave: (ts: number | null) => void;
}) {
  const d = value ? new Date(value) : new Date(Date.now() + 30 * 60000);
  // 默认把秒清零、分钟取 5 的倍数（没设过提醒时：现在 + 30 分钟）
  const [y, setY] = useState(d.getFullYear());
  const [mo, setMo] = useState(d.getMonth() + 1);
  const [day, setDay] = useState(d.getDate());
  const [hh, setHh] = useState(d.getHours());
  const [mm, setMm] = useState(value ? d.getMinutes() : Math.ceil(d.getMinutes() / 5) * 5);
  const [err, setErr] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onCancel();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onCancel]);

  // 面板位置：优先在按钮下方，放不下就放上方
  const W = 300;
  const H = 214;
  const pad = 6;
  const left = Math.min(Math.max(pad, anchor.left - W + anchor.width), window.innerWidth - W - pad);
  const below = anchor.bottom + H + pad <= window.innerHeight;
  const top = below ? anchor.bottom + 4 : Math.max(pad, anchor.top - H - 4);

  const save = () => {
    const m = Number(mm);
    const h = Number(hh);
    const dd = Number(day);
    if (!Number.isFinite(m) || m < 0 || m > 59) return setErr("分钟 0~59");
    if (!Number.isFinite(h) || h < 0 || h > 23) return setErr("小时 0~23");
    if (!Number.isFinite(dd) || dd < 1 || dd > 31) return setErr("日期不对");
    const t = new Date(y, mo - 1, dd, h, m, 0, 0);
    if (t.getMonth() !== mo - 1 || t.getDate() !== dd) return setErr("这一天不存在");
    setErr("");
    onSave(t.getTime());
  };

  return createPortal(
    <div
      ref={ref}
      className="remind-panel"
      style={{ left, top, width: W }}
      data-tauri-drag-region="false"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="remind-title">
        <Bell size={13} /> 提醒时间
      </div>
      <div className="remind-row">
        <label>日期</label>
        <div className="remind-date">
          <select className="sel-year" value={y} onChange={(e) => setY(Number(e.target.value))}>
            {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() + i).map((v) => (
              <option key={v} value={v}>
                {v}年
              </option>
            ))}
          </select>
          <select className="sel-month" value={mo} onChange={(e) => setMo(Number(e.target.value))}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((v) => (
              <option key={v} value={v}>
                {v}月
              </option>
            ))}
          </select>
          <select className="sel-day" value={day} onChange={(e) => setDay(Number(e.target.value))}>
            {Array.from({ length: 31 }, (_, i) => i + 1).map((v) => (
              <option key={v} value={v}>
                {v}日
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="remind-row">
        <label>时间</label>
        <div className="remind-time">
          <select className="sel-hour" value={hh} onChange={(e) => setHh(Number(e.target.value))}>
            {Array.from({ length: 24 }, (_, i) => i).map((v) => (
              <option key={v} value={v}>
                {String(v).padStart(2, "0")}时
              </option>
            ))}
          </select>
          <select className="sel-min" value={mm} onChange={(e) => setMm(Number(e.target.value))}>
            {Array.from({ length: 60 }, (_, i) => i).map((v) => (
              <option key={v} value={v}>
                {String(v).padStart(2, "0")}分
              </option>
            ))}
          </select>
        </div>
      </div>
      {err && <div className="remind-err">{err}</div>}
      <div className="remind-foot">
        <button type="button" className="small-btn" onClick={() => onSave(null)}>
          清除提醒
        </button>
        <div style={{ flex: 1 }} />
        <button type="button" className="small-btn" onClick={onCancel}>
          取消
        </button>
        <button type="button" className="small-btn primary" onClick={save}>
          保存
        </button>
      </div>
    </div>,
    document.body,
  );
}

interface Props {
  settings: Settings;
  items: ViewItem[];
  onComplete: (id: string) => void;
  onDelete: (id: string) => void;
  onUndo: () => Promise<void>;
  onAddText: (boardId: string, text: string) => Promise<void>;
  /** 双击编辑一条文字待办：原地保存新文本 */
  onUpdateText: (id: string, text: string) => void;
  onAddImage: (boardId: string, dataUrl: string) => Promise<void>;
  /** 拖拽进来的本地文件路径：由父组件逐张导入并挂到当前画板 */
  onDropFiles: (paths: string[]) => Promise<{ ok: number; fail: number }>;
  /** 设置/取消一条待办的提醒时间（毫秒时间戳；null 取消） */
  onSetRemind: (id: string, remindAt: number | null) => void;
  /** 点击提醒条跳转：{boardId,itemId,at} 变化后滚动到该卡片并高亮 */
  focusRemind?: { boardId: string; itemId: string; at: number } | null;
  onClearFocusRemind?: () => void;
  /** 点击顶部提醒条：切到对应画板并定位到该条（方案 2） */
  onJumpToRemind?: (boardId: string, itemId: string) => void;
}

export default function WorkMode({
  settings,
  items,
  onComplete,
  onDelete,
  onUndo,
  onAddText,
  onUpdateText,
  onAddImage,
  onDropFiles,
  onSetRemind,
  focusRemind,
  onClearFocusRemind,
  onJumpToRemind,
}: Props) {
  const current = settings.currentBoard;
  const todos = items
    .filter((i) => i.boardId === current && i.status === "todo")
    .sort((a, b) => a.createdAt - b.createdAt);

  const [text, setText] = useState("");
  // 待挂图片队列：支持一次粘贴多张，逐张预览、可单独移除
  const [imgs, setImgs] = useState<string[]>([]);
  const addImgs = (urls: string[]) =>
    setImgs((prev) => {
      const next = [...prev];
      for (const u of urls) if (u && !next.includes(u)) next.push(u);
      return next;
    });
  const removeImg = (i: number) => setImgs((prev) => prev.filter((_, idx) => idx !== i));
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [placeholder, setPlaceholder] = useState(EMPTY_HINT);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { scale, compact } = useAutoFit(listRef, [current, todos.length]);

  // 完成圆随卡片大小自适应：卡片高（多行文本 / 图片）时把 .tall 类挂上，圆放大到 36px
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const sync = () => {
      // 紧凑横条模式下卡片固定很矮，不走「高卡片放大」逻辑
      const isCompact = list.classList.contains("compact");
      for (const el of Array.from(list.querySelectorAll<HTMLElement>(":scope > .memo"))) {
        el.classList.toggle("tall", !isCompact && el.offsetHeight > 50);
      }
    };
    sync();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(sync);
      ro.observe(list);
    }
    window.addEventListener("resize", sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [todos.length, current, compact, text, imgs.length]);
  const [inkOpen, setInkOpen] = useState(false);
  const [focusFlash, setFocusFlash] = useState(false);
  // 拖拽图片文件进窗口：高亮提示 + 拖放后短暂提示结果
  const [dragOver, setDragOver] = useState(false);
  const [dropToast, setDropToast] = useState<string | null>(null);
  const dropToastTimer = useRef<number | undefined>(undefined);
  // 到点提醒（持续告警）：activeIds = 后端当前「到点未清除」的条目 id；
  // alarmOn = 正在响铃+抖动的那 10 秒（每 3 分钟一轮，直到手动清除/完成/删除/退出）
  const todosRef = useRef(todos);
  todosRef.current = todos;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const [activeIds, setActiveIds] = useState<Set<string>>(new Set());
  const [alarmOn, setAlarmOn] = useState(false);
  const [dueNote, setDueNote] = useState<{ id: string; boardId: string; text: string } | null>(null);
  const dueTimer = useRef<number | undefined>(undefined);
  const activeRef = useRef<Set<string>>(new Set());
  activeRef.current = activeIds;
  const alarmStopTimer = useRef<number | undefined>(undefined);
  // 提醒：哪条待办正在编辑提醒（null 无），面板位置（fixed，portal 到 body）
  const [remindFor, setRemindFor] = useState<{ id: string; rect: DOMRect } | null>(null);
  // 双击编辑：当前正在编辑的文字待办 id 与草稿
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const editRef = useRef<HTMLTextAreaElement>(null);
  const startEdit = (it: ViewItem) => {
    if (it.type !== "text") return;
    setEditingId(it.id);
    setEditDraft(it.text);
    setTip(null);
    // 等编辑框渲染后聚焦并全选，直接可改
    window.setTimeout(() => {
      const el = editRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    }, 0);
  };
  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft("");
  };
  const commitEdit = () => {
    const id = editingId;
    if (!id) return;
    const t = editDraft.trim();
    const orig = todos.find((x) => x.id === id)?.text ?? "";
    setEditingId(null);
    setEditDraft("");
    // 空内容或没改就不提交
    if (!t || t === orig) return;
    onUpdateText(id, t);
  };
  const showDropToast = (msg: string) => {
    setDropToast(msg);
    window.clearTimeout(dropToastTimer.current);
    dropToastTimer.current = window.setTimeout(() => setDropToast(null), 2400);
  };
  const onDropFilesRef = useRef(onDropFiles);
  onDropFilesRef.current = onDropFiles;

  // 监听 Tauri 文件拖放事件（tauri.conf.json dragDropEnabled: true）
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | null = null;
    (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        const off = await getCurrentWebview().onDragDropEvent((ev) => {
          if (!alive) return;
          const p = ev.payload;
          if (p.type === "enter" || p.type === "over") {
            setDragOver(true);
          } else if (p.type === "drop") {
            setDragOver(false);
            const paths = p.paths ?? [];
            if (paths.length === 0) return;
            void (async () => {
              try {
                const r = await onDropFilesRef.current(paths);
                if (r.ok > 0 || r.fail === 0) {
                  showDropToast(
                    r.fail > 0
                      ? `已挂上 ${r.ok} 张图片，${r.fail} 个文件不是支持的图片（PNG/JPG/GIF/WEBP）`
                      : `已挂上 ${r.ok} 张图片`,
                  );
                } else {
                  showDropToast("拖入的文件不是支持的图片（PNG/JPG/GIF/WEBP）");
                }
              } catch (e) {
                showDropToast(`拖入失败：${String(e)}`);
              }
            })();
          } else {
            setDragOver(false);
          }
        });
        if (alive) unlisten = off;
        else off();
      } catch {
        /* 非 Tauri 环境（纯浏览器调试）忽略 */
      }
    })();
    return () => {
      alive = false;
      unlisten?.();
      window.clearTimeout(dropToastTimer.current);
    };
  }, []);
  const [tip, setTip] = useState<{ text: string; rect: DOMRect } | null>(null);
  const hideTip = () => setTip(null);
  const showTip = (text: string) => (e: React.MouseEvent<HTMLElement>) => {
    if (!text) return;
    setTip({ text, rect: e.currentTarget.getBoundingClientRect() });
  };

  // 紧凑模式详情：鼠标在卡片内移动、文本变了（完成/删除/切换画板）都要重算
  const tipText = tip?.text ?? "";
  const tipAnchor = tip?.rect ?? null;
  useEffect(() => {
    if (!tipAnchor) return;
    if (compact && todos.some((t) => t.type !== "image" && t.text === tipText)) return;
    setTip(null);
  }, [compact, tipText, tipAnchor, todos]);

  // 紧凑模式：不按内容调窗口高度，列表在自身高度内横向自动换行并纵向滚动
  const listStyle: React.CSSProperties = { fontSize: `${scale * 13.5}px` };

  // 离开紧凑模式 / 窗口尺寸变化时收起详情
  useEffect(() => {
    if (!compact) setTip(null);
  }, [compact]);
  useEffect(() => {
    window.addEventListener("resize", hideTip);
    window.addEventListener("blur", hideTip);
    return () => {
      window.removeEventListener("resize", hideTip);
      window.removeEventListener("blur", hideTip);
    };
  }, []);

  // 输入框随内容自动增高（上限由 CSS max-height 控制）
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(96, Math.max(32, el.scrollHeight));
    el.style.height = `${next}px`;
  }, [text]);

  // 双击编辑：编辑框高度跟随这条待办的内容（和原来显示的挂条一样高），只剩一行就矮、多行就高
  useEffect(() => {
    if (!editingId) return;
    const el = editRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [editingId, editDraft]);
  // 窗口宽度变化会让换行位置变化，编辑态下重新量一次高度（否则拉宽窗口后编辑框会留白/裁字）
  useEffect(() => {
    if (!editingId) return;
    const onResize = () => {
      const el = editRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [editingId]);

  // 粘贴：一次可带多张图片；无图片时按文本处理
  useEffect(() => {
    const readAsUrl = (file: Blob) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });

    const onPaste = (e: ClipboardEvent) => {
      // 放大查看时，按 Esc 由另一处处理；这里仅在图片层打开时忽略粘贴
      const cd = e.clipboardData;
      if (!cd) return;
      // 收集本次粘贴里的全部图片（可能多张 / 多种 MIME）
      const files: Blob[] = [];
      for (const it of Array.from(cd.items ?? [])) {
        if (it.kind === "file" && it.type.startsWith("image/")) {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length === 0) {
        // 部分环境只填 files 不填 items
        for (const f of Array.from(cd.files ?? [])) {
          if (f.type.startsWith("image/")) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        void Promise.all(files.map(readAsUrl)).then((urls) => addImgs(urls));
        return;
      }
      // 纯文本：若焦点在下方输入框就交给 textarea 原生粘贴；
      // 若焦点在其它输入类控件（画板重命名框、普通模式表单等）也交给它自己处理，别抢焦点；
      // 只有焦点不在任何输入控件上（比如刚点过空白处）才把文字兜底塞进输入区
      const pasted = cd.getData("text/plain");
      const el = document.activeElement as HTMLElement | null;
      const isInputLike = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (pasted && !isInputLike) {
        e.preventDefault();
        setText((t) => t + pasted);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // 输入栏失焦时不要主动抢回焦点：只有用户点击输入栏 / 粘贴按钮才聚焦。
  // （画板重命名等场景下，若下层输入框自动聚焦会吞掉粘贴）

  // 手写板确认：裁掉空白后导出透明 PNG，直接作为图片待办挂上当前画板
  const submitInk = async (strokes: InkStroke[]): Promise<boolean> => {
    const dataUrl = await inkToPng(strokes, 2);
    if (!dataUrl) return false;
    setBusy(true);
    try {
      await onAddImage(current, dataUrl);
      return true;
    } finally {
      setBusy(false);
    }
  };

  // 「粘贴」按钮：尝试读取剪贴板（图片 / 文本）放入输入区，支持一次多张
  const pasteFromClipboard = async () => {
    try {
      const items = await navigator.clipboard.read();
      const urls: string[] = [];
      for (const it of items) {
        for (const type of it.types) {
          if (!type.startsWith("image/")) continue;
          const blob = await it.getType(type);
          urls.push(
            await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(blob);
            }),
          );
        }
      }
      if (urls.length > 0) {
        addImgs(urls);
        return;
      }
    } catch {
      /* 无剪贴板权限，回退到文本读取 */
    }
    try {
      const t = await navigator.clipboard.readText();
      if (t) {
        setText((prev) => (prev ? prev + "\n" + t : t));
        // 文本进输入框后提示聚焦
        textRef.current?.focus();
        setFocusFlash(true);
        window.setTimeout(() => setFocusFlash(false), 900);
        return;
      }
    } catch {
      /* 同时无权限：提示用 Ctrl+V */
    }
    textRef.current?.focus();
    setFocusFlash(true);
    window.setTimeout(() => setFocusFlash(false), 900);
  };

  const submit = async () => {
    const t = text.trim();
    if (!t && imgs.length === 0) return;
    setBusy(true);
    try {
      for (const url of imgs) await onAddImage(current, url);
      setImgs([]);
      if (t) {
        await onAddText(current, t);
        setText("");
      }
    } finally {
      setBusy(false);
    }
  };

  const doCopy = async (it: ViewItem) => {
    try {
      await copyItem(it);
      setCopied(it.id);
      window.setTimeout(() => setCopied((c) => (c === it.id ? null : c)), 1200);
    } catch {
      /* 剪贴板不可用时静默 */
    }
  };

  // 点击提醒条跳转后：把目标卡片滚到可视区并闪一下，然后清掉 focus
  useEffect(() => {
    if (!focusRemind) return;
    const list = listRef.current;
    if (!list) return;
    // 目标卡片按 data 属性找（渲染时给 .memo 加了 data-id）
    const t = window.setTimeout(() => {
      const card = list.querySelector<HTMLElement>(`[data-id="${focusRemind.itemId}"]`);
      if (card) {
        card.scrollIntoView({ block: "center", behavior: "smooth" });
        card.classList.add("focus-flash");
        window.setTimeout(() => card.classList.remove("focus-flash"), 1800);
      }
      onClearFocusRemind?.();
    }, 60);
    return () => window.clearTimeout(t);
  }, [focusRemind]);

  // 后端提醒事件：
  // - remind-active：当前到点未清除的条目集合（告警中，铃铛变红/可点解除）
  // - remind-alarm：开始一轮告警（响铃 10 秒 + 这些卡片循环抖动）
  // - remind-alarm-stop：本轮 10 秒结束，停铃停抖（3 分钟后下一轮）
  useEffect(() => {
    let un1: (() => void) | null = null;
    let un2: (() => void) | null = null;
    let un3: (() => void) | null = null;

    void listen<{ ids: string[] }>("remind-active", (e) => {
      const ids = new Set(e.payload?.ids ?? []);
      setActiveIds(ids);
      // 已清除的条目如果正是顶部提示/铃声来源，及时收掉
      if (ids.size === 0) {
        stopAlarm();
        setAlarmOn(false);
        setDueNote(null);
      }
    }).then((off) => {
      un1 = off;
    });

    void listen<{ ids: string[]; durationMs?: number }>("remind-alarm", (e) => {
      const ids = e.payload?.ids ?? [];
      const dur = e.payload?.durationMs ?? (settings.alarmDurationSec ?? 15) * 1000;
      startAlarm();
      setAlarmOn(true);
      const first = itemsRef.current.find((t) => ids.includes(t.id));
      if (first)
        setDueNote({
          id: first.id,
          boardId: first.boardId,
          text: first.text?.trim() || "有一条待办到时间了",
        });
      window.clearTimeout(alarmStopTimer.current);
      alarmStopTimer.current = window.setTimeout(() => {
        stopAlarm();
        setAlarmOn(false);
      }, dur + 300);
    }).then((off) => {
      un2 = off;
    });

    void listen("remind-alarm-stop", () => {
      stopAlarm();
      setAlarmOn(false);
    }).then((off) => {
      un3 = off;
    });

    return () => {
      un1?.();
      un2?.();
      un3?.();
      window.clearTimeout(alarmStopTimer.current);
      window.clearTimeout(dueTimer.current);
      stopAlarm();
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <>
      <div
        className={`memo-list ${compact ? "compact" : ""}`}
        data-tauri-drag-region="deep"
        ref={listRef}
        style={listStyle}
      >
        {todos.length === 0 ? (
          <div className="empty-hint">
            暂无待办
            <br />
            在下方输入或粘贴（Ctrl+V 可贴图）
          </div>
        ) : (
          todos.map((it, idx) => (
            <div
              className={`memo ${editingId === it.id ? "editing" : ""} ${
                activeIds.has(it.id) ? "armed" : ""
              } ${alarmOn && activeIds.has(it.id) ? "shaking" : ""}`}
              key={it.id}
              data-id={it.id}
              onMouseEnter={compact && it.type !== "image" ? showTip(it.text) : undefined}
              onMouseLeave={compact ? hideTip : undefined}
            >
              {/* 序号：实心圆徽章（按当前画板里的显示顺序 1、2、3…） */}
              <span className="memo-idx" aria-label={`第 ${idx + 1} 条`}>
                {idx + 1}
              </span>
              {/* 左侧：删除（垃圾桶） */}
              <button
                className="memo-del"
                title="删除（不保留，不会进历史）"
                onMouseEnter={compact ? hideTip : undefined}
                onClick={() => onDelete(it.id)}
              >
                <Trash2 size={14} />
              </button>

              {it.type === "image" ? (
                <div className="memo-thumb">
                  {it.imageUrl ? (
                    <img
                      src={it.imageUrl}
                      alt="图片待办"
                      data-tauri-drag-region="false"
                      onClick={() => void api.openImagePreview(it.image)}
                    />
                  ) : (
                    <ImageIcon size={16} />
                  )}
                </div>
              ) : editingId === it.id ? (
                <textarea
                  ref={editRef}
                  className="memo-edit"
                  value={editDraft}
                  onChange={(e) => setEditDraft(e.target.value)}
                  onMouseEnter={compact ? hideTip : undefined}
                  onKeyDown={(e) => {
                    // 中文输入法组字期间的 Enter 不算提交
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      commitEdit();
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      cancelEdit();
                    }
                    e.stopPropagation();
                  }}
                  onBlur={commitEdit}
                />
              ) : (
                <div
                  className="memo-text"
                  title="双击编辑"
                  onDoubleClick={() => startEdit(it)}
                >
                  {it.text}
                </div>
              )}

              <button
                className={`memo-bell ${it.remindAt ? "has" : ""} ${activeIds.has(it.id) ? "firing" : ""}`}
                title={
                  activeIds.has(it.id)
                    ? "提醒时间已到：点击解除提醒"
                    : it.remindAt
                      ? `提醒：${fmtRemind(it.remindAt)}（点击修改）`
                      : "设置提醒时间"
                }
                onMouseEnter={compact ? hideTip : undefined}
                onClick={(e) => {
                  // 已经在告警中的条目：点铃铛直接解除提醒
                  if (activeIds.has(it.id)) {
                    e.preventDefault();
                    onSetRemind(it.id, null);
                    setDueNote(null);
                    stopAlarm();
                    setAlarmOn(false);
                    // 本地先把该 id 从 active 里移除（不等后端事件）
                    setActiveIds((prev) => {
                      const next = new Set(prev);
                      next.delete(it.id);
                      return next;
                    });
                    return;
                  }
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setRemindFor((cur) =>
                    cur && cur.id === it.id ? null : { id: it.id, rect: r },
                  );
                }}
              >
                <Bell size={14} />
                {it.remindAt && <span className="memo-bell-time">{fmtRemindShort(it.remindAt)}</span>}
              </button>
              <button
                className={`memo-copy ${copied === it.id ? "done" : ""}`}
                title={copied === it.id ? "已复制" : "复制内容"}
                onMouseEnter={compact ? hideTip : undefined}
                onClick={() => void doCopy(it)}
              >
                {copied === it.id ? <CheckCheck size={14} /> : <Copy size={14} />}
              </button>
              {/* 右侧：完成（青柠黄强调色圆勾，按下即完成并移入历史） */}
              <button
                className="check"
                title="完成并移入历史记录（会保留数据）"
                onMouseEnter={compact ? hideTip : undefined}
                onClick={() => onComplete(it.id)}
              >
                <Check size={13} strokeWidth={3} />
              </button>
            </div>
          ))
        )}
      </div>

      <div className="composer">
        {imgs.length > 0 && (
          <div className="composer-preview">
            <div className="composer-thumbs">
              {imgs.map((url, i) => (
                <div className="composer-thumb" key={i}>
                  <img src={url} alt={`待挂图片 ${i + 1}`} />
                  <button
                    type="button"
                    className="composer-thumb-x"
                    title="移除这张图片"
                    onClick={() => removeImg(i)}
                  >
                    <X size={11} strokeWidth={3} />
                  </button>
                </div>
              ))}
            </div>
            <span>
              {imgs.length} 张图片已就绪，点下方按钮挂上画板
            </span>
          </div>
        )}
        {(text.trim() || imgs.length > 0) && (
          <div className="composer-actions">
            <button
              className="add-round"
              title="挂上画板（Ctrl+Enter）"
              aria-label="挂上画板"
              disabled={busy}
              onClick={() => void submit()}
            >
              <ArrowUp size={18} strokeWidth={2.5} />
            </button>
          </div>
        )}
        <div className="composer-row">
          <button
            className="icon-btn"
            title="撤销上一次完成"
            onClick={() => void onUndo()}
          >
            <Undo2 size={17} />
          </button>
          <textarea
            ref={textRef}
            className={focusFlash ? "focus-flash" : ""}
            rows={1}
            placeholder={placeholder}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            onFocus={() => setPlaceholder(FOCUS_HINT)}
            onBlur={() => setPlaceholder(EMPTY_HINT)}
          />
          <button
            className="icon-btn"
            title="手写：打开手写板，写完直接挂到画板（图片）"
            onClick={() => setInkOpen(true)}
          >
            <PenLine size={17} />
          </button>
          <button
            className="icon-btn"
            title="粘贴：从剪贴板取文字或图片放入输入区"
            onClick={() => void pasteFromClipboard()}
          >
            <ClipboardPaste size={17} />
          </button>
        </div>
      </div>

      {/* 拖拽图片文件进窗口：整窗高亮提示松手即挂上 */}
      {dragOver && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-inner">
            <ImageIcon size={20} />
            <div>松手即可把图片挂到当前画板</div>
            <div className="drop-overlay-sub">支持 PNG / JPG / GIF / WEBP，可一次拖多张</div>
          </div>
        </div>
      )}
      {dropToast && <div className="drop-toast">{dropToast}</div>}
      {dueNote && (
        <div
          className="due-toast"
          role="alert"
          title="点击跳转到这条待办，再点红色铃铛解除提醒"
          onClick={() => {
            // 方案 2：跳到对应画板并定位到那条卡片（不解除提醒，解除要点卡片上的红铃铛）
            if (onJumpToRemind) {
              onJumpToRemind(dueNote.boardId, dueNote.id);
            }
          }}
        >
          <Bell size={14} />
          <span>
            <b>到点提醒：</b>
            {dueNote.text} · 点我前往
          </span>
        </div>
      )}

      {inkOpen && (
        <InkPad onConfirm={submitInk} onClose={() => setInkOpen(false)} />
      )}

      {compact && tip && <CompactTip text={tip.text} anchor={tip.rect} />}
      {remindFor &&
        (() => {
          const item = todos.find((t) => t.id === remindFor.id);
          if (!item) return null;
          return (
            <RemindPanel
              anchor={remindFor.rect}
              value={item.remindAt ?? null}
              onCancel={() => setRemindFor(null)}
              onSave={(ts) => {
                onSetRemind(item.id, ts);
                setRemindFor(null);
              }}
            />
          );
        })()}
    </>
  );
}
