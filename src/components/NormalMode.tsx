import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { RotateCcw, Trash2, Pencil, Copy, CheckCheck, ChevronRight } from "lucide-react";
import type { Board, Settings } from "../types";
import { THEMES } from "../types";
import { api } from "../api";
import type { ViewItem } from "../App";
import { copyItem } from "../utils/clipboard";

interface Props {
  settings: Settings;
  boards: Board[];
  items: ViewItem[];
  dataDir: string;
  onDataDirChange: (path: string) => Promise<void>;
  onSettings: (patch: Settings) => void;
  onRestore: (id: string) => void;
  onDeleteItem: (id: string) => void;
  onAddBoard: () => void;
  onRenameBoard: (id: string, name: string) => void;
  onDeleteBoard: (id: string) => void;
}

type Tab = "settings" | "history" | "boards";

function fmtTime(ms: number | null): string {
  if (!ms) return "";
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function NormalMode({
  settings,
  boards,
  items,
  dataDir,
  onDataDirChange,
  onSettings,
  onRestore,
  onDeleteItem,
  onAddBoard,
  onRenameBoard,
  onDeleteBoard,
}: Props) {
  const [tab, setTab] = useState<Tab>("settings");
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  // 历史记录：点击某条可展开就地查看完整内容（含长文本 / 图片大图），无需先恢复回画板
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpand = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [dirInput, setDirInput] = useState(dataDir);
  const [dirMsg, setDirMsg] = useState("");

  const done = items
    .filter((i) => i.status === "done")
    .sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));

  // 按画板分组：组按画板名排序，组内按完成时间倒序
  const doneByBoard = (() => {
    const groups = new Map<string, ViewItem[]>();
    for (const it of done) {
      const list = groups.get(it.boardId) ?? [];
      list.push(it);
      groups.set(it.boardId, list);
    }
    return [...groups.entries()]
      .map(([id, list]) => ({
        id,
        name: boards.find((b) => b.id === id)?.name ?? id,
        list,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  })();

  const doCopy = async (it: ViewItem) => {
    try {
      await copyItem(it);
      setCopied(it.id);
      window.setTimeout(() => setCopied((c) => (c === it.id ? null : c)), 1200);
    } catch {
      /* 剪贴板不可用时静默 */
    }
  };

  return (
    <>
      <div className="nav">
        <button className={`nav-pill ${tab === "settings" ? "active" : ""}`} onClick={() => setTab("settings")}>
          设置
        </button>
        <button className={`nav-pill ${tab === "history" ? "active" : ""}`} onClick={() => setTab("history")}>
          历史记录{done.length > 0 ? ` (${done.length})` : ""}
        </button>
        <button className={`nav-pill ${tab === "boards" ? "active" : ""}`} onClick={() => setTab("boards")}>
          画板
        </button>
      </div>

      <div className="panel">
        {tab === "settings" && (
          <>
            <div className="section">
              <div className="section-title">窗口</div>
              <div className="card">
                <div className="row">
                  <div>
                    <div className="row-label">关闭按钮行为</div>
                    <div className="row-sub">点右上角 × 后做什么</div>
                  </div>
                  <div className="segmented">
                    <button
                      className={settings.closeAction === "tray" ? "active" : ""}
                      onClick={() => onSettings({ ...settings, closeAction: "tray" })}
                    >
                      最小化托盘
                    </button>
                    <button
                      className={settings.closeAction === "exit" ? "active" : ""}
                      onClick={() => onSettings({ ...settings, closeAction: "exit" })}
                    >
                      退出
                    </button>
                  </div>
                </div>
                <div className="row">
                  <div>
                    <div className="row-label">工作模式置顶</div>
                    <div className="row-sub">工作模式悬浮在其他软件之上</div>
                  </div>
                  <div className="segmented">
                    <button
                      className={settings.workAlwaysOnTop ? "active" : ""}
                      onClick={() => onSettings({ ...settings, workAlwaysOnTop: true })}
                    >
                      开
                    </button>
                    <button
                      className={!settings.workAlwaysOnTop ? "active" : ""}
                      onClick={() => onSettings({ ...settings, workAlwaysOnTop: false })}
                    >
                      关
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="section">
              <div className="section-title">工作模式主题</div>
              <div className="card">
                <div className="row">
                  <div>
                    <div className="row-label">主题</div>
                    <div className="row-sub">仅影响工作模式的外观</div>
                  </div>
                </div>
                <div className="segmented" style={{ marginTop: 6 }}>
                  {THEMES.map((t) => (
                    <button
                      key={t.id}
                      className={settings.theme === t.id ? "active" : ""}
                      onClick={() => onSettings({ ...settings, theme: t.id })}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div className="row-sub" style={{ marginTop: 8 }}>
                  数据纯本地保存，不联网、不同步。
                </div>
              </div>
            </div>

            <div className="section">
              <div className="section-title">提醒</div>
              <div className="card">
                <div className="row">
                  <div>
                    <div className="row-label">提醒周期</div>
                    <div className="row-sub">到点后每隔多久再响一轮（抖动 + 铃声）</div>
                  </div>
                  <div className="alarm-stepper">
                    <button
                      type="button"
                      className="small-btn"
                      aria-label="减小提醒周期"
                      disabled={settings.alarmIntervalSec <= 10}
                      onClick={() =>
                        onSettings({
                          ...settings,
                          alarmIntervalSec: Math.max(10, settings.alarmIntervalSec - 10),
                        })
                      }
                    >
                      −
                    </button>
                    <input
                      className="alarm-input"
                      type="number"
                      min={10}
                      max={3600}
                      step={10}
                      value={settings.alarmIntervalSec}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        onSettings({
                          ...settings,
                          alarmIntervalSec: Number.isFinite(v)
                            ? Math.min(3600, Math.max(10, Math.round(v)))
                            : 60,
                        });
                      }}
                    />
                    <span className="alarm-unit">秒</span>
                    <button
                      type="button"
                      className="small-btn"
                      aria-label="增大提醒周期"
                      disabled={settings.alarmIntervalSec >= 3600}
                      onClick={() =>
                        onSettings({
                          ...settings,
                          alarmIntervalSec: Math.min(3600, settings.alarmIntervalSec + 10),
                        })
                      }
                    >
                      +
                    </button>
                  </div>
                </div>
                <div className="row">
                  <div>
                    <div className="row-label">提醒时长</div>
                    <div className="row-sub">每轮抖动 + 响铃持续多久</div>
                  </div>
                  <div className="alarm-stepper">
                    <button
                      type="button"
                      className="small-btn"
                      aria-label="减小提醒时长"
                      disabled={settings.alarmDurationSec <= 3}
                      onClick={() =>
                        onSettings({
                          ...settings,
                          alarmDurationSec: Math.max(3, settings.alarmDurationSec - 1),
                        })
                      }
                    >
                      −
                    </button>
                    <input
                      className="alarm-input"
                      type="number"
                      min={3}
                      max={300}
                      step={1}
                      value={settings.alarmDurationSec}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        onSettings({
                          ...settings,
                          alarmDurationSec: Number.isFinite(v)
                            ? Math.min(300, Math.max(3, Math.round(v)))
                            : 15,
                        });
                      }}
                    />
                    <span className="alarm-unit">秒</span>
                    <button
                      type="button"
                      className="small-btn"
                      aria-label="增大提醒时长"
                      disabled={settings.alarmDurationSec >= 300}
                      onClick={() =>
                        onSettings({
                          ...settings,
                          alarmDurationSec: Math.min(300, settings.alarmDurationSec + 1),
                        })
                      }
                    >
                      +
                    </button>
                  </div>
                </div>
                <div className="row-sub" style={{ marginTop: 2 }}>
                  默认每 1 分钟一轮、每轮 15 秒；到点后一直循环，直到点卡片上的红色铃铛解除或完成/删除该条。
                </div>
              </div>
            </div>

            <div className="section">
              <div className="section-title">缓存地址</div>
              <div className="card">
                <div className="row-label">当前数据目录</div>
                <div className="row-sub" style={{ wordBreak: "break-all", marginBottom: 8 }}>
                  {dataDir}
                </div>
                <button
                  className="small-btn"
                  onClick={async () => {
                    setDirMsg("");
                    const picked = await open({ directory: true, multiple: false, title: "选择数据目录" });
                    if (!picked) return;
                    const path = Array.isArray(picked) ? picked[0] : picked;
                    setDirInput(path);
                    try {
                      await onDataDirChange(path);
                      setDirMsg("已迁移，重启后生效");
                    } catch (e) {
                      setDirMsg(`失败：${String(e)}`);
                    }
                  }}
                >
                  选择目录并迁移
                </button>
                {dirInput && dirInput !== dataDir && (
                  <div className="row-sub" style={{ marginTop: 6, wordBreak: "break-all" }}>
                    已选择：{dirInput}
                  </div>
                )}
                {dirMsg && (
                  <div className="row-sub" style={{ marginTop: 6 }}>{dirMsg}</div>
                )}
                <div className="row-sub" style={{ marginTop: 6 }}>
                  会把 store.json 与图片迁移到新目录；目标已有数据时拒绝。
                </div>
              </div>
            </div>
          </>
        )}

        {tab === "history" && (
          <div className="section">
            <div className="card hist-note">
              <div className="hist-note-title">历史记录只留存「已完成」的记录</div>
              <div className="hist-note-text">
                要保留数据，请在工作模式点左侧的<span className="hist-note-em">完成键 ✓</span>，
                不要点删除键（垃圾桶）。删除是永久移除，完成才会进到这里。
              </div>
            </div>
            <div className="section-title">已完成（{done.length}）</div>
            {done.length === 0 ? (
              <div className="card"><div className="row-sub">还没有完成记录。</div></div>
            ) : (
              doneByBoard.map((g) => (
                <div className="card hist-group" key={g.id}>
                  <div className="hist-group-title">{g.name}（{g.list.length}）</div>
                  {g.list.map((it) => {
                    const open = expanded.has(it.id);
                    const isImg = it.type === "image";
                    return (
                      <div className={`hist-item ${open ? "open" : ""}`} key={it.id}>
                        <div className="hist-item-head">
                          <button
                            type="button"
                            className="hist-toggle"
                            title={open ? "收起" : "展开查看完整内容"}
                            aria-expanded={open}
                            onClick={() => toggleExpand(it.id)}
                          >
                            <ChevronRight size={13} className={open ? "rot" : ""} />
                          </button>
                          <button
                            type="button"
                            className="hist-text"
                            title={isImg ? "图片" : it.text}
                            onClick={() => toggleExpand(it.id)}
                          >
                            {isImg ? "[图片]" : it.text}
                          </button>
                          <div className="hist-time">{fmtTime(it.doneAt)}</div>
                          <button className="small-btn" title="恢复到工作模式" onClick={() => onRestore(it.id)}>
                            <RotateCcw size={12} style={{ verticalAlign: "-2px", marginRight: 3 }} />
                            恢复
                          </button>
                          <button
                            className={`icon-btn ${copied === it.id ? "copied" : ""}`}
                            title={copied === it.id ? "已复制" : "复制内容"}
                            onClick={() => void doCopy(it)}
                          >
                            {copied === it.id ? <CheckCheck size={14} /> : <Copy size={14} />}
                          </button>
                          <button className="icon-btn" title="删除" onClick={() => onDeleteItem(it.id)}>
                            <Trash2 size={14} />
                          </button>
                        </div>
                        {open && (
                          <div className="hist-detail">
                            {isImg ? (
                              it.imageUrl ? (
                                <img
                                  className="hist-detail-img"
                                  src={it.imageUrl}
                                  alt="完成的图片"
                                  onClick={() => it.image && void api.openImagePreview(it.image)}
                                  title="点击放大预览"
                                />
                              ) : (
                                <span className="hist-detail-empty">图片加载中…</span>
                              )
                            ) : (
                              <div className="hist-detail-text">{it.text}</div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
            <div className="row-sub" style={{ marginTop: 8 }}>
              历史按画板分组，组内按完成时间倒序。工作模式里也有撤销键可直接撤销最近一次完成。
            </div>
          </div>
        )}

        {tab === "boards" && (
          <div className="section">
            <div className="section-title">画板（{boards.length}）</div>
            <div className="card">
              {boards.map((b) => (
                <div className="board-row" key={b.id}>
                  {editing === b.id ? (
                    <>
                      <input
                        className="board-name"
                        value={editName}
                        autoFocus
                        onChange={(e) => setEditName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            onRenameBoard(b.id, editName.trim() || b.name);
                            setEditing(null);
                          }
                          if (e.key === "Escape") setEditing(null);
                        }}
                        style={{
                          border: "1px solid var(--line)",
                          borderRadius: 8,
                          padding: "4px 8px",
                          background: "var(--card)",
                        }}
                      />
                      <button
                        className="small-btn"
                        onClick={() => {
                          onRenameBoard(b.id, editName.trim() || b.name);
                          setEditing(null);
                        }}
                      >
                        保存
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="board-name">{b.name}</div>
                      <button
                        className="icon-btn"
                        title="重命名"
                        onClick={() => {
                          setEditing(b.id);
                          setEditName(b.name);
                        }}
                      >
                        <Pencil size={14} />
                      </button>
                      {b.id !== "inbox" && (
                        <button className="icon-btn" title="删除画板" onClick={() => onDeleteBoard(b.id)}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              ))}
              <div style={{ marginTop: 8 }}>
                <button className="small-btn" onClick={onAddBoard}>
                  + 新建画板
                </button>
              </div>
            </div>
            <div className="row-sub" style={{ marginTop: 8 }}>
              画板在 工作模式 顶栏以标签页形式切换；删除画板会一并删除其中条目。
            </div>
          </div>
        )}
      </div>
    </>
  );
}
