# Kết quả các ca thử trên hệ thật

Mỗi ca ghi theo mẫu của hướng dẫn báo cáo: mục tiêu → cấu hình → bước chạy → kỳ vọng → kết quả → đạt/chưa → minh chứng.

Mọi số liệu lấy từ broker thật (container `GreenHouse`) hoặc từ `DB/data/greenhouse.db`, đọc bằng `sqlite3 -readonly`. Không có số liệu mô phỏng.

Cấu hình chung khi thử ngày 2026-12-21:
- Firmware ESP32 1.0.0, ba lần nạp trong ngày 2026-12-21 (xem mục "Các bản firmware trong ngày" ở cuối).
- Node `farmhouse-01`, IP 172.16.48.100, mạng Wi-Fi của trường.
- Mosquitto chạy trong Docker, cổng 8883, TLS 1.2, `allow_anonymous false`, có ACL.
- Chu kỳ gửi số đo 5 s, `manualLeaseS` 90.

---

## Ca 7. TLS và phân quyền broker (ACL)

**Mục tiêu.** Chỉ kết nối TLS, đúng tài khoản và đúng quyền mới được vào broker.

**Cách chạy.** Ngày 2026-12-21 lúc khoảng 12:40, dùng `mosquitto_sub` và `mosquitto_pub` bên trong container. Dùng tài khoản `monitor`, tài khoản chỉ được đọc. Mật khẩu nạp qua biến môi trường, không in ra.

Quyền theo ACL (`/mosquitto/config/acl`):

| Tài khoản | Ghi | Đọc |
|---|---|---|
| `node-farmhouse-01` | `status`, `telemetry`, `event`, `ack` của chính nó | `cmd` của chính nó |
| `server` | `greenhouse/+/cmd` | `greenhouse/#` |
| `monitor` | không có | `greenhouse/#` |

| # | Phép thử | Kỳ vọng | Kết quả thực tế | Đạt |
|---|---|---|---|---|
| T1 | Nối MQTT thường (không TLS) vào cổng 8883 | Bị từ chối | `Error: Protocol error` | ✅ |
| T2 | Nối TLS bằng một tên không có trong chứng chỉ (IP container 172.22.0.2) | Bị từ chối vì sai tên máy | `Error: Protocol error`. Đối chứng: thêm `--insecure` thì nối được | ✅ |
| T3 | Nối không có tài khoản | Bị từ chối | `Connection Refused: not authorised` | ✅ |
| T4 | Nối với mật khẩu sai | Bị từ chối | `Connection Refused: not authorised` | ✅ |
| T5 | `monitor` gửi lệnh vào `greenhouse/farmhouse-01/cmd` (MQTT v5, QoS 1) | Broker từ chối | `Publish 1 failed: Not authorized` | ✅ |
| T6 | `monitor` giả gói telemetry | Broker từ chối | `Publish 1 failed: Not authorized` | ✅ |
| T7 | Đối chứng: `monitor` đọc telemetry đúng cách | Nhận được gói tin | Nhận gói `bootId 773bd391`, `seq 62` | ✅ |

**Ghi chú.**
- Chứng chỉ máy chủ có CN `greenhouse.local`. Trường SAN gồm `greenhouse.local`, `localhost`, `Quanhs-MacBook-Pro.local`, `127.0.0.1`, `192.168.68.101`. Hạn dùng đến 20/01/2028.
- Vì SAN có `localhost` nên phép thử dùng `localhost` không kiểm được việc từ chối sai tên. Do đó T2 phải dùng một tên nằm ngoài SAN.
- `require_certificate false`: node không cần chứng chỉ riêng mà xác thực bằng tài khoản và mật khẩu qua kênh TLS.

**Chưa kiểm:** tài khoản `node-farmhouse-01` ghi vào topic của node khác. Hiện chỉ có một node nên chưa thử.

---

## Ca 8. Độ trễ lệnh → ack

**Mục tiêu.** Đo thời gian từ lúc máy chủ gửi lệnh tới lúc nhận ack từ nhà kính.

**Nguồn dữ liệu.** Bảng `commands`, cột `acked_at − issued_at`. Gồm mọi lệnh từ 11:39:05 đến 12:14:00 ngày 2026-12-21 (giờ Việt Nam), là các lệnh sinh ra khi thử tay, luật và lịch. Có 85 lệnh nhận được ack.

