# Kế hoạch xây lại hệ nhà kính (bản 2026-12-18, cập nhật 2026-12-19)

Phạm vi hiện tại: chỉ hệ nhà kính (firmware, broker, backend, web). README, báo cáo, slide, đóng gói bài TH01–TH10 để sau.
Mọi thứ mới nằm trong `Greenhouse/Project/New/`. `Example/` và `Project/Old/` chỉ để đọc tham khảo.

## Những gì đã chốt

| Chủ đề | Quyết định |
|---|---|
| Nơi chạy | MacBook làm server; ai cùng mạng hotspot điện thoại mở link là dùng được (LAN, không deploy public) |
| Mạng | Điện thoại phát hotspot; MacBook và ESP32 cùng vào mạng đó |
| Firmware | PlatformIO (Arduino framework) cho ESP32. **Uno giữ nguyên, không bao giờ sửa code** (đã sao lưu trong `firmware/uno/backup/` để đọc khi viết firmware ESP32) |
| Backend | Node.js + TypeScript |
| CSDL | SQLite (một file, chế độ WAL, không cần Docker) |
| Broker | Mosquitto trong Docker, TLS cổng 8883, ACL theo topic, không cho vô danh |
| Web | React + Vite + TypeScript, giao diện tiếng Việt, đẹp và dùng tốt trên điện thoại |
| Bảo mật | Đầy đủ: CA riêng, TLS có kiểm chứng chỉ, ACL, 3 vai (xem / vận hành / quản trị), mật khẩu băm, nhật ký kiểm toán |
| Vai | Người xem: chỉ xem. Vận hành: bật/tắt, chỉnh công suất, đổi tự động/thủ công, bật/tắt âm báo, **tạo và sửa luật ngưỡng, lịch hẹn giờ**. Quản trị: thêm giới hạn an toàn (thời gian chạy, nghỉ, công suất tối thiểu bơm), hiệu chỉnh cảm biến, tài khoản, nhật ký kiểm toán. Tài khoản đầu tiên tạo bằng lệnh (bảng chi tiết: CONTRACT §7) |
| Thiết bị dùng | LED đỏ, LED xanh, còi báo (loa), màn hình LCD (I2C 0x27), đèn trần, **máy bơm = motor 1** (đã thử trên bo, tối thiểu 60 %). Quạt (motor 2) hỏng: không dùng. Không có sưởi |
| Cảm biến | **Nhiệt độ + độ ẩm: một DHT11 nối vào Uno**, ESP32 đọc qua I2C từ Uno (đã đo). **Mưa: nối vào Uno, chạy tốt**; Uno chuyển số đo sang ESP32 qua I2C, byte 5–6 (đã đo 2026-12-19) |
| Luật tự động | Chạy trên server, người dùng tự đặt được; an toàn cuối cùng nằm ở ESP32 (đúng đề TH07) |
| Dữ liệu | Không sửa/xóa số đo gốc; gắn nhãn chất lượng; đồ thị và luật dùng giá trị đã lọc; số đo lỗi không được kích hoạt luật |
| Mở rộng | App điện thoại Android (`FE_android/`), dùng chung API với web. **Chỉ bắt đầu khi bạn yêu cầu**, sau khi web chạy tốt trên máy tính và điện thoại |

## Câu hỏi còn mở

