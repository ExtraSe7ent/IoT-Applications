# Nhà kính thông minh

**Họ tên:** Nguyễn Quang Anh  
**MSSV:** 23110149  
**Học phần:** CSE3069 – Phát triển ứng dụng IoT  
**Giảng viên:** TS. Bùi Huy Kiên

Hệ thống IoT giám sát và điều khiển nhà kính trên bo Farm House (ESP32 và Arduino Uno). Người dùng xem nhiệt độ, độ ẩm, trạng thái mưa và điều khiển máy bơm, đèn sưởi từ web hoặc điện thoại. Trọng tâm của đề tài là an toàn: khi máy chủ, broker hoặc mạng ngừng, thiết bị tự tắt trong thời gian giới hạn và không tự bật lại.

## Mục lục

- [1. Chức năng](#1-chức-năng)
- [2. Kiến trúc](#2-kiến-trúc)
- [3. Cấu trúc thư mục](#3-cấu-trúc-thư-mục)
- [4. Cài đặt và chạy](#4-cài-đặt-và-chạy)
- [5. Chạy thử không cần bo mạch](#5-chạy-thử-không-cần-bo-mạch)
- [6. Nạp firmware ESP32](#6-nạp-firmware-esp32)
- [7. Ứng dụng Android](#7-ứng-dụng-android)
- [8. Kiểm thử](#8-kiểm-thử)
- [9. Kết quả trên nhà kính thật](#9-kết-quả-trên-nhà-kính-thật)
- [10. Bảo mật](#10-bảo-mật)
- [11. Giới hạn đã biết](#11-giới-hạn-đã-biết)
- [12. Đối chiếu với TH01–TH10](#12-đối-chiếu-với-th01th10)
- [13. Nguồn kế thừa và việc dùng AI](#13-nguồn-kế-thừa-và-việc-dùng-ai)

## 1. Chức năng

- **Giám sát:** số đo mới mỗi 5 giây, biểu đồ lịch sử, xuất CSV, mô hình 3D của nhà kính.
- **Đánh giá số đo:** mỗi số đo được gắn nhãn `GOOD`, `SUSPECT` hoặc `MISSING`. Giá trị thô luôn được giữ nguyên.
- **Điều khiển thủ công:** bật, tắt, chỉnh công suất máy bơm và đèn sưởi; nút "Dừng tất cả".
- **Tự động:** luật theo ngưỡng nhiệt độ hoặc độ ẩm và lịch theo giờ. Thứ tự ưu tiên là thủ công, lịch, rồi luật.
- **An toàn:** mỗi lệnh bật có thời hạn (Lease) phải được gia hạn. Hết hạn thì nhà kính tự tắt thiết bị.
- **Chịu mất mạng:** khi mất broker, nhà kính giữ tối đa 120 số đo trong RAM và gửi bù khi nối lại.
- **Phân quyền:** ba vai trò, kèm nhật ký kiểm toán không sửa, không xóa được.

| Vai trò | Quyền |
|---|---|
| `VIEWER` | Xem số đo, lịch sử, luật và lịch; xuất CSV |
| `OPERATOR` | Thêm quyền điều khiển thiết bị, tạo và sửa luật, lịch |
| `ADMIN` | Thêm quyền quản lý tài khoản, cài đặt, khóa bảo trì và xem nhật ký |

## 2. Kiến trúc

![Kiến trúc tổng thể của hệ thống](diagrams/h3-1-kien-truc-tong-the.png)

```text
Cảm biến → Arduino Uno → (I2C) → ESP32 → (MQTT/TLS) → Mosquitto → Máy chủ → SQLite
                                                                     ↓
                                                  Web và Android (HTTPS, WebSocket)
```

| Thành phần | Công nghệ |
|---|---|
| Firmware ESP32 | C++17, Arduino framework, PlatformIO, ArduinoJson 7.4.3 |
| Broker | Eclipse Mosquitto 2.0.22 trong Docker, TLS 1.2, tài khoản và ACL |
| Máy chủ | Node.js 24, TypeScript, Fastify 5, zod 4 |
| Cơ sở dữ liệu | SQLite (`node:sqlite`) |
| Giao diện web | React 19, Vite 8, three.js |
| Ứng dụng Android | Kotlin, WebView, dịch vụ nền nhận cảnh báo |

Nhà kính và máy chủ trao đổi qua năm topic dưới `greenhouse/farmhouse-01/`, đều dùng QoS 1:

| Topic | Bên gửi | Nội dung |
|---|---|---|
| `status` | Nhà kính, Last Will | Trực tuyến hoặc ngoại tuyến (retained) |
| `telemetry` | Nhà kính | Số đo và trạng thái thiết bị |
| `event` | Nhà kính | Sự kiện xảy ra trên nhà kính |
| `cmd` | Máy chủ | Lệnh điều khiển |
| `ack` | Nhà kính | Trả lời cho từng lệnh |

Định dạng đầy đủ của bản tin và API nằm ở [plan/CONTRACT.md](plan/CONTRACT.md). Sáu sơ đồ thiết kế, gồm tệp `.drawio` và PNG, nằm ở [diagrams/](diagrams/).

## 3. Cấu trúc thư mục

```text
Project-GreenHouse/
├── firmware/
│   ├── esp32/          Firmware chính: lib/core (logic thuần), src (phần cứng), test, sim
│   ├── esp32-diag/     Firmware chẩn đoán, chỉ dùng khi dò phần cứng
│   └── uno/backup/     Bản sao lưu firmware của Arduino Uno (không sửa)
├── contract/           Kiểu dữ liệu và bản tin mẫu dùng chung cho firmware, máy chủ, web
├── BE/                 Máy chủ (src, test) và broker (broker/: cấu hình, script, test)
├── DB/                 Lược đồ (migrations), script sao lưu và kiểm tra
├── FE_web/             Giao diện web
├── FE_android/         Ứng dụng Android
├── diagrams/           Sáu sơ đồ của báo cáo
├── plan/               Hợp đồng giao tiếp, kế hoạch kiểm tra, kết quả ca thử, dữ liệu nghiên cứu
└── schematic/          Sơ đồ nguyên lý của bo và hướng dẫn báo cáo
```

## 4. Cài đặt và chạy

Hệ thống được phát triển và chạy trên macOS. Các script chưa được thử trên Linux và Windows.

**Cần có sẵn:** Node.js 24 trở lên, npm 11, Docker, OpenSSL. Muốn build firmware thì cần thêm [PlatformIO](https://platformio.org/).

Chạy mọi lệnh trong thư mục `Project-GreenHouse/`.

**Bước 1. Cài thư viện**

```bash
npm ci
```

**Bước 2. Tạo chứng chỉ và tài khoản broker** (chỉ làm lần đầu, Docker phải đang chạy)

```bash
bash BE/broker/scripts/make-certs.sh
bash BE/broker/scripts/make-accounts.sh
```

Hai script tạo khóa và mật khẩu ngẫu nhiên trong `BE/broker/certs/` và `BE/broker/secrets/`. Git bỏ qua cả hai thư mục này.

**Bước 3. Chạy broker và build web**

```bash
npm run broker:up
npm run build
```

**Bước 4. Tạo tài khoản quản trị đầu tiên**

```bash
npm run user:create
```

**Bước 5. Chạy máy chủ**

```bash
npm start
```

Mở `https://localhost:8443` và đăng nhập. Trình duyệt sẽ cảnh báo vì chứng chỉ do CA riêng ký; để hết cảnh báo, thêm `BE/broker/certs/ca.crt` vào danh sách tin cậy của máy.

Các biến môi trường, đều không bắt buộc:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | `8443` | Cổng HTTPS của máy chủ |
| `DB_PATH` | `DB/data/greenhouse.db` | Tệp cơ sở dữ liệu, nên ghi đường dẫn tuyệt đối |
| `BROKER_URL` | `mqtts://localhost:8883` | Địa chỉ broker |
| `NODE_ID` | `farmhouse-01` | Mã nhà kính mà máy chủ phục vụ |

Một số lệnh vận hành khác:

| Lệnh | Việc |
|---|---|
| `npm run broker:logs` | Xem nhật ký broker |
| `npm run broker:down` | Dừng broker |
| `npm run db:backup` | Sao lưu cơ sở dữ liệu, chạy được khi máy chủ đang ghi |
| `npm run db:verify -- <tệp sao lưu>` | So bản sao lưu với cơ sở dữ liệu đang dùng |
| `npm run public:on`, `npm run public:off` | Mở hoặc đóng truy cập web từ Internet qua Tailscale Funnel (cần cài Tailscale trên macOS) |

## 5. Chạy thử không cần bo mạch

Chương trình giả lập chạy đúng phần logic của firmware (`firmware/esp32/lib/core`) trên máy tính và nối tới broker như một nhà kính thật. Chỉ có số đo cảm biến là giá trị cố định.

Cần làm xong bước 1–3 ở mục 4, có PlatformIO và trình biên dịch C++. Dùng một tệp dữ liệu riêng để số đo giả không lẫn vào dữ liệu thật.

Chuẩn bị, chỉ làm lần đầu:

```bash
npm run firmware:test
DB_PATH=/tmp/nhakinh-demo.db npm run user:create
```

Cửa sổ thứ nhất, chạy máy chủ:

```bash
DB_PATH=/tmp/nhakinh-demo.db npm start
```

Cửa sổ thứ hai, chạy nhà kính giả lập với 30 °C, độ ẩm 70 %, cảm biến mưa khô:

```bash
npm run demo:node -- 30 70 1023
```

Không chạy chương trình này khi bo thật đang nối broker, vì cả hai cùng dùng mã `farmhouse-01`.

## 6. Nạp firmware ESP32

| Phần cứng | Kết nối trên bo Farm House |
|---|---|
| Arduino Uno (DHT11, cảm biến mưa) | I2C địa chỉ `0x08`, SDA GPIO33, SCL GPIO32 |
| LCD 16×2 | I2C địa chỉ `0x27`, cùng bus với Uno |
| Máy bơm (động cơ 1) | GPIO5 và GPIO17, công suất 60–100 % |
| Đèn sưởi (cổng J13) | GPIO12, điều chỉnh bằng PWM |
| Còi, LED đỏ, LED xanh | GPIO21, GPIO26, GPIO27 |

1. Tạo tệp `firmware/esp32/src/secrets.h`. Script hỏi tên và mật khẩu Wi-Fi, rồi tự lấy tài khoản broker và CA. Git bỏ qua tệp này.

   ```bash
   npm run firmware:secrets
   ```

2. Build:

   ```bash
   npm run firmware:build
   ```

3. Nối ESP32 qua USB rồi nạp:

   ```bash
   cd firmware/esp32 && ~/.platformio/penv/bin/pio run -e esp32 -t upload
   ```

ESP32 và máy chạy broker phải ở cùng mạng. Nếu ESP32 không tìm được broker theo tên `.local`, chạy lại bước 1 với `BROKER_HOST=<IP của máy>` đặt trước lệnh. Sau khi đổi CA hoặc mật khẩu broker, phải làm lại cả ba bước.

## 7. Ứng dụng Android

Ứng dụng mở giao diện web trong WebView và có dịch vụ nền nhận cảnh báo. Cần Android 10 trở lên; để build cần JDK 17 trở lên và Android SDK 36, với `ANDROID_HOME` trỏ tới SDK.

```bash
cd FE_android && ./gradlew test assembleDebug -PserverUrl=https://dia-chi-may-chu/
```

`serverUrl` phải là địa chỉ HTTPS có chứng chỉ được Android tin cậy. Tệp cài đặt nằm ở `FE_android/app/build/outputs/apk/debug/app-debug.apk`.

## 8. Kiểm thử

| Phần | Lệnh | Kết quả | Ngày chạy |
|---|---|---|---|
| Hợp đồng giao tiếp, máy chủ, web | `npm test` | 42/42, 144/144, 132/132 | 22/12/2026 |
| Firmware (chạy trên máy tính) | `npm run firmware:test` | 76/76 | 22/12/2026 |
| Broker thật: TLS, tài khoản, ACL | `npm run test:broker` | 17/17 | 21/12/2026 |
| Android | `cd FE_android && ./gradlew test` | 9/9 | 21/12/2026 |

- `npm run check` chạy toàn bộ kiểm tra không cần nhà kính: kiểu dữ liệu, lint, kiểm thử, ranh giới mô-đun, quét bí mật và lỗ hổng. Lệnh này cần broker đang chạy, PlatformIO, `gitleaks`, `osv-scanner` và `uv`.
- `npm run check:full` chạy thêm bước build và kiểm tra trên trình duyệt (axe, Lighthouse), cần Google Chrome.
- Các ngưỡng phải đạt nằm ở [plan/CONSTRAINTS.md](plan/CONSTRAINTS.md).

## 9. Kết quả trên nhà kính thật

Các ca thử chạy ngày 21/12/2026. Số liệu lấy từ broker và cơ sở dữ liệu, không có số liệu mô phỏng. Nhật ký từng ca nằm ở [plan/ket-qua-ca-thu.md](plan/ket-qua-ca-thu.md).

| Ca thử | Kết quả |
|---|---|
| Thu số đo liên tục khoảng 55 phút | 657/657 số đo, không thiếu, không trùng |
| Độ trễ từ lệnh tới ack (85 lệnh) | Trung vị 1 251 ms, phân vị 95 là 3 147 ms |
| Máy chủ dừng đột ngột (2 lần) | Bơm tắt sau 38 s và 82 s, đèn tắt sau 47 s và 83 s; giới hạn thiết kế là 105 s |
| Broker dừng | Đèn do lịch bật tắt sau khoảng 31 s; gửi bù 14 số đo, không mất số đo nào |
| Rút nguồn nhà kính | Báo ngoại tuyến sau khoảng 21 s; cấp điện lại thì mọi thiết bị đều tắt |

## 10. Bảo mật

- Broker chỉ nghe cổng 8883 qua TLS, không cho kết nối ẩn danh. Mỗi tài khoản chỉ được đọc, ghi các topic của mình.
- Khi mở ra Internet, chỉ có web được công khai; broker thì không.
- Mật khẩu, phiên đăng nhập và token của ứng dụng Android chỉ được lưu ở dạng băm.
- Đăng nhập sai 5 lần liên tiếp thì bị khóa 60 giây.
- Các tệp sau không được đưa lên Git: `BE/broker/certs/`, `BE/broker/secrets/`, `firmware/esp32/src/secrets.h`, `DB/data/` và khóa ký ứng dụng Android.

## 11. Giới hạn đã biết

- Số đo gửi trong lúc máy chủ ngừng mà broker vẫn chạy sẽ bị mất.
- Bộ đệm nằm trong RAM của ESP32, nên mất khi rút nguồn.
- DHT11 có độ chính xác thấp và mới được so với một nhiệt ẩm kế tại một điểm đo.
- Máy bơm đẩy nước vòng về bình, nên luật độ ẩm mới minh họa được logic điều khiển.
- Máy chủ phục vụ một nhà kính và chạy trên máy tính cá nhân, máy ngủ thì hệ thống ngừng.
- Chưa có HSTS. Chưa thử cho ESP32 gặp broker dùng chứng chỉ giả trên bo thật.
- Chưa ghi nhận được bằng chứng điện thoại hiện thông báo khi ứng dụng Android đã đóng.

## 12. Đối chiếu với TH01–TH10

| Bài | Nội dung | Vị trí |
|---|---|---|
| TH01 | Đọc mạch, sơ đồ UML | [TH-01](../TH-01/), [diagrams/](diagrams/) |
| TH02 | Đọc và kiểm tra cảm biến | [TH-02](../TH-02/), [BE/src/quality.ts](BE/src/quality.ts) |
| TH03 | Điều khiển an toàn, máy trạng thái | [TH-03](../TH-03/), [safety.cpp](firmware/esp32/lib/core/safety.cpp) |
| TH04 | Gửi dữ liệu qua MQTT | [TH-04](../TH-04/), [contract/](contract/), [net.cpp](firmware/esp32/src/net.cpp) |
| TH05 | Lưu và phân tích dữ liệu | [DB/](DB/), [store.ts](BE/src/store.ts), [ingest.ts](BE/src/ingest.ts) |
| TH06 | Giao diện giám sát, điều khiển | [FE_web/](FE_web/) |
| TH07 | Luật tự động | [automation.ts](BE/src/automation.ts), [runner.ts](BE/src/runner.ts) |
| TH08 | Phân quyền, bảo vệ kết nối | [auth.ts](BE/src/auth.ts), [BE/broker/](BE/broker/) |
| TH09 | Mất mạng và khôi phục | [ring.h](firmware/esp32/lib/core/ring.h), [inflight.h](firmware/esp32/lib/core/inflight.h), [DB/scripts/](DB/scripts/) |
| TH10 | Hoàn thiện và phần mở rộng | Toàn bộ thư mục này; phần mở rộng là [inflight.h](firmware/esp32/lib/core/inflight.h) và [FE_android/](FE_android/) |

## 13. Nguồn kế thừa và việc dùng AI

**Phần kế thừa**

- Bo Farm House Rev 1.0.1, sơ đồ nguyên lý và đề bài TH01–TH10: giảng viên cung cấp.
- Mô hình 3D của nhà kính: giảng viên cung cấp, tạo bằng Meshy AI. Trong dự án, mô hình được chuyển định dạng và giảm dung lượng.
- Firmware trên Arduino Uno: có sẵn trên bo, không rõ tác giả. Dự án chỉ đọc dữ liệu qua I2C và không sửa firmware này.
- Thư viện mã nguồn mở: phiên bản được ghi trong các tệp `package.json`, [package-lock.json](package-lock.json) và [platformio.ini](firmware/esp32/platformio.ini).

**Việc dùng AI**

Dự án có dùng Claude Code (Anthropic) để hỗ trợ viết và sửa mã nguồn, viết kiểm thử, soạn tài liệu và phân tích nhật ký. Kết quả được kiểm chứng bằng các bộ kiểm thử ở mục 8 và các ca thử trên nhà kính thật ở mục 9.
