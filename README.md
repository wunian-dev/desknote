# DeskNote

[![Release](https://img.shields.io/github/v/release/wunian-dev/desknote?style=flat-square&color=7c6bd9)](https://github.com/wunian-dev/desknote/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/wunian-dev/desknote/total?style=flat-square&color=7c6bd9)](https://github.com/wunian-dev/desknote/releases)
[![License](https://img.shields.io/github/license/wunian-dev/desknote?style=flat-square&color=7c6bd9)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-7c6bd9?style=flat-square)](#下载)

<p align="center"><img src=".github/splash.png" alt="DeskNote" /></p>

桌面常驻的悬浮备忘画板 / 待办 / 提醒工具。随时把想到的事「钉」在桌面：打字、粘贴图片、拖入图片、手写都能记，贴边自动缩成小条，可设为窗口置顶。

> 纯本地 Tauri 2 桌面应用（Rust + React + TypeScript），无账号、不联网、不同步。

## 下载

| 版本 | 安装版 | 便携版（免安装） |
|---|---|---|
| 0.3.0 | [DeskNote-0.3.0-Setup.exe](https://github.com/wunian-dev/desknote/releases/latest/download/DeskNote-0.3.0-Setup.exe) | [DeskNote-0.3.0-Portable.exe](https://github.com/wunian-dev/desknote/releases/latest/download/DeskNote-0.3.0-Portable.exe) |

- 安装版：NSIS 安装包（当前用户，无需管理员权限），自动装好快捷方式。
- 便携版：单个 exe，放哪都能跑，数据同样存在本机数据目录。
- 系统要求：Windows 10 / 11；WebView2 运行时会自动安装。

## 功能

- **双模式**：正常模式（设置 / 历史记录 / 画板管理）与工作模式（只显示待办 + 输入栏，可置顶悬浮）。
- **多种记录方式**：打字、Ctrl+V 粘贴文字/图片（可多张）、手写板（笔/荧光笔/橡皮、4 色、3 档粗细、撤销）、拖图片文件进窗口松手即挂。
- **图片待办**：缩略图显示，点击弹出独立置顶预览窗大图查看。
- **画板**：顶栏下拉切换、就地新建（当场命名）、重命名、删除；内附「示例·功能清单」示例画板（可随意删改）。
- **完成与撤销**：卡片右下角青柠黄同心圆一键完成入历史；历史记录按画板分组、按时间倒序，可展开看全文/大图、可恢复、可删除；输入栏左下角一键撤销最近一次完成。
- **双击编辑**：双击任意文字待办原地编辑（Enter 保存 / Esc 取消 / Shift+Enter 换行）。
- **提醒（闹铃）**：每条待办可设年/月/日/时/分提醒；到点循环抖动 + 响铃（周期/时长可在设置里调，默认 1 分钟一次、每次 15 秒），点红色铃铛解除；别的画板有告警时顶栏画板名红标，点顶部提醒条一键跳转定位。
- **贴边吸附**：拖到屏幕边缘松手即吸附（左右竖条 / 上下横条），往内拖 64px 解除；吸上下边变扁时自动变单行紧凑条、按宽度自动换行。
- **三套主题**：透明玻璃 / 纸质暖白 / 哑光深蓝（仅影响工作模式外观）。
- **窗口与托盘**：无边框可拖动缩放；关窗可选最小化托盘或退出；托盘右键菜单；窗口位置与尺寸自动记忆。
- **本地数据**：默认 `%APPDATA%\com.wunian.desknote\store.json` + `images\`（从旧版 `com.wunian.memoboard` 升级会自动沿用旧数据），设置页可切换缓存目录。

## 开发

```bash
npm install
npm run tauri dev      # 开发运行
npm run tauri build    # 打包（NSIS 安装包 + release exe）
```

- 前端：`src/`（React 19 + TypeScript + Vite；`components/{TopBar,WorkMode,NormalMode,BoardSwitcher,InkPad}.tsx`）
- 后端：`src-tauri/src/{lib,data}.rs`（命令、托盘、吸附、置顶、提醒循环、数据持久化）
- 产出：`src-tauri/target/release/bundle/nsis/DeskNote_0.2.0_x64-setup.exe` 与 `src-tauri/target/release/desknote.exe`

## 版本记录

- **0.2.0**：首版发布（安装版 + 便携版）。双模式、多画板、多种记录方式、手写板、贴边吸附、紧凑条、三主题、完成→历史、双击编辑、持续闹铃提醒（可调周期/时长）、跨画板红标与提醒跳转、内置示例画板。


## 常见问题（FAQ）

**Q：数据保存在哪里？**

A：默认存于 %APPDATA%\com.wunian.desknote\store.json 与 images\ 目录；设置页可切换缓存目录，从旧版 com.wunian.memoboard 升级会自动沿用旧数据。

**Q：关闭窗口会直接退出吗？**

A：不会默认退出。可在设置中选择「最小化到托盘」或「退出」，托盘右键菜单可随时恢复或退出。

**Q：贴边吸附后如何解除？**

A：将悬浮条往屏幕内侧拖动约 64px 即可解除吸附；吸上下边变扁时会自动切换为单行紧凑条。

**Q：到点提醒一直响怎么关闭？**

A：点击红色铃铛即可解除当前告警；提醒的循环周期与单次时长可在设置页调整。

**Q：支持多个画板吗？**

A：支持通过顶栏下拉切换、就地新建与命名、重命名及删除画板，历史记录按画板分组展示。

## 路线图

- 更多主题与工作模式外观自定义
- 待办数据导入 / 导出与手动备份
- 多显示器与高分屏适配优化
- 提醒音效自定义

## License

[MIT](LICENSE)。可自由使用、修改、分发；衍生作品无需以相同协议开源，软件按「现状」提供，不附带任何担保。
