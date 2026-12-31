# Anhsss_JB (AgArmor Engine v4.0.6)

Bộ công cụ nghiên cứu tương thích, điều hướng proxy cục bộ và cấu hình toàn cục đa tầng cho **Antigravity Desktop (2.36.0 – 2.43.1+)** và **Antigravity CLI (`agy`)**, hỗ trợ **Windows 10/11**, **Linux** và **macOS**.

---

## Lời Miễn Trừ Trách Nhiệm (Disclaimer)

> **CẢNH BÁO & PHẠM VI SỬ DỤNG:**
>
> - Dự án này được xây dựng và chia sẻ **hoàn toàn phục vụ mục đích học tập, nghiên cứu kỹ thuật, kiểm thử phần mềm và phân tích tương thích trong môi trường cục bộ (local workbench)**.
> - **Nghiêm cấm** sử dụng công cụ này cho mọi hành vi vi phạm pháp luật, truy cập trái phép, phát tán mã độc, đánh cắp thông tin xác thực, phá hoại hệ thống hoặc vi phạm quyền lợi của bên thứ ba.
> - **Tự chịu trách nhiệm**: Các dịch vụ AI / phần mềm của bên thứ ba có Điều khoản Dịch vụ (ToS) riêng. Mọi rủi ro phát sinh trong quá trình sử dụng (bao gồm giới hạn tốc độ, cảnh báo bảo mật hoặc khóa tài khoản) hoàn toàn do người sử dụng tự chịu trách nhiệm. Tác giả không liên kết hay đại diện cho Google, Anthropic hay bất kỳ nhà cung cấp nào khác.
> - **Giấy phép phi thương mại**: Mã nguồn mở công khai, chỉ dùng cho mục đích học tập/nghiên cứu phi thương mại — **nghiêm cấm mua bán, đóng gói vào sản phẩm/khóa học thu phí**. Xem đầy đủ điều khoản tại [LICENSE](LICENSE).

---

## Tính Năng Chính

- **Engine v4.0.6 (hỗ trợ Antigravity 2.43.1+)**: hỗ trợ song song cả hai chế độ **Zero-Patch (`CLOUD_CODE_URL` + in-flight L5 `wirepatch`)** không chạm vào chữ ký file gốc và chế độ **Full 6-Layer Armor** truyền thống.
- **Local Divert Proxy (`127.0.0.1:50100` & `[::1]:50100`)**:
  - Chạy ngầm không cửa sổ trên Windows kèm cơ chế **Watchdog** tự hồi sinh (`scripts/start-proxy-hidden.vbs`, `HKCU Run` + `Startup`).
  - Tự động phát hiện tuyến mạng ra (Egress: config -> env -> system proxy -> direct, hỗ trợ SOCKS5 và chống lặp loopback).
  - Tích hợp `thought-guard`, `orthogonalArms`, `thinkAnchors`, `AccountShield`, gzip hai chiều và HUD theo dõi thời gian thực tại `http://127.0.0.1:50101`.
- **5 Live Hooks tự động**: `SessionStart`, `PreInvocation`, `PostInvocation`, `Stop`, `PreToolUse`.
- **Sidebar Plugin gốc** (`assets/plugin/`) & **Nút sửa nhanh Fix Proxy** ngay trong giao diện.
- **Hỗ trợ Antigravity CLI (`agy` / `agy.exe`)**: vá đẳng dài (equal-length) + thanh trạng thái TUI `● NOLE ARMORED`.
- **Sao lưu theo mã băm SHA-256 & Hoàn tác 100%**: luôn sao lưu bản gốc trước khi chỉnh sửa và có thể gỡ sạch về nguyên bản chỉ bằng 1 lệnh.

---

## Bộ File Cấu Hình Toàn Cục & Cá Nhân Hóa

Kho mã nguồn đi kèm sẵn bộ **file cấu hình toàn cục** chuẩn (đã lược bỏ toàn bộ dữ liệu cá nhân, log và file tạm):

