# Hermes Desktop：對話捲動條 ＋ 專案對話地圖

**Hermes Agent for Desktop（Hermes Desktop app）用嘅 plug-in。** App 本身將捲動條手指
設計成透明，長對話、長清單睇落好似「捲唔到」。呢個 plug-in 喺兩條 scroller 右邊加返
永遠見到、似 VS Code 嘅捲動條：

- **對話欄（chat rail）** — 對話右邊：真・可拖手指、每一段對話一個刻度（你／Hermes／
  系統／錯誤用唔同）、滑鼠移近預覽最近嗰則訊息、點一下即跳去。
- **中間 Chats 清單欄** — 中間「Chats」面板右邊：每個 **專案** 一個刻度（各自一隻色）、
  每個 **對話** 一個刻度（當前對話用主題色亮起）、懸停預覽、點一下即跳去。
- **專案與對話地圖** — 對話欄頂嘅 ☰ 掣打開，列出所有專案同各自嘅對話，當前對話
  高亮，點一下即切換。

- 類型：只係桌面 plug-in（`desktop/plugin.js`）— 冇 agent 半邊、冇 Python、冇環境變數
- 需要：Hermes Agent `>=1.0.7`

---

## 點解要裝

App 本身嘅捲動條手指，喺滑鼠未移去 scroller 之前係**透明**（懸停都只係 18% 透明度），
所以長對話、或者一長列專案＋對話，睇落好似唔可以捲。App 內置嗰條 timeline 刻度，
只喺你滾動嗰刻才出現，而且只有 1px 闊。

呢個 plug-in 喺兩條 scroller 右邊各加一條長駐 rail：

| | 對話欄 | Chats 清單欄 |
| --- | --- | --- |
| 手指 | 永遠見到、可拖、可點、可用方向鍵 | 一樣 |
| 刻度 | 每段對話：你問（主題色）、Hermes 答（灰）、系統（淡灰）、錯誤（紅） | 每個**專案**一隻色、每個**對話**一個刻度（當前對話亮起） |
| 懸停 | 預覽最接近指標嘅訊息 | 預覽最接近指標嘅專案／對話 |
| 點擊 | 直接跳去該位置 | 直接跳去該位置 |
| **ALL** 掣 | — | 展開所有專案＋載入**全部**頁數嘅對話，唔使再逐次撳「Show more」 |
| **SHRINK** 掣 | — | 將所有專案收返埋，只剩標題（ALL 嘅反操作） |
| **‹ ›** 掣 | — | 喺你行過嘅對話之間返上一個／去下一個（重開 app 都記得） |
| **★** 掣 | — | 收藏（bookmark）而家呢個對話；已收藏嘅對話會列喺 ☰ 地圖最上面 |

尺寸係**自動適應**：rail 闊度、手指、刻度同預覽卡都按 pane 本身大細 ＋ app 根字體比例
（縮放／UI scale）計，所以同一個 build 喺 13 吋 laptop、4K 芒、窄嘅 tiled chat pane、
甚至搬去另一個芒都啱用（pane 改大小、視窗搬去另一個螢幕、或者改縮放，rail 會自動重新量度）。

![三步：刻度列、懸停預覽、專案與對話地圖](docs/how-to-use.gif)

其他語言版本：

| 語言 | 檔案 |
| --- | --- |
| 繁體中文 | [docs/how-to-use.gif](docs/how-to-use.gif) |
| English | [docs/how-to-use.en.gif](docs/how-to-use.en.gif) |
| 簡體中文 | [docs/how-to-use.zh-Hans.gif](docs/how-to-use.zh-Hans.gif) |
| 日本語 | [docs/how-to-use.ja.gif](docs/how-to-use.ja.gif) |
| Español | [docs/how-to-use.es.gif](docs/how-to-use.es.gif) |
| Français | [docs/how-to-use.fr.gif](docs/how-to-use.fr.gif) |
| Deutsch | [docs/how-to-use.de.gif](docs/how-to-use.de.gif) |

## 中間 Chats 清單欄

![中間 Chats 清單：每個專案一隻色嘅刻度、對話灰色刻度、手指、懸停預覽](docs/sidebar-rail.png)

每個專案一隻色（用專案名 hash，所以次次一樣）。專案下面每個對話一個灰色刻度，你而家
讀緊嗰個就用主題色亮起。滑鼠移去 rail 睇最接近嗰行嘅預覽，點一下即跳去。

## 安裝

### 方法一：Hermes Market（正路）