1. ~~Uno: giữ hay nạp lại?~~ Đã chốt: giữ nguyên, không sửa. Nếu đèn trần cắm phía Uno (J12/J6) thì không điều khiển được.
2. ~~Đèn trần cắm vào cổng nào?~~ J13 (GPIO12) của ESP32 (đã thử 2026-12-19).
3. ~~Motor nào là máy bơm?~~ Motor 1 (đã thử 2026-12-18).
4. ~~Quản trị đổi Wi-Fi của ESP32 từ web~~: tạm dừng (ý tưởng để sau). Wi-Fi vẫn khai trong file bí mật của firmware.
5. ~~Uno có gửi số đo mưa qua I2C không?~~ Có, byte 5–6 (đã thử 2026-12-19).
6. ~~Có DHT11 thứ hai ở jack J1 của ESP32 không?~~ Không (bạn xem tận nơi 2026-12-19).
7. ~~Màn hình LCD hiện đúng chữ không?~~ Có, LCD 0x27 hiện đúng 2 dòng 16 cột (đã thử 2026-12-19).
8. ~~Luật độ ẩm → bơm có tác dụng không?~~ Đã chốt (vòng 11): **coi máy bơm là máy phun sương giả lập** để demo luật theo độ ẩm. Bơm thật chỉ đẩy nước vòng về bình nên không làm độ ẩm tăng; hai chốt chặn ở câu 9 và 10.
9. ~~Giới hạn tổng thời gian bơm~~ Đã chốt (vòng 12): không làm hạn mức theo giờ. Luật và lịch bơm theo đợt, mặc định **bơm 15 giây, nghỉ 5 phút**, người dùng chỉnh được cho từng luật và từng lịch. Bấm tay chỉ theo giới hạn của ESP32 (chạy tối đa 15 giây, nghỉ 10 giây, như code thầy), Quản trị chỉnh được.
10. ~~Luật không có tác dụng~~ Đã chốt (vòng 12): bơm 3 đợt mà độ ẩm không tăng 2 %RH thì ngắt luật, hiện popup có nút "Bật lại luật". Quản trị tắt được tính năng này, ví dụ khi demo.
11. ~~Dải đo DHT11~~ Dùng −20–60 °C, 5–95 %RH (vòng 12). Module là loại phổ thông không rõ hãng (chỉ in "V128", 2026-12-19), giống loại thầy dùng, nên không xác nhận được bằng datasheet; vẫn giữ dải này.

Đã chốt thêm ở vòng 11: bơm rú khi ESP32 khởi động lại là chuyện chung của bo, **chấp nhận, không xử lý**; hệ số hiệu chỉnh cảm biến để 0 vì chưa có nhiệt ẩm kế chuẩn (tính sau); cảm biến mưa chỉ hiển thị Khô / Ướt, không dùng trong luật.

Đã chốt ở vòng 12: MacBook là server, tắt hoặc ngủ thì luật và lịch không chạy, lịch đã lỡ **không chạy bù** mà chỉ ghi nhật ký; web phải mở được trên cả máy tính và điện thoại, giữ HTTPS; giữ **toàn bộ** số đo, không tự xóa. Nếu đèn trần nối vào Uno: đề xuất hiện đèn nhưng khóa nút, chốt sau khi kiểm tra.

Bộ giả lập dùng mã riêng `sim-01` và tài khoản broker riêng, nên dữ liệu của nó không lẫn với nhà kính thật `farmhouse-01`.

Danh sách việc cần kiểm tra và khắc phục (tiếng Việt, để không quên): [`van-de-can-kiem-tra-va-khac-phuc.md`](van-de-can-kiem-tra-va-khac-phuc.md).

## Các giai đoạn

Thứ tự được chọn để **không phải chờ bo**: P1 → P2 → P3/P4 → P5 → P6 → P7. P0 làm ngay khi bo được cắm vào máy, xen vào bất cứ lúc nào.

### P0. Kiểm tra phần cứng (cần bo, chỉ đọc trước)
- Uno: mở Serial 9600, sao lưu flash bằng avrdude, so với bản biên dịch `Example/firmware/uno_dht`.
- ESP32: mở Serial 115200 xem đang chạy firmware gì. **Không sao lưu ESP32** (bạn không muốn giữ firmware cũ của ESP32 trên máy).
- **Hỏi trước khi nạp**: firmware chẩn đoán bật lần lượt từng đầu ra (LED, cổng đèn J11/J13, còi, motor ở công suất thấp vài giây) để xác định máy bơm và cổng đèn trần; đọc DHT11 qua Uno.
- Skill: `source-driven-development` (đối chiếu datasheet DHT11, A4950, ESP32), `diagnosing-bugs` nếu có gì không chạy.
- Xong khi: có bản sao lưu Uno và một bảng "chân → thiết bị → đã thấy chạy" có log (bảng tổng kết trong `p0-hardware-log.md`).
- 🟡 Trạng thái 2026-12-19: gần xong. Đã xác định: Uno (sao lưu, gửi 6 byte qua I2C: nhiệt, ẩm, mưa), ESP32, máy bơm (motor 1, tối thiểu 60 %), đèn trần (J13, GPIO12), một DHT11 duy nhất ở Uno (module không rõ hãng), cảm biến mưa, còi, LCD 0x27. Còn: ghi 30 phút dữ liệu (mục 1.5 của `van-de-can-kiem-tra-va-khac-phuc.md`, tạm hoãn). Số đo thật đã đi hết đường broker → server → CSDL qua cầu nối tạm `npm run bridge:p0` (mục 4.16).