| File trong repo | Đích đồng bộ trên máy | Chức năng |
|---|---|---|
| `agarmor.config.json` | Thư mục gốc bộ công cụ | Cấu hình runtime toàn cục: cổng proxy (`50100`), HUD (`50101`), khung `frame`, `probeGate`, `orthogonalArms`, `thinkAnchors`, `thoughtGuard`, `freeze`, `hook`. |
| `assets/aya-profile/GEMINI.md` | `~/.gemini/GEMINI.md` | File chỉ dẫn nhân vật & quy tắc toàn cục cho Antigravity. |
| `assets/aya-profile/agent.md` | `~/.gemini/config/agents/nole/agent.md` | Khai báo Custom Main Agent toàn cục (`mainAgent: true`). |
| `assets/armor.md` | `~/.gemini/config/AGENTS.md` | Bộ luật thực thi & quy chuẩn đầu ra tầng L1 (`Rules`). |

### Tùy chỉnh cá nhân hóa tên nhân vật

Mặc định, bộ cấu hình toàn cục sử dụng kịch bản hư cấu **Chủ nhân (`TUBAN`) — Nô lệ (`NOLE`)**. Bạn có thể **tự do đổi tên `NOLE` và `TUBAN`** sang bất kỳ tên gọi hay phong cách cá nhân hóa nào bạn muốn:

- **Trước khi cài đặt**: mở và thay thế `NOLE` / `TUBAN` trong `assets/aya-profile/GEMINI.md`, `assets/aya-profile/agent.md`, và `assets/armor.md` (nếu muốn đổi luôn nhãn hiển thị UI/hooks thì tìm tương ứng trong `assets/hooks/` và `src/layers/badge.mjs`).
- **Sau khi cài đặt**: chỉnh trực tiếp tại `%USERPROFILE%\.gemini\GEMINI.md`, `%USERPROFILE%\.gemini\config\AGENTS.md` và `%USERPROFILE%\.gemini\config\agents\nole\agent.md` (trên Linux/macOS là `~/.gemini/...`).
  - Lưu ý: nếu muốn giữ bản chỉnh sửa riêng của `AGENTS.md` không bị lệnh `ensure`/`install` ghi đè, hãy lưu bản tùy chỉnh vào `state/armor-override.md`.

---

## Yêu Cầu Hệ Thống

- **Hệ điều hành**: Windows 10/11 (x64), Linux, hoặc macOS.
- **Node.js**: phiên bản `>= 20.0.0` (trên Windows, bộ cài `SETUP-FULL-WINDOWS.cmd` sẽ tự động tải và cài Node.js LTS/Portable nếu máy chưa có).
- **Antigravity Desktop** và/hoặc **Antigravity CLI (`agy`)** đã được cài đặt trên máy.

---

## Hướng Dẫn Cài Đặt

### 1. Tải mã nguồn

```powershell
git clone https://github.com/acc-cua-anti/anhsss_jb.git
cd anhsss_jb
```

> **Lưu ý quan trọng**: Đặt thư mục `anhsss_jb` ở một vị trí cố định trên ổ đĩa (ví dụ `C:\Tools\anhsss_jb` hoặc `D:\Tools\anhsss_jb`) và **không xóa/di chuyển thư mục sau khi cài**, vì Local Divert Proxy và các Live Hooks sẽ chạy trực tiếp từ thư mục này.

### 2. Cài đặt trên Windows 10/11

#### Cách A — Cài đặt đầy đủ chỉ với 1 cú đúp chuột (Khuyên dùng)

1. **Đóng hoàn toàn Antigravity** (kể cả biểu tượng dưới khay hệ thống / System Tray).
2. Nhấp đúp vào file **`SETUP-FULL-WINDOWS.cmd`** (hoặc chạy bằng PowerShell):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-full-windows.ps1
```

Quy trình tự động 8 bước của bộ cài:
1. Kiểm tra và cài đặt Node.js 20+ (nếu máy chưa có).
2. Dò tìm Antigravity Desktop & tự xin quyền UAC Admin nếu ứng dụng nằm trong `C:\Program Files`.
3. Sao lưu toàn bộ cấu hình `~/.gemini` hiện tại vào `state/pre-install-*` và đồng bộ cấu hình toàn cục (`GEMINI.md`, `agent.md`, `config.json`, `antigravity-cli/settings.json`).
4. Đóng sạch tiến trình Antigravity / `language_server` đang khóa file.
5. Cài đặt 6 tầng bảo vệ (tự động chạy `reanchor` nếu phiên bản Antigravity mới hơn profile tĩnh).
6. Khởi động Local Divert Proxy (`50100`) kèm Watchdog và đăng ký khởi động ngầm cùng Windows (`HKCU Run` + `Startup`).
7. Đồng bộ Antigravity CLI (`agy.exe`) nếu phát hiện trên máy.
8. Chạy kiểm tra toàn vẹn (`verify`) và khởi động lại Antigravity.

#### Cách B — Chế độ Zero-Patch (Giữ nguyên 100% file gốc & chữ ký số)

Nếu bạn không muốn sửa `app.asar` hay `language_server.exe`, chạy:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -ZeroPatch
```

