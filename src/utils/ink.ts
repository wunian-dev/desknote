import { getStroke } from "perfect-freehand";

export type InkTool = "pen" | "highlighter" | "eraser";

export interface InkStroke {
  /** 颜色（CSS 色值） */
  c: string;
  /** 笔画宽度（CSS px） */
  w: number;
  /** 1 = 荧光笔（半透明、正片叠底） */
  h?: 1;
  /** 采样点：扁平 [x0,y0,x1,y1,...]，坐标相对 1000×750 画布 */
  p: number[];
}

/** 画布逻辑坐标系（CSS px） */
export const INK_W = 1000;
export const INK_H = 750;

/** 与画布背景同色，仅用于分板校验/导出 */
export const INK_BG = "#fffdf8";

export const PEN_COLORS = [
  { id: "ink", label: "黑", value: "#1c1f26" },
  { id: "red", label: "红", value: "#e53935" },
  { id: "blue", label: "蓝", value: "#2f6bff" },
  { id: "green", label: "绿", value: "#16a34a" },
];

export const PEN_SIZES = [
  { id: "s", label: "细", value: 2.4 },
  { id: "m", label: "中", value: 4.2 },
  { id: "l", label: "粗", value: 7 },
];

/** 把某条笔画的采样点转成 SVG path d */
export function strokePath(s: InkStroke): string {
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < s.p.length; i += 2) pts.push([s.p[i], s.p[i + 1]]);
  if (pts.length === 0) return "";
  const outline = getStroke(pts, {
    size: s.w,
    thinning: s.h ? 0 : 0.55,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: !s.h,
    start: { cap: true, taper: 0 },
    end: { cap: true, taper: 0 },
  });
  if (outline.length === 0) return "";
  let d = `M${r(outline[0][0])} ${r(outline[0][1])}`;
  for (let i = 1; i < outline.length; i++) d += `L${r(outline[i][0])} ${r(outline[i][1])}`;
  return d + "Z";
}

function r(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

/** 擦除判断：新笔画采样点是否落入目标笔画包围盒放宽范围内（连线采样，覆盖快速拖动） */
export function strokeHit(target: InkStroke, eraserPts: number[], radius: number): boolean {
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < target.p.length; i += 2) pts.push([target.p[i], target.p[i + 1]]);
  if (pts.length === 0) return false;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  const pad = target.w / 2 + radius;
  let ex0 = Infinity, ey0 = Infinity, ex1 = -Infinity, ey1 = -Infinity;
  for (let i = 0; i + 1 < eraserPts.length; i += 2) {
    ex0 = Math.min(ex0, eraserPts[i]); ey0 = Math.min(ey0, eraserPts[i + 1]);
    ex1 = Math.max(ex1, eraserPts[i]); ey1 = Math.max(ey1, eraserPts[i + 1]);
  }
  if (ex1 < minX - pad || ex0 > maxX + pad || ey1 < minY - pad || ey0 > maxY + pad) return false;
  const er: [number, number][] = [];
  for (let i = 0; i + 1 < eraserPts.length; i += 2) er.push([eraserPts[i], eraserPts[i + 1]]);
  const segR = radius;
  for (const [tx, ty] of pts) {
    for (let i = 0; i < er.length; i++) {
      const a = er[i];
      const b = er[Math.min(i + 1, er.length - 1)];
      if (distPointSeg(tx, ty, a[0], a[1], b[0], b[1]) <= segR + target.w / 2) return true;
    }
  }
  return false;
}

function distPointSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/** 墨迹包围盒（含笔宽与留白），裁剪范围 clamp 在画布内 */
function inkBounds(strokes: InkStroke[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) {
    const pad = s.w / 2 + 6;
    for (let i = 0; i + 1 < s.p.length; i += 2) {
      // 荧光笔为半透明，导出时没有背景叠底，边距稍收
      const p = s.h ? 2 : pad;
      x0 = Math.min(x0, s.p[i] - p); x1 = Math.max(x1, s.p[i] + p);
      y0 = Math.min(y0, s.p[i + 1] - p); y1 = Math.max(y1, s.p[i + 1] + p);
    }
  }
  const cw = 2;
  return {
    x0: Math.max(0, Math.floor(x0 - cw)),
    y0: Math.max(0, Math.floor(y0 - cw)),
    x1: Math.min(INK_W, Math.ceil(x1 + cw)),
    y1: Math.min(INK_H, Math.ceil(y1 + cw)),
  };
}

/** 墨迹 → 白底 PNG dataURL（无墨迹返回 null）；scale 为导出倍率，按内容裁剪 */
export async function inkToPng(strokes: InkStroke[], scale = 2): Promise<string | null> {
  if (strokes.length === 0) return null;
  const b = inkBounds(strokes);
  const w = Math.max(1, Math.round((b.x1 - b.x0) * scale));
  const h = Math.max(1, Math.round((b.y1 - b.y0) * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  // 白底：缩略图在深色主题里也清晰，放大预览不透明发灰
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.scale(scale, scale);
  ctx.translate(-b.x0, -b.y0);
  const paths = strokes.map((s) => ({ d: strokePath(s), s })).filter((x) => x.d);
  // 荧光笔先画（半透明叠在白底上），普通笔后画
  const order = [...paths.filter((x) => x.s.h), ...paths.filter((x) => !x.s.h)];
  for (const { d, s } of order) {
    ctx.fillStyle = s.c;
    ctx.globalAlpha = s.h ? 0.42 : 1;
    ctx.fill(new Path2D(d));
  }
  ctx.globalAlpha = 1;
  return canvas.toDataURL("image/png");
}

/** 生成预览图（尺寸与画布等比，供下方预览条显示） */
export async function inkToImage(
  strokes: InkStroke[],
): Promise<{ url: string; w: number; h: number } | null> {
  const url = await inkToPng(strokes);
  if (!url) return null;
  const maxW = 148;
  const k = maxW / INK_W;
  return { url, w: maxW, h: Math.round(INK_H * k) };
}
