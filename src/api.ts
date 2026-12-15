import { invoke } from "@tauri-apps/api/core";
import type { Board, Item, Settings, Store } from "./types";

export const api = {
  getState: () => invoke<Store>("get_state"),
  addText: (boardId: string, text: string) => invoke<Item>("add_text", { boardId, text }),
  updateItemText: (id: string, text: string) => invoke<boolean>("update_item_text", { id, text }),
  setItemRemind: (id: string, remindAt: number | null) =>
    invoke<boolean>("set_item_remind", { id, remindAt }),
  addImage: (boardId: string, dataUrl: string) => invoke<Item>("add_image", { boardId, dataUrl }),
  addImagePath: (boardId: string, path: string) =>
    invoke<{ item: Item; dataUrl: string }>("add_image_path", { boardId, path }),
  completeItem: (id: string) => invoke<boolean>("complete_item", { id }),
  restoreItem: (id: string) => invoke<boolean>("restore_item", { id }),
  deleteItem: (id: string) => invoke<boolean>("delete_item", { id }),
  undoLastCompleted: () => invoke<string | null>("undo_last_completed"),
  addBoard: (name: string) => invoke<Board>("add_board", { name }),
  renameBoard: (id: string, name: string) => invoke<boolean>("rename_board", { id, name }),
  deleteBoard: (id: string) => invoke<boolean>("delete_board", { id }),
  updateSettings: (patch: Settings) => invoke<Settings>("update_settings", { patch }),
  readImage: (name: string) => invoke<string | null>("read_image", { name }),
  openImagePreview: (name: string) => invoke<boolean>("open_image_preview", { name }),
  getPreviewImage: () => invoke<string | null>("get_preview_image"),
  saveWindowMeta: (m: {
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    snapped?: string | null;
  }) => invoke<boolean>("save_window_meta", m as Record<string, unknown>),
  getSnapped: () => invoke<string | null>("get_snapped"),
  getDataDir: () => invoke<string>("get_data_dir"),
  setDataDir: (path: string) => invoke<Store>("set_data_dir", { path }),
  setAlwaysOnTop: (on: boolean) => invoke<boolean>("set_always_on_top", { on }),
  windowAction: (action: string) => invoke<boolean>("window_action", { action }),
  unsnap: () => invoke<boolean>("unsnap"),
};