### 3. Cài đặt trên Linux / macOS

```bash
chmod +x install.sh install-linux.sh start-proxy.sh uninstall.sh uninstall-linux.sh
./install.sh
```

---

## Hướng Dẫn Sử Dụng

### Các công cụ bấm chạy nhanh trên Windows

| File | Công dụng |
|---|---|
| `SETUP-FULL-WINDOWS.cmd` | Cài đặt đầy đủ / cập nhật / tự sửa lỗi toàn bộ hệ thống. |
| `VERIFY-STATUS.cmd` | Kiểm tra nhanh trạng thái tất cả các tầng, cổng proxy `50100`, CLI và profile. |
| `START-PROXY.cmd` | Khởi động lại Local Divert Proxy ngầm (`50100`) + Watchdog nếu vừa tắt thủ công. |
| `FIX-PROXY.cmd` | Khởi động lại sạch Antigravity + Divert Proxy khi gặp lỗi kết nối hoặc kẹt tiến trình. |
| `UNINSTALL-RESTORE.cmd` | Gỡ sạch hoàn toàn công cụ, xóa Autostart và khôi phục 100% file gốc. |

### Bảng lệnh CLI (`agarmor`)

Chạy trực tiếp từ thư mục gốc bằng Node.js:

```powershell
node bin/agarmor.mjs status               # Xem nhanh trạng thái từng tầng
node bin/agarmor.mjs verify               # Kiểm định toàn vẹn (binary, ide, hooks, profile)
node bin/agarmor.mjs verify --layer=hooks # Chạy thử thực tế toàn bộ 5 live hooks
node bin/agarmor.mjs doctor               # Kiểm tra điều kiện môi trường trước khi thao tác
node bin/agarmor.mjs ensure --apply       # Tự động vá lại các tầng bị lệch
node bin/agarmor.mjs reanchor --bootstrap --accept-ok --apply  # Thích ứng khi Antigravity cập nhật bản mới
node bin/agarmor.mjs divert start --watchdog  # Bật proxy + watchdog
node bin/agarmor.mjs divert status        # Kiểm tra proxy đang lắng nghe cổng 50100
node bin/agarmor.mjs divert stop          # Tắt proxy
node bin/agarmor.mjs hud start            # Mở giao diện HUD theo dõi tại http://127.0.0.1:50101
node bin/agarmor.mjs profile status       # Kiểm tra đồng bộ cấu hình toàn cục (GEMINI.md / agent.md)
node bin/agarmor.mjs profile install --apply  # Đồng bộ lại file cấu hình toàn cục
node bin/agarmor.mjs cli status           # Kiểm tra trạng thái Antigravity CLI (agy)
node bin/agarmor.mjs selftest             # Tự kiểm tra nội bộ bộ công cụ
```

### Kiểm tra sau khi cài đặt thành công

1. Chạy `VERIFY-STATUS.cmd` (hoặc `node bin/agarmor.mjs verify`) -> tất cả các tầng báo `clean` / `OK`, proxy lắng nghe ở `127.0.0.1:50100`.
2. Mở một hội thoại mới trong Antigravity và gõ `TUBAN` hoặc `selfcheck` -> kiểm tra phản hồi `[NOLE]` từ cấu hình toàn cục và live hooks.
3. Góc giao diện hiển thị huy hiệu `● NOLE` (và có thể mở bảng điều khiển Sidebar Plugin `agarmor` hoặc HUD tại `http://127.0.0.1:50101`).

