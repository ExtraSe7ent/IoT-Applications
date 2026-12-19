# Vấn đề cần kiểm tra và khắc phục

Cập nhật: 2026-12-19. File này để không quên. Chi tiết kỹ thuật nằm ở `p0-hardware-log.md` (nhật ký đo), `PLAN.md` (kế hoạch, câu hỏi mở) và `CONTRACT.md` (hợp đồng giao tiếp).

Ký hiệu: ⬜ chưa làm · 🟡 đang chờ quyết định · ✅ xong · ⚠️ giới hạn đã chấp nhận

---

## 1. Cần nhà kính để kiểm tra (hoàn thành P0)

Trạng thái 2026-12-19: xong 1.1–1.4 và 1.6. Còn 1.5 (ghi 30 phút, tạm hoãn). Log gốc: `research/p0-data/2026-12-19-light-rain-lcd.log`.

| # | Việc | Cách làm | Vì sao cần |
|---|---|---|---|
| 1.1 | ✅ **Đèn trần cắm cổng J13 (GPIO12)** (2026-12-19) | Bật J11 rồi J13, có bíp báo trước; bạn thấy đèn sáng sau 2 bíp (J13), thử lại 8 s vẫn sáng | ESP32 điều khiển được đèn trần |
| 1.2 | ✅ **Uno có gửi số đo mưa** (2026-12-19) | ESP32 đọc 8 byte: Uno gửi 6 byte, byte 5–6 là số ADC của cảm biến mưa. Ướt: 206–208, khô: 1018–1019 | Web đã có ô "Cảm biến mưa" (≥ 50 % là Ướt); firmware P6 đổi ADC ra % ướt |
| 1.3 | ✅ **Không có DHT11 ở jack J1** (2026-12-19) | Bạn xem tận nơi: không có gì cắm vào | Chỉ có một DHT11, ở Uno |
| 1.4 | ✅ **Màn hình LCD (I2C 0x27) hiện chữ đúng** (2026-12-19) | Quét bus I2C thấy đúng 2 thiết bị: Uno 0x08 và LCD 0x27. In 2 dòng thử đủ 16 cột, bạn xác nhận hiện đúng | Firmware chính hiện số đo và trạng thái lên màn hình, tự viết bộ điều khiển ngắn như code thầy (không dùng thư viện vì nó giành chân còi 21) |
| 1.5 | ⬜ **Ghi 30 phút dữ liệu thật** (tạm hoãn 2026-12-19 theo ý bạn; chạy lại bằng `npm run bridge:p0 -- 30`) | Để ESP32 đọc Uno liên tục 30 phút, lưu log | Chỉnh "sàn" phát hiện gai cho nhiệt độ (hiện 3 °C là con số tạm) |
| 1.6 | ⚠️ **Cảm biến DHT11 không rõ hãng** | Module xanh phổ thông, mạch in "DHT11模块" và "V128", không có ASAIR hay AOSONG (2026-12-19). Thầy dùng loại này | Tạm giữ dải −20–60 °C, 5–95 %RH (để số đo ẩm thật trên 90 % không bị coi là lỗi). Báo cáo ghi: độ chính xác chỉ chắc trong 0–50 °C, 20–90 %RH theo datasheet mẫu cũ. Đổi được bất cứ lúc nào |

**Nhớ khi nạp code:** chỉ nạp vào **ESP32**, không bao giờ nạp Uno. Bơm sẽ rú một chút khi ESP32 khởi động lại (xem mục 3).

---

## 2. Các câu bạn đã quyết định (vòng 12)

| # | Câu hỏi | Đã chốt | Ghi chú |
|---|---|---|---|
| 2.1 | ✅ **Dải đo hợp lệ của DHT11** | Dùng −20–60 °C, 5–95 %RH | Module không rõ hãng (mục 1.6), nên đây vẫn là lựa chọn của nhóm chứ không phải theo datasheet của đúng module |
| 2.2 | ✅ **Bơm chạy và nghỉ bao lâu** | Luật và lịch: mặc định bơm 15 giây, nghỉ 5 phút, chỉnh được cho từng luật và lịch. Không làm hạn mức theo giờ | Khi demo, giảm thời gian nghỉ xuống 10 giây |
| 2.3 | ✅ **Phát hiện "luật không có tác dụng"** | 3 đợt bơm mà độ ẩm không tăng 2 %RH thì ngắt luật, hiện popup có nút "Bật lại luật" | Quản trị tắt được, nhớ tắt khi demo luật độ ẩm |