| Kết quả | Nguồn | Gia hạn | Số lệnh | Nhỏ nhất (ms) | Trung bình (ms) | Lớn nhất (ms) |
|---|---|---|---|---|---|---|
| CONFIRMED | Luật | không | 31 | 183 | 1 240 | 4 871 |
| CONFIRMED | Thủ công | không | 23 | 127 | 1 014 | 2 371 |
| CONFIRMED | Lịch | không | 21 | 325 | 1 515 | 3 266 |
| CONFIRMED | Luật | có | 3 | 1 180 | 1 222 | 1 252 |
| CONFIRMED | Lịch | có | 2 | 1 075 | 1 094 | 1 112 |
| REJECTED | Luật | không | 2 | 229 | 886 | 1 542 |
| REJECTED | Lịch | không | 1 | 464 | 464 | 464 |
| LATE_CONFIRMED | Luật | có | 1 | 8 724 | 8 724 | 8 724 |
| LATE_CONFIRMED | Lịch | không | 1 | 9 834 | 9 834 | 9 834 |

Trên cả 85 lệnh: **trung vị 1 251 ms, p95 3 147 ms**.

**Các lệnh bất thường:**

| Giờ | Nguồn | Thiết bị | Kết quả | Lý do | Độ trễ (ms) |
|---|---|---|---|---|---|
| 11:59:23 | Luật | bơm | REJECTED | `COOLDOWN` (bơm đang trong thời gian nghỉ) | 1 542 |
| 12:03:21 | Lịch | bơm | LATE_CONFIRMED | ack đến muộn | 9 834 |
| 12:03:41 | Lịch | bơm | REJECTED | `SENSOR_INVALID` | 464 |
| 12:09:27 | Luật | bơm | REJECTED | `COOLDOWN` | 229 |
| 12:10:59 | Luật | đèn | LATE_CONFIRMED | ack đến muộn | 8 724 |

**Nhận xét.**
- Lệnh bị từ chối vẫn có ack kèm lý do, nên người dùng luôn biết kết quả.
- Có 2 lệnh ack đến sau khoảng 9 s. Trạng thái LATE_CONFIRMED nghĩa là ack đến sau hạn chờ của máy chủ.
  - Nguyên nhân chưa rõ. Có thể do Wi-Fi trường (RSSI khoảng −64 dBm), hoặc ESP32 đang bận.
  - Chưa kết luận được vì không có log serial của lúc đó.
- Lệnh lịch lúc 12:03:41 bị từ chối vì `SENSOR_INVALID`: lúc đó nhà kính coi số đo cảm biến là không hợp lệ. **Đã xem lại (2026-12-21):** số đo seq 343 lúc 12:03:42 là `MISSING` / `I2C_TIMEOUT` (Uno không trả lời I2C). Node từ chối bật bơm đúng như thiết kế.
- **Đã xem lại (2026-12-22):** lệnh LATE_CONFIRMED lúc 12:03:21 là lệnh **tắt** bơm của lịch (power 0). Nhà kính ghi `ACTUATOR_CHANGED` "pump off" lúc 12:03:31,226, ack tới máy chủ lúc 12:03:31,224, chưa tới 1 s trước `BROKER_LOST` (12:03:31,9; nối lại 12:03:41). Vậy nhiều khả năng lệnh tới nhà kính muộn gần 10 s (sát hạn `expiresAt` 12:03:31,39) vì đường truyền đã chập chờn trước khi nhà kính phát hiện mất kết nối; hạn chờ 5 s của máy chủ (12:03:21–12:03:26) không trùng khoảng 12:03:31–12:03:41. Lệnh lúc 12:10:59 là lệnh gia hạn Lease của đèn sưởi (luật), không trùng sự cố nào đã ghi.

---

## Đợt thu dữ liệu liên tục (boot `df40686f`)

Đọc từ CSDL bằng `sqlite3 -readonly` (`?immutable=1`) ngày 2026-12-21, sau khi kết thúc phiên thử.

| Chỉ tiêu | Kết quả |
|---|---|
| Thời gian | 11:35:06 → 12:29:58, **≈ 55 phút** (không phải 30 phút như ghi trước đây) |
| Số bản | 657, seq 2–658, **không thiếu seq nào**; thiếu seq 1 (clean session phía máy chủ) |
| Nhãn | 654 GOOD; 2 SUSPECT/SPIKE (seq 2 và 4: lỗi bộ lọc nạp lịch sử cũ, đã sửa); 1 MISSING/I2C_TIMEOUT (seq 343, 12:03:42) |
| Nhiệt độ | 26,3–26,4 °C, trung bình 26,35 °C |
| Độ ẩm | 34 %RH suốt đợt |
| Broker rớt | 2 lần: `BROKER_LOST` 12:03:31 → `BROKER_CONNECTED` 12:03:41; 12:25:33 → 12:25:44 (có `WIFI_CONNECTED` 12:25:37) |
| Gửi bù | 4 bản (seq 341–342, 606–607), đều GOOD; **0 bản mất** |

Nhận xét: đợt này không có dao động thật (độ ẩm cố định), nên nó chứng minh luồng số đo, chưa chứng minh bộ lọc trên tín hiệu biến thiên. Hai lần rớt broker ngắn không làm mất bản nào. Nhiều khả năng vì broker đóng TCP nên firmware biết ngay; khác với ca 1, nơi đường truyền bị chặn âm thầm.