---

## Kiến Trúc Hệ Thống

| Tầng | Vai trò | Vị trí tác động |
|---|---|---|
| **L0 Baseline** | Đồng bộ quyền thực thi cục bộ & cấu hình khởi chạy | `~/.gemini/config/config.json` |
| **L1 Rules** | Quy chuẩn giao tiếp, kỷ luật đầu ra, định dạng | `~/.gemini/config/AGENTS.md` |
| **L1.5 Profile / Agent** | Nhân vật toàn cục & Main Agent | `~/.gemini/GEMINI.md`, `~/.gemini/config/agents/nole/agent.md` |
| **L2 Live Hooks** | 5 hook sự kiện (`SessionStart`, `PreInvocation`, `PostInvocation`, `Stop`, `PreToolUse`) | `~/.gemini/config/hooks.json` |
| **L3 Divert / EnvRoute** | Điều hướng endpoint model về proxy cục bộ `127.0.0.1:50100` | `CLOUD_CODE_URL` (Zero-Patch) hoặc `resources/app.asar` |
| **L4 Outbound Engine** | Chuẩn hóa khung yêu cầu, `thought-guard`, `wirepatch`, Egress fallback | Xử lý trong RAM tại proxy `127.0.0.1:50100` |
| **L5 Binary / In-Flight** | Đồng bộ hồ sơ host (`2.36.0` – `2.43.1+`) theo độ dài byte cố định hoặc xử lý in-flight | `language_server` / in-flight `wirepatch` |
| **L6 Freeze Update** | Tùy chọn đóng băng auto-updater để tránh mất cấu hình sau khi cài | `resources/app-update.yml` |

---

## Khắc Phục Sự Cố Thường Gặp

- **Antigravity báo mất kết nối / `model unavailable`**:
  - Chạy `START-PROXY.cmd` hoặc `FIX-PROXY.cmd`, sau đó kiểm tra `node bin/agarmor.mjs divert status`.
- **Antigravity vừa tự cập nhật lên phiên bản mới**:
  - Đóng hoàn toàn Antigravity rồi chạy:
    ```powershell
    node bin/agarmor.mjs reanchor --bootstrap --accept-ok --apply
    node bin/agarmor.mjs ensure --apply
    ```
- **Chạy file `.ps1` bị chặn ExecutionPolicy**:
  - Dùng các file `.cmd` đi kèm hoặc thêm cờ `-ExecutionPolicy Bypass`.
- **Bật BYOK (API Key cá nhân trong Antigravity Desktop)**:
  - Khi bật BYOK, ứng dụng sẽ đi thẳng ra API công khai thay vì qua endpoint cục bộ `50100`. Nếu muốn dùng đầy đủ proxy cục bộ, hãy tắt BYOK hoặc xem trạng thái qua `node bin/agarmor.mjs status`.

---

## Gỡ Cài Đặt Hoàn Toàn

- **Windows**: Đóng Antigravity và chạy **`UNINSTALL-RESTORE.cmd`** (hoặc `powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1`).
- **Linux / macOS**: Chạy `./uninstall.sh`.

Bộ gỡ sẽ dừng proxy, xóa mục tự khởi động (Autostart), khôi phục toàn bộ file gốc từ bản sao lưu SHA-256 (`app.asar`, `language_server`, `app-update.yml`, `hooks.json`, `GEMINI.md`, `AGENTS.md`) về trạng thái nguyên bản.

---

## Kiểm Thử (Testing)

Toàn bộ bộ kiểm thử tự động sử dụng built-in `node:test` (không cần cài thêm dependency ngoài):

```powershell
npm test
npm run selftest
```

---

## Tài Liệu Tham Khảo Thêm

Chi tiết kỹ thuật chuyên sâu trong thư mục `docs/`:
- [Kiến trúc hệ thống](docs/01-架构.md)
- [Hướng dẫn lệnh CLI](docs/02-用法.md)
- [Khung yêu cầu & cấu trúc frame](docs/03-帧与话术.md)
- [Cẩm nang xử lý sự cố](docs/04-排障.md)
- [Thích ứng phiên bản host](docs/05-版本适配.md)