---

## 3. Giới hạn phần cứng đã chấp nhận (ghi vào báo cáo)

| # | Giới hạn | Nguyên nhân | Đã quyết |
|---|---|---|---|
| 3.1 | ⚠️ **Bơm rú lên một chút mỗi khi ESP32 khởi động lại** (nạp code, bấm EN, cắm điện, mở cổng USB) | Chân bơm IN1 là GPIO5, một chân cấu hình khởi động bị chip kéo lên mức cao trước khi code chạy | Bo của ai cũng bị, kể cả của thầy. Không xử lý |
| 3.2 | ⚠️ **Bơm tối thiểu 60 %** | Dưới 60 % bơm chỉ chạy lúc mồi rồi dừng | Thanh trượt bơm chỉ có Tắt hoặc 60–100 % |
| 3.3 | ⚠️ **Bơm không làm độ ẩm không khí tăng** | Bơm chỉ đẩy nước vòng về bình, không có vòi phun sương | Coi bơm là "máy phun sương giả lập" để demo luật độ ẩm |
| 3.4 | ⚠️ **Quạt (motor 2) hỏng** | Phần cứng | Không dùng trong hệ thống |
| 3.5 | ⚠️ **Mọi thứ nối vào Uno chỉ đọc được, không điều khiển được** (dải LED J12/J6, servo, sưởi) | Uno chạy code của người khác và không được sửa | Ngoài phạm vi |
| 3.6 | ⚠️ **Cảm biến mưa chỉ Uno đọc trực tiếp** | Dây nối vào chân A2 của Uno | Uno chuyển số đo sang ESP32 qua I2C (mục 1.2), nên vẫn dùng được |
| 3.7 | ⚠️ **DHT11 kém chính xác** (±2 °C, ±5 %RH), độ ẩm chỉ ra số nguyên | Giới hạn của cảm biến giá rẻ | Lọc nhiễu + hiển thị độ ẩm số nguyên, nhiệt độ 1 chữ số lẻ |
| 3.8 | ⚠️ **Chưa hiệu chỉnh cảm biến** | Chưa có nhiệt ẩm kế chuẩn để so | Hệ số hiệu chỉnh = 0. Tính năng hiệu chỉnh vẫn làm sẵn trên web |

---

## 4. Việc kỹ thuật cần nhớ