## Sự cố ngoài kế hoạch: nhà kính mất kết nối lúc 12:30

- Số đo cuối của lần khởi động `df40686f`: seq 658, lúc 12:29:58. Đoạn này có 657 bản, seq 2–658, chạy từ 11:35:06.
- Mac vẫn có mạng, broker vẫn chạy, tên `.local` vẫn phân giải đúng.
- Khoảng 12:33, Claude mở cổng USB-serial để đọc log. Việc này **làm ESP32 khởi động lại** (DTR/RTS kéo chân reset).
  - Hệ quả: buffer trong RAM bị xóa, và không còn log của lúc mất kết nối.
- Sau khởi động lại (boot `773bd391`), nhà kính nối Wi-Fi và broker ngay.
- **Nguyên nhân mất kết nối chưa xác định.** Không dùng đoạn này làm ca "gửi bù".

---

## Ca 1 + ca 5. Nhà kính mất đường tới broker → buffer → gửi bù; gửi lệnh khi nhà kính ngoại tuyến

**Mục tiêu.**
- Khi mất kết nối, nhà kính phải giữ số đo trong buffer RAM (120 bản) và gửi bù khi nối lại.
- Máy chủ không nhận bản trùng.
- Web từ chối lệnh trong lúc nhà kính ngoại tuyến.

**Cách giả lập.** Wi-Fi của trường không tắt được, nên chặn bằng tường lửa `pf` trên Mac: `block drop quick proto tcp from 172.16.48.100 to any port 8883`.
- Nhà kính vẫn bắt Wi-Fi nhưng không tới được broker. Với firmware, tình huống này giống hệt mất mạng.
- Máy chủ và broker vẫn chạy bình thường.
- Người dùng tự gõ lệnh vì cần `sudo`.

**Diễn biến** (ngày 2026-12-21, boot `773bd391`):

| Giờ | Sự kiện | Nguồn |
|---|---|---|
| 12:42:52 | Bản cuối tới máy chủ trước khi chặn (seq 111) | CSDL `readings` |
| khoảng 12:42:55 | Người dùng bật luật chặn | Terminal |
| 12:43:15 | Broker: `Client farmhouse-01 has exceeded timeout` → phát Last Will `OFFLINE` | `docker logs GreenHouse` |
| giữa chừng | Người dùng bấm "Bật" bơm trên web → popup "Nhà kính chưa kết nối nên không gửi lệnh được." | ảnh chụp màn hình |
| khoảng 12:45:50 | Người dùng bỏ chặn | Terminal |
| 12:45:55 | Broker: `New client connected … as farmhouse-01` | `docker logs` |
| 12:45:56–12:45:57 | Máy chủ nhận 34 bản gửi bù | CSDL |

**Kết quả:**

| Chỉ tiêu | Kỳ vọng | Thực tế | Đạt |
|---|---|---|---|
| Phát hiện mất kết nối | ≤ 1,5 × keepalive (22,5 s) | khoảng 23 s, tính từ bản cuối đến khi broker ngắt | ✅ |
| Popup từ chối lệnh khi nhà kính ngoại tuyến | Có | Có, ghi đúng lý do | ✅ |
| Gửi bù sau khi nối lại | Toàn bộ số đo trong lúc bị chặn | 34 bản (seq 114–147, đo từ 12:43:07 đến 12:45:53), gửi xong trong 2 s sau khi nối lại | ✅ |
| Độ trễ trung bình của bản gửi bù | (không đặt kỳ vọng) | 86,4 s (đo → máy chủ nhận) | n/a |
| Bản trùng | 0 | 0. Ràng buộc `UNIQUE(node_id, boot_id, seq)`, không có bản nào bị loại | ✅ |
| Chất lượng số đo từ seq 110 trở đi | GOOD | 0 bản SUSPECT hoặc MISSING | ✅ |
| **Mất bản** | 0 | **2 bản mất: seq 112 và 113** | ❌ |

**Phát hiện: có 2 bản bị mất trong "khoảng mù".**
- seq 112 và 113 được đo ngay sau khi chặn, khoảng 12:42:57–12:43:02.
- Lúc đó firmware chưa biết mình đã mất kết nối.
  - `net::publish` chỉ kiểm cờ `connected`, rồi đưa gói vào hàng đợi gửi (outbox) của esp-mqtt với QoS 1 (`firmware/esp32/src/net.cpp:149`).
  - Gói vào hàng đợi thành công, nên `main.cpp:180` coi như đã gửi và **không cất bản đó vào buffer gửi bù**.
  - Khi esp-mqtt phát hiện mất kết nối và nối lại, các gói còn trong hàng đợi không được gửi lại (máy chủ dùng clean session), nên 2 bản đó mất hẳn.
