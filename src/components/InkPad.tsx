import { useEffect, useRef, useState } from "react";
import { Undo2, Trash2, Check, Pen, Highlighter, Eraser, X } from "lucide-react";
import { INK_H, INK_W, PEN_COLORS, PEN_SIZES, strokeHit, strokePath, type InkStroke, type InkTool } from "../utils/ink";

interface Props {
  /** 外部（父组件防重入）提供提交结果：true 表示父组件已消费（如追加为待办图片） */
  onConfirm: (strokes: InkStroke[]) => Promise<boolean>;
  onClose: () => void;
}

const HIGHLIGHT_COLOR = "#ffe23d";
const ERASER_RADIUS = 9;

/** 手写板：覆盖工作模式输入区，支持笔 / 荧光笔 / 橡皮 / 撤销 / 清空，确认后交给父组件落盘为图片待办 */
export default function InkPad({ onConfirm, onClose }: Props) {
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [tool, setTool] = useState<InkTool>("pen");
  const [color, setColor] = useState(PEN_COLORS[0].value);
  const [size, setSize] = useState(PEN_SIZES[1].value);
  const [busy, setBusy] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const drawing = useRef(false);
  const activeStroke = useRef<InkStroke | null>(null);
  const [, forceTick] = useState(0);

  // 指针按下 → 开始新笔画（或擦除）
  const toCanvas = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * INK_W, (e.clientY - r.top) / r.height * INK_H];
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drawing.current = true;
    const [x, y] = toCanvas(e);
    if (tool === "eraser") {
      activeStroke.current = { c: "#000", w: ERASER_RADIUS * 2, p: [x, y] };
      eraseWith([x, y]);
    } else {
      activeStroke.current = {
        c: tool === "highlighter" ? HIGHLIGHT_COLOR : color,
        w: tool === "highlighter" ? 16 : size,
        ...(tool === "highlighter" ? { h: 1 as const } : {}),
        p: [x, y],
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drawing.current || !activeStroke.current) return;
    const [x, y] = toCanvas(e);
    const p = activeStroke.current.p;
    const lx = p[p.length - 2], ly = p[p.length - 1];
    if (Math.hypot(x - lx, y - ly) < 0.8) return;
    p.push(x, y);
    if (tool === "eraser") eraseWith(p);
    else forceTick((t) => t + 1);
  };

  const eraseWith = (pts: number[]) => {
    setStrokes((prev) => {
      const next = prev.filter((s) => !strokeHit(s, pts, ERASER_RADIUS));
      return next.length === prev.length ? prev : next;
    });
  };

  const onPointerUp = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const s = activeStroke.current;
    activeStroke.current = null;
    if (s && tool !== "eraser" && s.p.length >= 2) {
      setStrokes((prev) => [...prev, { ...s, p: [...s.p] }]);
    }
  };

  // 键盘：Esc 关闭，Ctrl+Z 撤销
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        setStrokes((prev) => prev.slice(0, -1));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const undo = () => setStrokes((prev) => prev.slice(0, -1));
  const clear = () => setStrokes([]);

  const confirm = async () => {
    if (busy || strokes.length === 0) return;
    setBusy(true);
    try {
      const done = await onConfirm(strokes);
      if (done) {
        setStrokes([]);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const live = activeStroke.current;
  const liveList = live && tool !== "eraser" ? [...strokes, live] : strokes;

  return (
    <div className="inkpad" role="dialog" aria-label="手写板">
      <div className="ink-toolbar">
        <div className="ink-tools">
          <button
            type="button"
            className={`ink-tool ${tool === "pen" ? "active" : ""}`}
            title="画笔"
            onClick={() => setTool("pen")}
          >
            <Pen size={14} />
          </button>
          <button
            type="button"
            className={`ink-tool ${tool === "highlighter" ? "active" : ""}`}
            title="荧光笔"
            onClick={() => setTool("highlighter")}
          >
            <Highlighter size={14} />
          </button>
          <button
            type="button"
            className={`ink-tool ${tool === "eraser" ? "active" : ""}`}
            title="橡皮"
            onClick={() => setTool("eraser")}
          >
            <Eraser size={14} />
          </button>
          <span className="ink-sep" />
          {PEN_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`ink-swatch ${color === c.value && tool !== "highlighter" ? "active" : ""}`}
              style={{ background: c.value }}
              title={c.label}
              onClick={() => {
                setColor(c.value);
                setTool("pen");
              }}
            />
          ))}
          <span className="ink-sep" />
          {PEN_SIZES.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`ink-size ${size === s.value ? "active" : ""}`}
              title={`${s.label}号笔`}
              onClick={() => {
                setSize(s.value);
                if (tool === "eraser") setTool("pen");
              }}
            >
              <span style={{ width: s.value, height: s.value }} />
            </button>
          ))}
        </div>
        <div className="ink-tools">
          <button
            type="button"
            className="ink-tool"
            title="撤销（Ctrl+Z）"
            disabled={strokes.length === 0}
            onClick={undo}
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="ink-tool"
            title="清空"
            disabled={strokes.length === 0}
            onClick={clear}
          >
            <Trash2 size={14} />
          </button>
          <button type="button" className="ink-tool" title="取消（Esc）" onClick={onClose}>
            <X size={14} />
          </button>
          <button
            type="button"
            className="ink-ok"
            title="挂到画板（作为图片待办）"
            disabled={strokes.length === 0 || busy}
            onClick={() => void confirm()}
          >
            <Check size={15} strokeWidth={3} />
          </button>
        </div>
      </div>

      <div className="ink-canvas-wrap">
        <svg
          ref={svgRef}
          className={`ink-canvas ${tool === "eraser" ? "erase" : ""}`}
          viewBox={`0 0 ${INK_W} ${INK_H}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <rect width={INK_W} height={INK_H} fill="#fffdf8" rx={10} />
          {liveList.map((s, i) => (
            <path
              key={i}
              d={strokePath(s)}
              fill={s.c}
              opacity={s.h ? 0.42 : 1}
              style={s.h ? { mixBlendMode: "multiply" } : undefined}
            />
          ))}
        </svg>
        {strokes.length === 0 && !live && <div className="ink-hint">用鼠标 / 触控笔在此手写，或点右上 ✓ 挂到画板</div>}
      </div>
    </div>
  );
}