![四步：Hermes Market、+ 掣、貼上 repo、Install](docs/install-4-steps.png)

1. 左邊 sidebar 開 **Hermes Market**。
2. 撳 **+**（Install plugin）。
3. 貼上 repository：`denohk/hermes-desktop-chat-scrollbar`（`owner/repo` 格式）。
4. 撳 **Install**。App 會 clone 落 `<HERMES_HOME>/desktop-plugins/hermes-desktop-chat-scrollbar`
   並即時載入（唔使重開）。兩條 rail 即刻出現。

### 方法二：直接貼資料夾（唔用 Market）

1. 下載或 clone 呢個 repo。
2. 將 `desktop/plugin.js` 改名 `plugin.js`，放去
   `<HERMES_HOME>/desktop-plugins/chat-scrollbar/plugin.js`。
3. 喺 Hermes Desktop 撳 **Ctrl+K** → **Reload desktop plugins**（或者重開 app）。

`<HERMES_HOME>` 係裝住 `desktop-plugins/` 嗰個資料夾；Windows 通常係
`%LOCALAPPDATA%/hermes-usb/hermes`，macOS／Linux 係 `~/.hermes`。

### 點知裝好

開一個長過畫面嘅對話：對話右邊會見到一條幼 rail，有手指同小刻度；中間 Chats 清單
右邊就有彩色刻度（每個專案一隻色、每個對話一個刻度）。

## 開／關

**Ctrl+K** 入面有呢個 plug-in 嘅命令：

- `Chat scrollbar rail: on / off`
- `Chats list scrollbar rail: on / off`
- `Scrollbar markers on / off`
- `Open the Projects & chats map`
- `Show all chats in the Chats list` —— 中間欄 rail 底部嘅 ALL 掣
- `Collapse all chats in the Chats list` —— 隔離嘅 SHRINK 掣
- `Go back to the previous chat` / `Go forward to the next chat` —— 對應 ‹ › 掣
- `Bookmark this chat (favourite)` —— 對應 ★ 掣

整條工具列就係中間欄右下角一行：‹ › ★ ALL SHRINK，平均分佈、尺寸夠大（100% 縮放時約 40px 高，跟 rail 同一個自適應比例）。
收藏對話：撳 ★（會變紫色實心），個對話就會出現喺 ☰ 地圖最上面嘅「★ 已收藏嘅對話」；再撳一次取消。
ALL/SHRINK 見佢顯示 `…` 時再撳一次即可中途停。收藏同瀏覽紀錄存喺本機 storage
（`hermes.plugin.chat-scrollbar.nav.v1`），重開 app 都保留；☰ 地圖面板會將已收藏嘅對話放喺最上面。

對話欄開住嘅時候，app 自己嗰條淡色 timeline 刻度會隱藏（只留一條 rail，唔會兩條
疊住）。開關設定會記住。

## 右邊對話欄嘅刻度

每個已載入嘅對話段都有一條橫線：你問嘅用主題藍色、Hermes 答嘅用灰色、錯誤卡用紅色。
Hermes Desktop 係分頁載入對話，所以刻度覆蓋「而家已載入」嗰啲段——向上捲（或撳
「Show earlier messages」）載入舊對話之後，rail 會自動補返刻度。

## 改動咩

- 一個 `<style>` 載入 plug-in 自己嘅規則（`.hcs-*` class）。
- 對話 overlay slot 同中間清單 scroller 旁邊 plug-in 自己嘅 rail DOM。
- Session row 嘅 `leading` slot：一個 0 大細嘅 `<span data-hcs-row="…">` anchor，用嚟
  為每個對話 row 定位刻度。
- 喺佢驅動嘅 scroller 加兩個通用屬性（`data-hcs-scroller` 隱藏原生手指、
  `data-hcs-rail-active` 喺 chat surface 上隱藏內置 timeline 刻度）。

冇改任何 core 檔案；冇上網、冇 telemetry、冇儲存你嘅對話內容（只係記住兩個開關，
放喺 plug-in 自己嘅 storage）。

## 相容

實測於 Hermes Agent `1.0.7`（Windows）。中間欄 rail 同時支援兩個 sidebar 殼：
舊版 sidebar（專案容器帶 `data-sessions-project`）同新版 portal sidebar（row class
`.portal-project-row`／`.portal-session-item`，以及 session row anchor slot）。

## 測試

```bash
node tests/plugin.test.mjs
```

## 授權

MIT — 見 [LICENSE](LICENSE)。