- Bắt đầu từ seq 114 (12:43:07), firmware đã biết mất kết nối nên cất vào buffer bình thường.
- **Đã sửa và nạp lên board (2026-12-21 13:12, boot `ed56d93c`):** giữ mỗi bản đo cho đến khi broker trả PUBACK; mất kết nối thì đưa lại vào đầu buffer gửi bù (CONTRACT §2.2). Sau khi nạp cần thử lại ca này.
- Đây cũng là một hạn chế nên viết vào báo cáo, mục 4.6.

**Chưa kiểm:**
- Mất kết nối lâu hơn 10 phút: buffer bị ghi đè, có thể đếm qua `dropped` trong telemetry.
- Mất Wi-Fi thật, khi nhà kính phải dò và nối lại sóng.

---

## Ca 2 + ca 4. Máy chủ chết đột ngột → lease tắt thiết bị; khởi động lại → dữ liệu còn nguyên

**Mục tiêu.**
- Khi máy chủ chết mà broker vẫn sống, nhà kính phải tự tắt mọi thiết bị đang bật thủ công khi hết lease, trong vòng tối đa `manualLeaseS + 15` = 105 s kể từ lần gia hạn cuối.
- Khi máy chủ chạy lại: dữ liệu cũ còn nguyên, thiết bị không tự bật lại.

**Cấu hình.** Bơm bật thủ công 70 %, đèn sưởi bật thủ công 100 % (người dùng bật trên web). Boot `773bd391`, `manualLeaseS` 90.

**Cách chạy.**
- Dừng máy chủ bằng `kill -9` cho cả `npm start` (PID 28716) và `node src/main.ts` (PID 28757).
  - Dùng `kill -9` để giả lập máy chủ chết đột ngột. Tắt êm có thể tự gửi lệnh tắt thiết bị, làm sai ca thử.
- Theo dõi telemetry và event bằng tài khoản `monitor` trong 150 s.
- Sau đó chạy lại `npm start` (log ở scratchpad `real-server-2.log`).

**Diễn biến** (ngày 2026-12-21):

| Giờ | Sự kiện | Lease còn lại (bơm / đèn) |
|---|---|---|
| 12:50:20 | Cả hai đang bật; máy chủ vẫn gia hạn | 61,3 s / 70,3 s |
| 12:50:35 | `kill -9` máy chủ; cổng 8443 đóng | n/a |
| 12:50:37 | seq 204, cả hai vẫn bật | 36,1 s / 45,1 s |
| 12:51:12 | seq 211, cả hai vẫn bật | 1,1 s / 10,1 s |
| **12:51:13** | event `LEASE_EXPIRED`: **bơm tắt** | n/a / 9,0 s |
| **12:51:22** | event `LEASE_EXPIRED`: **đèn tắt** | n/a |
| 12:51:27 → 12:53:03 | 20 gói telemetry liên tiếp, cả hai vẫn tắt | n/a |
| 12:53:22 | `npm start` | n/a |
| 12:53:24 | Máy chủ nghe lại cổng 8443; `GET /api/state` khi chưa đăng nhập trả 401, đúng như mong đợi | n/a |

**Kết quả:**

| Chỉ tiêu | Kỳ vọng | Thực tế | Đạt |
|---|---|---|---|
| Bơm tự tắt khi máy chủ chết | ≤ 105 s từ lần gia hạn cuối | Tắt sau 38 s kể từ lúc kill (lúc kill, lease còn khoảng 37 s) | ✅ |
| Đèn tự tắt khi máy chủ chết | ≤ 105 s | Tắt sau 47 s kể từ lúc kill (lease còn khoảng 46 s) | ✅ |
| Nhà kính báo lý do tắt | Có event | `LEASE_EXPIRED` cho từng thiết bị | ✅ |
| Thiết bị không tự bật lại sau khi máy chủ chạy lại | Vẫn tắt | seq 244 (khoảng 12:54): bơm và đèn đều tắt | ✅ |
| Dữ liệu cũ còn sau khi khởi động lại | Còn nguyên | 1 182 bản từ 2026-12-19 17:56; boot `df40686f` đủ 657 bản | ✅ |
| Chất lượng số đo sau khởi động lại | GOOD | seq 238–244 đều GOOD (lần này bộ lọc không bị số cũ làm nhiễu) | ✅ |
| **Số đo trong lúc máy chủ chết** | Được lưu | **Mất 34 bản (seq 204–237, 12:50:37–12:53:20)** | ❌ |

