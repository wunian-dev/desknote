import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "./api";
import type { Settings, Store } from "./types";
import TopBar from "./components/TopBar";
import WorkMode from "./components/WorkMode";
import NormalMode from "./components/NormalMode";
import BoardSwitcher from "./components/BoardSwitcher";

import type { Item as BaseItem } from "./types";
export interface ViewItem extends BaseItem {
  imageUrl?: string;
}

export default function App() {
  const [store, setStore] = useState<Store | null>(null);
  const [imgUrls, setImgUrls] = useState<Record<string, string>>({});
  const [dataDir, setDataDir] = useState("");
  const storeRef = useRef<Store | null>(null);
  storeRef.current = store;

  const refresh = useCallback(async () => {
    const s = await api.getState();
    setStore(s);
    return s;
  }, []);

  const toggleMode = useCallback(() => {
    const s = storeRef.current;
    if (!s) return;
    const mode = s.settings.mode === "work" ? "normal" : "work";
    setStore((prev) => (prev ? { ...prev, settings: { ...prev.settings, mode } } : prev));
    void api.updateSettings({ ...s.settings, mode });
    void api.setAlwaysOnTop(mode === "work" && s.settings.workAlwaysOnTop);
  }, []);

  useEffect(() => {
    void refresh();
    void api.getDataDir().then(setDataDir);
    const un = listen("after-launch", () => void refresh());
    const un2 = listen("tray-toggle-mode", () => toggleMode());
    return () => {
      void un.then((f) => f());
      void un2.then((f) => f());
    };
  }, [refresh, toggleMode]);

  // 同步置顶
  useEffect(() => {
    if (!store) return;
    const top = store.settings.mode === "work" && store.settings.workAlwaysOnTop;
    void api.setAlwaysOnTop(top);
  }, [store?.settings.mode, store?.settings.workAlwaysOnTop]);

  // 加载图片 data url
  useEffect(() => {
    if (!store) return;
    const missing = store.items.filter(
      (i) => i.type === "image" && i.image && !imgUrls[i.image],
    );
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const it of missing) {
        const url = await api.readImage(it.image);
        if (url) next[it.image] = url;
      }
      if (!cancelled && Object.keys(next).length) {
        setImgUrls((prev) => ({ ...prev, ...next }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [store, imgUrls]);

  const applySettings = useCallback(
    async (patch: Settings) => {
      setStore((prev) => (prev ? { ...prev, settings: patch } : prev));
      await api.updateSettings(patch);
    },
    [],
  );

  // 记忆窗口几何（防抖）：缩放时保存尺寸（不覆盖吸附状态），离开吸附边（>16px）清空吸附
  useEffect(() => {
    let t: number | undefined;
    let alive = true;
    const win = getCurrentWindow();
    const persist = async () => {
      if (!alive) return;
      try {
        const sf = await win.scaleFactor();
        const size = await win.innerSize();
        const pos = await win.outerPosition();
        const lw = size.width / sf;
        const lh = size.height / sf;
        const lx = pos.x / sf;
        const ly = pos.y / sf;
        await api.saveWindowMeta({ x: lx, y: ly, w: lw, h: lh });
      } catch {
        /* 忽略 */
      }
    };
    const onResize = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => void persist(), 400);
    };
    window.addEventListener("resize", onResize);
    return () => {
      alive = false;
      window.removeEventListener("resize", onResize);
      window.clearTimeout(t);
    };
  }, []);

  const togglePin = useCallback(() => {
    const s = storeRef.current;
    if (!s) return;
    void applySettings({ ...s.settings, workAlwaysOnTop: !s.settings.workAlwaysOnTop });
  }, [applySettings]);

  const addBoard = useCallback(async () => {
    await api.addBoard("新画板");
    await refresh();
  }, [refresh]);

  // 工作模式菜单内新建：带名称创建，返回新画板 id，由调用方切到该画板
  const createBoard = useCallback(
    async (name: string): Promise<string | null> => {
      try {
        const b = await api.addBoard(name.trim());
        await refresh();
        return b?.id ?? null;
      } catch {
        return null;
      }
    },
    [refresh],
  );

  const addText = useCallback(
    async (boardId: string, text: string) => {
      await api.addText(boardId, text);
      await refresh();
    },
    [refresh],
  );

  // 双击编辑文字待办：原地改文本
  const updateItemText = useCallback(
    async (id: string, text: string) => {
      const ok = await api.updateItemText(id, text);
      if (ok) await refresh();
    },
    [refresh],
  );

  // 设置/取消一条待办的提醒时间
  const setItemRemind = useCallback(
    async (id: string, remindAt: number | null) => {
      const ok = await api.setItemRemind(id, remindAt);
      if (ok) await refresh();
    },
    [refresh],
  );

  const addImage = useCallback(
    async (boardId: string, dataUrl: string) => {
      const it = await api.addImage(boardId, dataUrl);
      if (it.image) {
        setImgUrls((prev) => ({ ...prev, [it.image]: dataUrl }));
      }
      await refresh();
    },
    [refresh],
  );

  // 拖拽图片文件进窗口：逐个从磁盘导入并直接挂到当前画板（不经过输入区）
  const addImagePath = useCallback(
    async (boardId: string, path: string) => {
      const { item, dataUrl } = await api.addImagePath(boardId, path);
      if (item?.image && dataUrl) {
        setImgUrls((prev) => ({ ...prev, [item.image]: dataUrl }));
      }
      await refresh();
      return item;
    },
    [refresh],
  );

  const complete = useCallback(
    async (id: string) => {
      await api.completeItem(id);
      await refresh();
    },
    [refresh],
  );

  const restore = useCallback(
    async (id: string) => {
      await api.restoreItem(id);
      await refresh();
    },
    [refresh],
  );

  const deleteItem = useCallback(
    async (id: string) => {
      await api.deleteItem(id);
      await refresh();
    },
    [refresh],
  );

  const undo = useCallback(async () => {
    await api.undoLastCompleted();
    await refresh();
  }, [refresh]);

  // 点击顶部提醒条 → 跳到对应画板并滚到那条卡片（方案 2）
  const [focusRemind, setFocusRemind] = useState<{ boardId: string; itemId: string; at: number } | null>(null);
  // 各画板「到点告警中」条数（给 BoardSwitcher 红标）：item 未完成 + 设了提醒 + 已到点
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 15000);
    return () => window.clearInterval(t);
  }, []);
  const alarmBoards = useMemo(() => {
    const m: Record<string, number> = {};
    if (!store) return m;
    for (const it of store.items) {
      if (it.status === "todo" && it.remindAt && it.remindAt <= nowTick) {
        m[it.boardId] = (m[it.boardId] ?? 0) + 1;
      }
    }
    return m;
  }, [store, nowTick]);

  const itemsWithUrls: ViewItem[] = useMemo(() => {
    if (!store) return [];
    return store.items.map((it) => ({
      ...it,
      imageUrl: it.type === "image" ? imgUrls[it.image] : undefined,
    }));
  }, [store, imgUrls]);

  if (!store) {
    return (
      <div className="app-root">
        <div className="empty-hint">加载中…</div>
      </div>
    );
  }

  const isWork = store.settings.mode === "work";

  return (
    <div className={`app-root ${isWork ? `theme-${store.settings.theme}` : "mode-normal"}`}>
      <TopBar
        settings={store.settings}
        tabs={
          <BoardSwitcher
            boards={store.boards}
            currentBoard={store.settings.currentBoard}
            onSelect={(id) => void applySettings({ ...store.settings, currentBoard: id })}
            onCreate={createBoard}
            onRename={(id, name) => {
              void api.renameBoard(id, name).then(refresh);
            }}
            onDelete={(id) => {
              void api.deleteBoard(id).then(refresh);
            }}
            alarmBoards={alarmBoards}
          />
        }
        onToggleMode={toggleMode}
        onTogglePin={togglePin}
        onMinimize={() => void api.windowAction("minimize")}
        onClose={() => void api.windowAction("close")}
        onAddBoard={() => void addBoard()}
      />

      <div className="content">
        {isWork ? (
          <WorkMode
            settings={store.settings}
            items={itemsWithUrls}
            onComplete={(id) => void complete(id)}
            onDelete={(id) => void deleteItem(id)}
            onUndo={undo}
            onAddText={addText}
            onUpdateText={(id, text) => void updateItemText(id, text)}
            onSetRemind={(id, at) => void setItemRemind(id, at)}
            focusRemind={focusRemind}
            onClearFocusRemind={() => setFocusRemind(null)}
            onJumpToRemind={(boardId, itemId) => {
              const st = storeRef.current;
              if (!st) return;
              if (st.settings.currentBoard !== boardId) {
                void applySettings({ ...st.settings, currentBoard: boardId });
              }
              setFocusRemind({ boardId, itemId, at: Date.now() });
            }}
            onAddImage={addImage}
            onDropFiles={async (paths) => {
              // 拖进窗口的图片文件：逐张挂到当前画板
              const boardId = storeRef.current?.settings.currentBoard;
              if (!boardId) return { ok: 0, fail: paths.length };
              let ok = 0;
              let fail = 0;
              for (const p of paths) {
                try {
                  await addImagePath(boardId, p);
                  ok++;
                } catch {
                  fail++;
                }
              }
              return { ok, fail };
            }}
          />
        ) : (
          <NormalMode
            settings={store.settings}
            boards={store.boards}
            items={itemsWithUrls}
            dataDir={dataDir}
            onDataDirChange={async (path) => {
              // 后端返回切换后的完整 store（目标目录已有数据时采用它，兼容旧 store.json）
              const s = await api.setDataDir(path);
              setStore(s);
              setDataDir(await api.getDataDir());
            }}
            onSettings={(patch) => void applySettings(patch)}
            onRestore={(id) => void restore(id)}
            onDeleteItem={(id) => void deleteItem(id)}
            onAddBoard={() => void addBoard()}
            onRenameBoard={(id, name) => void api.renameBoard(id, name).then(refresh)}
            onDeleteBoard={(id) => void api.deleteBoard(id).then(refresh)}
          />
        )}
      </div>
    </div>
  );
}