### P1. Mô hình miền, hợp đồng, tiêu chuẩn chất lượng (không cần bo)
- `domain-modeling`: bảng thuật ngữ (GLOSSARY) và các quyết định kiến trúc (ADR): luật ở server / an toàn ở node; chính sách chất lượng dữ liệu; Uno.
- `api-and-interface-design`: hợp đồng duy nhất cho topic MQTT, payload, mã lỗi, REST API, WebSocket.
- `constraint-driven-development`: viết "hợp đồng chất lượng" có số cụ thể (độ phủ test, độ trễ lệnh–ack, WCAG AA, các ca bảo mật bắt buộc) để không ai lặng lẽ hạ chuẩn.
- `codebase-design`: chia module và chỗ nối (seam) sao cho phần logic test được mà không cần bo.
- Xong khi: có `CONTRACT.md`, `GLOSSARY.md`, `adr/*`, `ARCHITECTURE.md`, `CONSTRAINTS.md` (tất cả trong `Plan/`) và bạn đã duyệt. ✅ xong 2026-12-18 (rà lại cho khớp kết quả P0 cùng ngày).

### P2. Hạ tầng và bảo mật (không cần bo)  ✅ xong 2026-12-18
- Script tạo CA riêng và chứng chỉ (tên máy `greenhouse.local` + IP hiện tại), tạo lại bằng một lệnh khi IP hotspot đổi.
- Mosquitto Docker: 8883 TLS, file mật khẩu, ACL (node chỉ ghi topic của mình, chỉ backend được gửi lệnh).
- Skill: `security-and-hardening`.
- Xong khi: script thử tự động chứng minh được các ca sai CA, sai tên máy, sai mật khẩu, sai quyền topic đều **bị chặn**, có log.

### Cách làm P3–P5: theo từng lát cắt
**Cập nhật 2026-12-19:** bạn chọn làm FE, BE, DB cho web trước và **tạm bỏ qua bộ giả lập (P4)**, vì nhà kính sẽ có sớm. Test tự động dùng bản tin mẫu trong `contract/fixtures` thay cho nó. Bốn lát đầu vì vậy làm liền một mạch.

**Trạng thái 2026-12-19:** cả 5 lát đã có code và qua mọi kiểm tra chạy được khi chưa có nhà kính (`npm run check:full`). Còn lại: thử với nhà kính thật và điện thoại thật.

Mỗi lát có đủ giả lập + server + CSDL + web, chạy thử được ngay, thay vì viết xong toàn bộ backend rồi mới làm web:
1. Số đo: server nhận, lọc và lưu → trang Tổng quan (làm cùng lúc gói `contract/`).
2. Lệnh bật/tắt, công suất và thông báo popup.
3. Đăng nhập, phân vai, nhật ký kiểm toán. Trước lát này, server chỉ nghe trên `localhost`.
4. Luật ngưỡng, lịch hẹn giờ, nhật ký luật.
5. Mô hình 3D, âm báo, hoàn thiện giao diện, rà WCAG.