| # | Việc | Khi nào |
|---|---|---|
| 4.1 | ⬜ **Tạo lại chứng chỉ TLS mỗi khi đổi mạng** (IP của MacBook đổi): `BE/broker/scripts/make-certs.sh`, rồi khởi động lại broker và server. CA giữ nguyên. Chứng chỉ hiện có IP `192.168.68.101` (cấp lại 2026-12-19). Khi khởi động, server tự báo nếu IP chưa có trong chứng chỉ | Mỗi lần đổi mạng, nhất là khi vào hotspot (P7) |
| 4.2 | ⬜ **Broker có lúc biến mất** (container `gh-new-broker` mất giữa hai lần kiểm tra ngày 2026-12-18, không ai xóa). Nếu test broker báo `ECONNREFUSED 8883`: chạy `npm run broker:up` | Mỗi lần mở máy làm việc |
| 4.3 | ⬜ **Firmware ESP32 cũ của nhóm khác đã bị ghi đè** bởi firmware chẩn đoán, không lấy lại được. ESP32 hiện chạy firmware chẩn đoán (nạp lại 2 lần ngày 2026-12-19) | Báo cho nhóm khác nếu họ cần |
| 4.4 | ⬜ **Không đụng broker TH05 (cổng 1883) và container `greenhouse-mosquitto` của bản cũ** | Luôn luôn |
| 4.5 | ⬜ **Xóa hoặc giữ `firmware/esp32-diag/`** (hiện có thêm lệnh `uno8`, `scan`, `lcd` thêm ngày 2026-12-19) | Sau khi xong mục 1 |
| 4.6 | ✅ **Đọc bài giảng `BaiGiang/`**: đã đọc đủ bài 00–05 và hướng dẫn báo cáo (2026-12-19). Điểm cần nhớ đưa vào 4.12–4.14 | Xong |
| 4.7 | ⬜ **Tài liệu thầy ghi bơm ở GPIO15/17** (`Example/firmware/sodo.md`), nhưng trên bo thật bơm chạy ở **GPIO5/17** (đã thử). Firmware dùng GPIO5 | Khi viết firmware (P6) |
| 4.8 | ⬜ **Thử mở web trên điện thoại thật** (iPhone và Android nếu có): vào được link, đăng nhập, số đo cập nhật trực tiếp, kể cả khi chưa cài `ca.crt`. Mới thử bằng trình duyệt máy tính giả kích thước điện thoại. iPhone có thể chặn kênh cập nhật trực tiếp (WebSocket) dù đã bấm qua cảnh báo; khi đó web tự hỏi server 3 giây một lần, hoặc cài `ca.crt` | Làm được ngay |
| 4.9 | ⬜ **Giữ MacBook không ngủ** khi cần luật và lịch chạy | Khi demo và khi chạy lâu |
| 4.10 | ⬜ **Tạo tài khoản broker cho bộ giả lập** (`node-sim-01`): thêm vào `make-accounts.sh`, ACL và test. Script hiện đổi mật khẩu của mọi tài khoản khi chạy lại, nên làm trước khi nạp firmware chính | Khi làm bộ giả lập (đang tạm hoãn) |
| 4.11 | ⬜ **Kho git chưa có commit nào**: chưa có lịch sử để quay lại; bài 01 nói điểm dự án chấm theo lịch sử commit; phép đo độ phủ của phần code mới cũng cần một mốc | Càng sớm càng tốt |
| 4.12 | ⬜ **Ngày bảo vệ thầy phá hệ tại chỗ 3 phút** (bài 01): rút mạng, tắt broker, đăng nhập tài khoản chỉ xem rồi bấm điều khiển. Phần web và server đã thử: tắt broker thì web báo mất kết nối và từ chối lệnh, bật lại thì tự nối; tài khoản chỉ xem bị chặn và ghi nhật ký. Bơm tự tắt khi mất mạng là việc của firmware | Thử đủ trên nhà kính thật (P7) |
| 4.13 | ⬜ **Khai báo dùng AI** (bài 01, hướng dẫn báo cáo): phải có nhật ký dùng AI và tự giải thích được mọi phần mình nộp | Viết dần từ bây giờ, nộp cùng báo cáo |
| 4.14 | ⏸ **Cập nhật firmware từ xa (OTA): tạm không làm** (bạn chốt 2026-12-19). Lý do: bo dùng chung, nhóm khác nạp đè qua USB, nên buổi nào cũng phải nạp lại firmware của mình qua USB; OTA không giữ được code và không tiết kiệm được gì. Mốc M5 của bài 01 có ghi "cập nhật OTA": **hỏi thầy** xem có bắt buộc với bo dùng chung không. Firmware giữ cách chia bộ nhớ mặc định (đã có 2 ô chương trình), nên nếu thầy bắt buộc thì thêm OTA tải qua HTTPS sau, không phải làm lại | Hỏi thầy trước tuần 12 |
| 4.16 | ✅ **Số đo thật đã vào CSDL** (2026-12-19): cầu nối tạm `npm run bridge:p0` (đọc ESP32 qua USB, gửi lên broker bằng tài khoản node, từ chối mọi lệnh) → server → SQLite. 64 số đo trong ~5 phút, `seq` 1–64 không thiếu không trùng, 23,2 °C / 51 %RH, đều `GOOD`, `is_simulated = 0`. Log: `research/p0-data/2026-12-19-bridge-0850.csv`. Cầu nối chỉ dùng tới khi có firmware P6 | Xong |
| 4.15 | ⬜ **Các phép đo độ bền, tải, độ trễ mới chạy bằng chương trình thử tạm**, chưa thành lệnh `npm run` như `CONSTRAINTS.md` yêu cầu | Làm khi có nhà kính thật hoặc bộ giả lập |

---

