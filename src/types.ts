export interface Board {
  id: string;
  name: string;
}

export interface Item {
  id: string;
  type: "text" | "image";
  boardId: string;
  text: string;
  image: string;
  createdAt: number;
  doneAt: number | null;
  status: "todo" | "done";
  /** 提醒时间（毫秒时间戳，本地时间）；null/缺省 = 未设置 */
  remindAt?: number | null;
  remindFired?: boolean;
}

export interface Settings {
  closeAction: "tray" | "exit";
  workAlwaysOnTop: boolean;
  theme: "glass" | "paper" | "solid";
  mode: "normal" | "work";
  currentBoard: string;
  /** 提醒周期（秒）：到点后每隔多久再响一轮，默认 60 */
  alarmIntervalSec: number;
  /** 提醒时长（秒）：每轮抖动+响铃持续多久，默认 15 */
  alarmDurationSec: number;
}

export interface WindowState {
  x: number | null;
  y: number | null;
  w: number | null;
  h: number | null;
  snapped: string | null;
}

export interface Store {
  version: number;
  boards: Board[];
  items: Item[];
  settings: Settings;
  window: WindowState;
  sampleSeeded?: boolean;
}

export const THEMES = [
  { id: "glass", label: "透明玻璃" },
  { id: "paper", label: "纸质暖白" },
  { id: "solid", label: "哑光深蓝" },
] as const;