### P3. Backend Node.js + TypeScript (không cần bo)  ✅ code xong 2026-12-19
- `contract/`: schema zod và file mẫu cho mọi bản tin trong CONTRACT; server, web và bộ giả lập dùng chung.
- Thu nhận MQTT → kiểm cấu trúc → loại trùng theo `(bootId, seq)` → gắn nhãn chất lượng → SQLite. Bản tin hỏng vào bảng cách ly kèm lý do.
- Lọc nhiễu đúng CONTRACT §6 và `research/loc-nhieu.md`: kiểm dải đo, phát hiện gai (Hampel + sàn + xác nhận 2 mẫu), trung bình trượt 5 mẫu; **không** coi giá trị đứng yên lâu là lỗi; lưu giá trị đã lọc cạnh bản gốc.
- Lệnh: `cmdId`, các trạng thái chờ / đã xác nhận / quá hạn / bị từ chối / trùng / xác nhận muộn.
- Bộ luật tự động: người dùng đặt điều kiện, ngưỡng, dải trễ, đợt bơm (chạy/nghỉ), khung giờ theo thứ; ngắt luật không có tác dụng; lịch lỡ không chạy bù; ghi nhật ký mỗi khi quyết định thay đổi.
- Đăng nhập, phân vai, nhật ký kiểm toán, WebSocket đẩy dữ liệu trực tiếp, sao lưu / khôi phục.
- Skill: `tdd` (viết test trước cho từng phần), `security-and-hardening`, `performance-optimization` (thí nghiệm đọc nặng song song với ghi).
- Xong khi: toàn bộ test qua; chứng minh được dữ liệu còn nguyên sau khi khởi động lại (lỗi của code Old). ✅ Đã thử tắt ngang server: 183 số đo trước và sau, không mất, không trùng (số đo do chương trình thử gửi, không phải nhà kính). ✅ 2026-12-19: lưu được số đo thật của nhà kính (64 số đo, không thiếu, không trùng) qua cầu nối tạm.

### P4. Node giả lập (không cần bo) ⏸ tạm hoãn 2026-12-19
- Chương trình đóng vai ESP32, có đủ trạng thái và ca lỗi như bo thật (cảm biến lỗi, mất mạng, gửi bù, từ chối lệnh), đúng yêu cầu TH06.
- Dữ liệu của nó luôn được gắn nhãn "mô phỏng", không bao giờ lẫn với số đo thật.
- Xong khi: cả hệ chạy được với node giả lập, và các phép đo lưu bền, tải, độ trễ trong CONSTRAINTS đạt.

### P5. Giao diện web tiếng Việt (không cần bo)  🟡 code xong 2026-12-19, đã rà lại và sửa 5 lỗi (xem mục 5 file vấn đề), chưa thử trên điện thoại thật
- `impeccable`: định hướng thiết kế, dựng, rà soát, hoàn thiện. `dataviz`: biểu đồ nhiệt độ/độ ẩm, đánh dấu điểm lỗi.
- Các trang dự kiến: Tổng quan · Điều khiển · Luật tự động · Lịch hẹn giờ · Lịch sử · Nhật ký · Quản trị. Đồng hồ hiện thứ, ngày tháng năm, giờ Việt Nam.
- Mô hình nhà kính 3D tự dựng (không dùng file `nhakinh.glb` của thầy): xoay, phóng to/thu nhỏ; đèn trần sáng theo công suất, bơm có nước chảy, nhiệt độ/độ ẩm, đèn báo; chỉ đổi theo trạng thái đã được ESP32 xác nhận; mờ đi khi dữ liệu cũ.
- Form luật ngưỡng: **một luật có hai ngưỡng, "Ngưỡng dưới" và "Ngưỡng trên"**, kèm lựa chọn bật khi xuống dưới (độ ẩm thấp → bơm) hay khi lên trên (nhiệt độ cao → bật). Form có câu tóm tắt, ví dụ "Dưới 60 % thì bơm, lên tới 65 % thì dừng". Mỗi thiết bị tối đa một luật ngưỡng.
- Công suất bước 1 %, có thanh trượt, ô nhập số và nút nhanh; 0 % là tắt.
  - **Đèn trần**: 0–100 %, nút nhanh 25/50/75/100 %.
  - **Máy bơm**: chỉ có **Tắt** hoặc **60–100 %** (60 % là mức thấp nhất đo được trên bo thật, 2026-12-18: bơm chậm nhưng vẫn bơm). Thanh trượt chạy 60–100 %, Tắt là nút riêng; gõ số dưới 60 % thì không gửi và có popup "Muốn dừng bơm thì bấm Tắt". Nút nhanh 60/80/100 % (cạnh nút Tắt). Mức thấp nhất này lấy từ cài đặt `pumpMinPower`, nên khi Quản trị đổi (ví dụ 65 %) thì thanh trượt tự đổi theo.