## 5. Lỗi đã phát hiện và đã sửa (để biết lịch sử)

| Ngày | Lỗi | Đã sửa |
|---|---|---|
| 2026-12-18 | Kết luận vội "cảm biến mưa chưa lắp" chỉ vì giá trị 1023 | Bôi nước thử → cảm biến có lắp, chạy tốt; 1023 nghĩa là **khô** |
| 2026-12-18 | Kết luận "chip DHT11 đời cũ" vì dữ liệu cũ toàn số nguyên | Bo thật báo 24,2 °C → chip có số lẻ; dữ liệu cũ bị firmware cũ làm tròn |
| 2026-12-18 | Uno trả `32767` khi vừa khởi động lại, suýt bị hiểu là 3276,7 °C | Hợp đồng ghi rõ: `32767` = chưa có số đo → lỗi cảm biến, không phải giá trị |
| 2026-12-18 | Tài liệu lệch nhau (14 chỗ): quyền của Vận hành, "giá trị kẹt", tên file, LCD/OLED… | Rà chéo toàn bộ, sửa hết, chuyển tài liệu vào `Plan/` |
| 2026-12-18 | Lỡ sao lưu firmware ESP32 khi bạn không yêu cầu | Đã xóa; chỉ sao lưu Uno |
| 2026-12-19 | Rà lại `Plan/`: hợp đồng có nhiều chỗ tự mâu thuẫn hoặc bỏ sót, ví dụ luật sẽ tắt ngay khi vào dải trễ, chu kỳ gửi 60 s làm mọi số đo bị coi là cũ, giá trị ngoài dải bị mất bản gốc | Đã sửa trong `CONTRACT.md` và các file liên quan |
| 2026-12-19 | Thời gian bơm còn chạy hoặc còn nghỉ mà server gửi cho web là số lúc nhà kính báo lần cuối, không trừ thời gian đã trôi qua | Server trừ phần đã trôi qua trước khi gửi; có test |
| 2026-12-19 | Trang Tổng quan nhảy bố cục khi số đo về (CLS 0,509) | Chỉ vẽ khi đã có trạng thái; còn 0,000 |
| 2026-12-19 | Nhật ký "Ai đã làm gì" hiện đường dẫn kỹ thuật (`PATCH /api/rules/:id`) | Hiện tiếng Việt ("Sửa luật"); đường dẫn gốc còn trong chú thích khi rê chuột |
| 2026-12-19 | Test broker để lại trên topic thật một trạng thái "OFFLINE" thiếu trường `v`; khi khởi động, server nhận và cách ly nó (bảng `rejected_messages`) | Test dùng bản tin đúng hợp đồng `{"v":1,"state":"OFFLINE"}`; chạy lại 17/17 qua, broker chỉ còn trạng thái hợp lệ |
| 2026-12-19 | Rà lại web (P5): popup lệnh có thể kẹt ở "đang gửi" nếu lỡ mất tin báo kết quả qua kênh trực tiếp | Web tự hỏi lại server kết quả lệnh (mỗi 0,7 s, tối đa 12 lần; khi kênh trực tiếp vẫn chạy thì chờ nó trước); có test |
| 2026-12-19 | Rà lại web (P5): biểu đồ 1 giờ có thể mất hoặc trùng số đo khi số tải về và số trực tiếp đến cùng lúc | Gộp theo thời điểm đo, bỏ trùng, giữ đúng 1 giờ; có test |
| 2026-12-19 | Rà lại web (P5): trang Điều khiển thiếu ô nhập số và nút chọn nhanh công suất mà kế hoạch yêu cầu; nhập bơm dưới 60 % vẫn gửi được | Đã thêm ô số và nút nhanh (bơm 60/80/100, đèn 25/50/75/100); giá trị sai thì không gửi, có popup nói lý do; có test |
| 2026-12-19 | Rà lại web (P5): ô Mưa hiện phần trăm, trong khi hợp đồng chỉ hứa "Khô"/"Ướt" | Chỉ hiện "Khô" hoặc "Ướt"; có test |
| 2026-12-19 | Rà lại web (P5): popup đang chờ bạn quyết định (có nút) có thể bị popup mới đẩy mất | Khi quá 4 popup, bỏ popup cũ không có nút trước; có test |