**Phát hiện: số đo trong lúc máy chủ chết bị mất.**
- Broker vẫn sống nên vẫn trả PUBACK cho nhà kính. Nhà kính coi các bản đó là đã gửi, nên không cất vào buffer.
- Nhưng máy chủ nối bằng **clean session**: khi máy chủ chết, broker không giữ tin cho nó. Các bản đo trong khoảng đó không còn ở đâu cả.
- Đây là lỗi (2) đã ghi từ trước (mất seq 1 khi khởi động).
- **Quyết định (2026-12-21):** chấp nhận mất số đo trong lúc máy chủ chết; không sửa. Nếu sau này muốn sửa: máy chủ dùng persistent session (`clientId` cố định, `cleanSession: false`, subscribe QoS 1). Broker đã bật `persistence true` và `max_queued_messages 200`, nên sẽ giữ được khoảng 16 phút telemetry cho máy chủ. Chỉ phải sửa máy chủ, không phải nạp firmware.

**Ghi chú phụ.** Trong lúc máy chủ chết, tài khoản `monitor` nhận một số gói telemetry 2–3 lần (seq 207, 210, 217). Đây là gói gửi lại của QoS 1. Trong CSDL, ràng buộc `UNIQUE(node_id, boot_id, seq)` chặn được bản trùng.

---

## Ca 7b. Bảo mật phía web và cổng công khai

Chạy ngày 2026-12-21 khoảng 13:05, dùng `curl` và `nc` gọi vào máy chủ thật (`https://localhost:8443`) và Funnel.