- Mọi lệnh người dùng bấm đều hiện thông báo popup theo vòng đời (lệnh của luật chỉ hiện khi bị từ chối; luật bị tạm ngắt cũng hiện popup): đang gửi → đã thực hiện / bị từ chối kèm lý do (ví dụ "Không bật được: cảm biến đang lỗi") / chưa xác nhận sau 5 s.
- `accessibility-engineering`: rà WCAG 2.2 AA.
- Xong khi: chạy được với node giả lập; mở được từ điện thoại trong cùng mạng.

### P6. Firmware ESP32 (build không cần bo, nạp cần bo và cần hỏi)
- Không làm OTA (chốt 2026-12-19, mục 4.14: bo dùng chung, buổi nào cũng nạp lại qua USB; hỏi thầy về mốc M5). Giữ cách chia bộ nhớ mặc định có 2 ô chương trình để thêm OTA sau nếu cần. Firmware gửi bản tin giống hệt cầu nối tạm `BE/scripts/p0-serial-bridge.ts`; khi firmware chạy thì cầu nối không dùng nữa. ESP32 đọc 6 byte từ Uno (nhiệt, ẩm, mưa), đèn trần ở GPIO12, LCD tự viết bộ điều khiển như code thầy.
- Máy trạng thái DỪNG / CHẠY / LỖI cho máy bơm, giới hạn thời gian chạy, thời gian nghỉ, mồi 100 % trong 0,3 s, công suất tối thiểu, lease của lệnh tự động, failsafe khi mất broker.
- Đọc Uno qua I2C và kiểm dữ liệu tại node; MQTT qua TLS có kiểm CA; bộ đệm và gửi bù khi mất mạng; loại lệnh trùng.
- Wi-Fi: thông tin mạng trong file bí mật (không đưa lên git).
- Còi báo: phát âm báo không chặn vòng điều khiển, có chế độ yên lặng. Màn hình LCD (0x27) và hai đèn báo theo CONTRACT §2.6.
- Skill: `tdd` cho phần logic chạy trên máy tính (`pio test -e native`), `source-driven-development` cho API của ESP32.
- Xong khi: test `native` qua, firmware biên dịch được và đọc đúng mọi file mẫu trong `contract/fixtures`.

### P7. Tích hợp trên nhà kính thật và các ca thử
- Nạp firmware qua USB (hỏi trước) **ở đầu mỗi buổi thử và trước demo**, vì bo dùng chung và nhóm khác có thể đã nạp đè; chạy cả hệ qua hotspot.
- Ca thử: luồng số đo; lưu bền sau khởi động lại; lệnh–ack, quá hạn, sai quyền; luật ở 3 ca (đủ điều kiện, chưa đủ, node đang khóa); dao động quanh ngưỡng; luật không có tác dụng bị ngắt; lịch qua nửa đêm và lịch bị lỡ; mở web trên máy tính và điện thoại; TLS sai CA; mất mạng 2 phút rồi đếm mất/trùng; sao lưu rồi khôi phục và đối chiếu.
- Mỗi ca có log gốc, ghi rõ đo thật hay mô phỏng.
- Xong khi: mọi ca thử có log và đạt các dòng P7 trong CONSTRAINTS.
- Skill: `code-review` trước mỗi mốc, `shipping-and-launch` (danh sách kiểm trước buổi demo).

### Để sau
Phần mở rộng; 5 sơ đồ (`diagram-design`); CI chạy test tự động (`ci-cd-and-automation`); README; báo cáo (`docx`); slide (`pptx`); đóng gói repo TH01–TH10.