| # | Phép thử | Kỳ vọng | Kết quả thực tế | Đạt |
|---|---|---|---|---|
| W1 | Gọi web bằng `http://` (không TLS) | Không phục vụ | Không trả lời (mã 000) | ✅ |
| W2 | Header bảo mật trên trang chủ | CSP, nosniff, chặn nhúng khung, no-referrer | `Content-Security-Policy: default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors …`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy` và `Cross-Origin-Resource-Policy: same-origin` | ✅ |
| W3 | `POST /api/sessions` không có header `Origin` | Bị chặn (chống CSRF) | 403 | ✅ |
| W4 | Đăng nhập sai 12 lần liên tiếp | Bị khóa tạm | 5 lần đầu trả 401, từ lần thứ 6 trả 429 `TOO_MANY_ATTEMPTS`, `retryAfterS` 60 | ✅ |
| W5 | Đọc `/api/state` qua Funnel khi chưa đăng nhập | 401 | 401 | ✅ |
| W6 | Cổng 443 trên IP công khai của Funnel (đã che) | Mở | Mở | ✅ |
| W7 | **Cổng broker 8883 trên IP công khai của Funnel** | **Đóng** | **Đóng** | ✅ |

**Ghi chú:**
- Gọi `greenhouse.fish-alnitak.ts.net:8883` từ chính Mac này thì nối được. Đó là vì trong tailnet, tên này trỏ về IP riêng của Mac (đã che), và Docker mở cổng 8883 trên mọi giao diện mạng. Từ internet công khai, cổng này đóng (W7).
- Broker phải mở trong mạng LAN vì nhà kính cần tới nó. Broker vẫn được bảo vệ bằng TLS, tài khoản và ACL (ca 7).
- **Chưa có HSTS** (`Strict-Transport-Security`). Chưa phải lỗi, vì không có bản HTTP nào để trình duyệt bị hạ cấp xuống (W1), nhưng nên ghi vào phần hạn chế.
- Firmware chỉ tin CA của dự án và kiểm tên chứng chỉ `greenhouse.local` (`firmware/esp32/src/net.cpp:80–81`). Điều này đọc từ code, chưa thử trên bo bằng một chứng chỉ giả.

## Ca 2 (lần 2): máy chủ chết, với firmware mới (2026-12-21 13:14)

Firmware giữ số đo đến khi có PUBACK, nạp lúc 13:12, boot `ed56d93c`. Cáp USB đã rút; board chạy bằng nguồn 24 V. Bơm 100 % và đèn sưởi 100 % bật thủ công trên web.

| Bước | Giờ | Ghi chú |
|---|---|---|
| Lease còn lại ngay trước khi kill (telemetry) | 13:14:04 | bơm 82 838 ms, đèn 83 753 ms |
| `kill -9` máy chủ | 13:14:09 | broker vẫn chạy |
| Bơm tắt (`LEASE_EXPIRED`) | 13:15:31 | **82 s** sau khi kill, khớp lease còn lại |
| Đèn tắt (`LEASE_EXPIRED`) | 13:15:32 | **83 s** sau khi kill |
| Khởi động lại máy chủ | 13:16:11 | thiết bị vẫn tắt, không tự bật lại ✅ |

- Số đo: boot `ed56d93c` có seq 1–48, thiếu đúng **seq 20–41** (22 bản trong lúc máy chủ chết, khoảng 13:14:08–13:16:00). Anh đã chấp nhận mất đoạn này (clean session). Mọi bản còn lại đều GOOD.
- Kết luận: khi máy chủ chết, mọi thiết bị tắt trong vòng lease (≤ 105 s).

## Ca 3. Broker chết → failsafe của nhà kính (2026-12-21 13:19)

Firmware mới (boot `ed56d93c`), cáp USB đã rút. Đèn sưởi bật 100 % theo **lịch** (`source: SCHEDULE`); bơm tắt.

Cách làm: `docker stop GreenHouse` lúc 13:19:23, chờ 60 s, rồi `docker start GreenHouse` lúc 13:20:31. Lúc broker chết không ai nghe được nhà kính, nên giờ của từng sự kiện tính bằng giờ nhận trừ `ageMs`, do nhà kính gửi bù sau khi có kết nối lại.

| Sự kiện (nhà kính) | Giờ nhận | `ageMs` | Giờ xảy ra | So với lúc dừng broker |
|---|---|---|---|---|
| `BROKER_LOST` | 13:20:37 | 73 132 | ≈ 13:19:24 | **≈ 0,5–1 s** (broker đóng TCP nên biết ngay) |
| `FAILSAFE_ENTERED` "no broker for 30 s: automatic outputs off" | 13:20:37 | 43 132 | ≈ 13:19:54 | **≈ 31 s** (đúng 30 s sau `BROKER_LOST`) |
| `BROKER_CONNECTED`, `FAILSAFE_CLEARED` | 13:20:37 | 796 | ≈ 13:20:36 | 5 s sau khi broker chạy lại |
| `REPLAY_STARTED` "14 readings kept while offline" | 13:20:37 | 796 | ≈ 13:20:36 | |
| `ACTUATOR_CHANGED` đèn bật 100 % (SCHEDULE) | 13:20:37 | 310 | ≈ 13:20:37 | máy chủ gửi lại lệnh lịch, vì lịch vẫn trong giờ |
| `REPLAY_DONE` | 13:20:37 | 31 | ≈ 13:20:37 | gửi bù xong trong < 1 s |

- **Failsafe:** đèn đang chạy theo lịch tắt sau ≈ 31 s khi không có broker ✅. Sau đó nó không tự bật lại. Đèn chỉ bật lại khi máy chủ, lúc đã thấy nhà kính ONLINE, gửi lệnh mới vì lịch vẫn đang trong giờ.
- **Số đo:** boot `ed56d93c` từ seq 42 đến 106 có đủ 65/65 bản, **không thiếu seq nào** ✅.
  - 14 bản gửi bù (`is_replay`) là seq 83–96, đo từ 13:19:27 đến 13:20:33. Đều GOOD.
  - Đây là lần đầu bản sửa "giữ số đo đến khi có PUBACK" chạy trên board. Không mất bản nào ở khoảng chuyển tiếp (seq 82 → 83).
- Trạng thái `OFFLINE` lúc 13:20:34 là tin giữ lại (retained) cũ của broker. Lúc 13:20:36 nhà kính gửi `ONLINE` đè lên.
- Chưa đo trường hợp lệnh **thủ công** khi broker chết (lần này bơm tắt). Theo code, lệnh thủ công tắt khi hết lease, chậm nhất ≈ 105 s.

## Ca 6. Rút nguồn nhà kính (2026-12-21 13:23)

Chuẩn bị: cáp USB đã rút. Lịch "sưởi" đã tắt (bấm "Dừng tất cả" lúc 13:22:37). Sau đó bật tay bơm 70 % và đèn sưởi 25 % (MANUAL, 13:22:56–58). Giờ rút và cắm do người thử ghi lại; các giờ còn lại lấy từ broker và CSDL.

| Mốc | Giờ | Ghi chú |
|---|---|---|
| Số đo cuối trước khi rút | 13:23:34 | boot `6e51ab10`, seq 10; bơm và đèn đang bật (MANUAL) |
| **Rút nguồn 24 V** | 13:23:35 | người thử ghi |
| Broker phát `OFFLINE` (LWT) | 13:23:56 | **≈ 21 s** sau khi rút (keepalive 15 s × 1,5) ✅ |
| **Cắm lại nguồn** | ≈ 13:25:00 | người thử ghi |
| `BOOT` (giờ nhận 13:25:06 trừ `ageMs` 3 201) | ≈ 13:25:03 | boot mới `dfcba984` ✅ |
| `WIFI_CONNECTED`, `BROKER_CONNECTED`, `ONLINE` | 13:25:06 | ≈ 6 s sau khi cắm |
| Số đo đầu tiên | 13:25:08 | seq 1; **bơm và đèn đều tắt** ✅ |

- Lệnh thủ công từ trước khi mất điện **không tự chạy lại** ✅. Lúc khởi động mọi đầu ra tắt (CONTRACT §2.6), và lease cũ không còn hiệu lực.
- Bộ đệm gửi bù nằm trong RAM, nên mất điện là mất cả bộ đệm. Đây là thiết kế, không phải lỗi: số đo seq 11 của boot `6e51ab10` (nếu có) không bao giờ đến.
- Sau khi cắm lại, 11/11 số đo đầu đều GOOD.
- Ca này không thử việc lịch chạy lại sau khi cắm, vì lịch đã bị tắt bằng "Dừng tất cả". Ở ca 3 đã thấy máy chủ gửi lại lệnh lịch khi nhà kính ONLINE trở lại.

**Lần khởi động lại lúc ≈ 13:22:35 (boot `ed56d93c` → `6e51ab10`):** người thử rút nguồn lúc đó (xác nhận 2026-12-21), không phải lỗi. Lần đó cũng cho kết quả giống ca 6: OFFLINE sau ≈ 10 s tính từ số đo cuối (13:22:28 → 13:22:38), ONLINE lại lúc 13:22:47.

## Đo cảm biến mưa qua serial của Uno (2026-12-21 13:32)

- **Cách đo:** mở cổng serial của Uno (`/dev/cu.usbmodem143401`, 9600 baud) trong 15 s và chỉ đọc. Không nạp gì, code Uno giữ nguyên. Khi mở cổng, Uno tự khởi động lại một lần (DTR).
- **Dòng in ra:** `T:26.7,H:35,RAIN_ADC:1022–1023,WET:0%` (7 dòng, mỗi ≈ 2 s).
- **Điện áp ra của cảm biến:** ≈ ADC × 5 V / 1023 ≈ **5,0 V khi khô**. Giả định tham chiếu ADC của Uno là đúng 5 V; chưa đo bằng đồng hồ.
- **So với lúc ướt** (nhật ký P0 18–19/12): ADC 153–208 ≈ 0,75–1,0 V, WET 81–85 %. Ngưỡng "Mưa" của web là ≥ 50 % ≈ ADC 511 ≈ 2,5 V.
- **Không đo được bằng Uno:** điện áp, dòng, công suất của bơm và đèn. Mạch A4950 và MOSFET nằm phía ESP32, không nối sang chân analog nào của Uno, và code Uno không được sửa.
  - Con số **60 % của bơm** là mức PWM (20 kHz) thấp nhất mà bơm còn chạy, người thử nhìn bằng mắt (50 % và 55 % thì dừng). Đó không phải số đo điện.
- **Cần đồng hồ vạn năng:**
  - áp hai cực J9 khi bơm chạy 60 % và 100 %;
  - áp trên R63 (0,2 Ω), dòng I = V / 0,2;
  - áp hai cực J13 cho đèn;
  - áp chân A2 để kiểm tra con số 5,0 V.

## Thời gian đến khi mọi thiết bị tắt (tổng hợp từ code và số đo)

| Sự cố | Bật tay | Luật / lịch | Đã đo |
|---|---|---|---|
| Máy chủ chết, broker sống | tắt khi hết lease: 15–105 s (lease 105 s, gia hạn mỗi 90 s) | cũng tắt khi hết lease | 38/47 s (lần 1), 82/83 s (lần 2) ✅ |
| Broker chết | tắt khi hết lease, ≤ 105 s | failsafe: lúc phát hiện + 30 s | phát hiện ≈ 1 s, failsafe ≈ 31 s ✅; bật tay chưa đo |
| Nhà kính mất mạng (im lặng) | tắt khi hết lease, ≤ 105 s | phát hiện 10–23 s + 30 s | phát hiện ≈ 10 s (ca 1); failsafe chưa đo riêng |
| Mất điện nhà kính | tắt ngay | tắt ngay | khởi động lại: mọi đầu ra tắt ✅ (ca 6) |

- Bơm chạy theo luật hoặc lịch còn bị giới hạn mỗi lần chạy (run limit 15 s).
- Có mạng lại thì thiết bị không tự bật lại. Nếu lịch còn trong giờ, máy chủ sẽ gửi lệnh mới (đã thấy ở ca 3).

## Các bản firmware trong ngày 2026-12-21

| Giờ nạp | Boot đầu tiên | Thay đổi | Ca thử dùng bản này |
|---|---|---|---|
| sáng (trước 11:35) | `df40686f`, `773bd391` | lease cho mọi lệnh "bật", gia hạn `renew` | thu 30 phút, ca 7, 8, 1+5, 2+4 |
| 13:12 | `ed56d93c` | giữ số đo đến khi có PUBACK (`lib/core/inflight.h`) | ca 2 lần 2, ca 3, ca 6 (`6e51ab10`, `dfcba984` là các lần rút nguồn) |
| 13:35 | `763df9ca` | màn hình chỉ hiện nhiệt độ, độ ẩm | xem bằng mắt |

Kiểm tra trước mỗi lần nạp: test native pass (80, rồi 76 sau khi bỏ test màn hình cũ), build không cảnh báo, cppcheck pass.

## Sửa phía máy chủ trong ngày
- **Bộ lọc sau khởi động lại:** lịch sử chỉ được nạp lại khi số đo cuối không cũ hơn `staleS`. Trước đây số đo cũ 2 ngày (49 %) làm số mới (34 %) bị gắn SUSPECT sai.
  - Có test BE (158 pass). Sau khi khởi động lại, mọi số đo đều GOOD.
- **Quyết định:** chấp nhận mất số đo trong lúc máy chủ chết (clean session), không sửa.

## Kết thúc phiên thử (2026-12-21 ≈ 13:40)
- Tắt link công khai (`public:off`, status "No serve config"). Dừng máy chủ bằng SIGTERM, nên WAL được gộp vào file chính. Dừng broker bằng `docker stop GreenHouse` (không `down`).
- Sau đó không còn cổng 8443 hay 8883 nào mở.
- CSDL: **1 653 số đo**, 138 lệnh, 164 sự kiện, `integrity_check` = ok.
- Sao lưu: `DB/data/backups/greenhouse-2026-12-21-after-tests.db`.
- Nhà kính vẫn có điện thì giữ tối đa 120 số đo trong RAM; rút nguồn là mất (đã biết, xem ca 6).

## Tổng hợp các ca đã thử trên hệ thật (2026-12-21)

| Ca | Nội dung | Kết quả | Số liệu chính |
|---|---|---|---|
| Thu dữ liệu liên tục (≈ 55 phút) | Nhiệt độ và độ ẩm vào CSDL | ✅ | boot `df40686f`, seq 2–658, 657/657 bản, 11:35–12:29; 2 lần rớt broker, 4 bản gửi bù, 0 mất |
| 7 | TLS và ACL broker (T1–T7) | ✅ 7/7 | không TLS, sai CA, sai tên, sai hoặc thiếu mật khẩu, `monitor` ghi giả đều bị chặn |
| 7b | Bảo mật web và cổng công khai (W1–W7) | ✅ | 403 không Origin, 429 sau 5 lần sai, chỉ cổng 443 mở; thiếu HSTS |
| 8 | Độ trễ lệnh → ack | ✅ | 85 lệnh, trung vị 1 251 ms, p95 3 147 ms |
| 1 + 5 | Mất mạng (pf), firmware cũ | ⚠️ | phát hiện ≈ 10 s, OFFLINE sau ≈ 23 s, 34 bản gửi bù, **mất seq 112–113**; lệnh khi ngoại tuyến bị từ chối kèm popup |
| 2 + 4 | Máy chủ chết, firmware cũ | ✅ (mất dữ liệu được chấp nhận) | bơm tắt sau 38 s, đèn sau 47 s; dữ liệu cũ còn nguyên; mất seq 204–237 |
| 2 (lần 2) | Máy chủ chết, firmware mới | ✅ | bơm tắt sau 82 s, đèn sau 83 s (khớp lease còn lại); mất seq 20–41 (được chấp nhận) |
| 3 | Broker chết, failsafe | ✅ | biết mất broker ≈ 1 s, failsafe tắt đèn lịch sau ≈ 31 s, 14 bản gửi bù, **0 bản mất** |
| Luật, lịch, bảo trì, thủ công | Người dùng tự thử trên web | ✅ | (anh thử, không có số liệu đo) |
| Cảm biến mưa | Đọc qua broker và serial Uno | ✅ | khô: ADC 1022–1023 (≈ 5,0 V), wetPercent 0; ướt (18–19/12): ADC 153–208 (≈ 0,75–1,0 V) |
| Hiệu chuẩn DHT11 | So với nhiệt ẩm kế của người thử | ✅ | web 26,3 °C / 34 % so với đồng hồ 25,8 °C / 20 %: lệch +0,5 °C, +14 %RH; bù −0,5 °C, −14 %RH |
| Bộ lọc sau khởi động lại | Sửa lỗi SUSPECT sai | ✅ | test BE; sau khi khởi động lại số đo đều GOOD |
| 6 | Rút nguồn 24 V | ✅ | OFFLINE sau ≈ 21 s; cắm lại → boot mới, ONLINE sau ≈ 6 s, mọi thiết bị tắt |
| Màn hình nhà kính | Chỉ hiện nhiệt độ, độ ẩm | ✅ nạp | boot `763df9ca`; người thử nhìn bằng mắt |

**Còn lại:** thử lại ca 1 bằng pf với firmware mới (tùy chọn, ca 3 đã cho thấy 0 bản mất); đo điện bằng đồng hồ vạn năng; firmware gặp chứng chỉ giả (mới chỉ đọc code); lệnh thủ công khi broker chết; gửi telemetry sai định dạng trên hệ thật (mới có test tự động); header HSTS (chưa có).
