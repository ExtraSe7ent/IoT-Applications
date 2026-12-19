# DHT11 và bộ lọc nhiễu: tổng hợp từ nguồn gốc (primary sources)

Ngày tra cứu: 2026-12-18. Mọi nhận định đều kèm mã nguồn `[Sx]`, kèm trang/mục khi có. Danh mục đầy đủ (tên, tác giả/nhà phát hành, năm, URL) nằm ở cuối file.
Những gì **không** kiểm chứng được trực tiếp từ nguồn gốc được đánh dấu **(chưa xác minh)**. Những gì là suy luận của người viết (không phải phát biểu của nguồn) được đánh dấu **(suy luận)**.

---

## 0. Bảng tóm tắt

### 0.1 Thông số DHT11 theo từng phiên bản datasheet

| Thông số | Aosong/ASAIR V1.3 (2017-03-31) `[S1]` | Aosong bản cũ, tiếng Anh, không ghi ngày `[S3]` | D-Robotics UK (30/07/2010) `[S4]` |
|---|---|---|---|
| Phần tử đo ẩm | Điện dung (capacitive) | Điện trở (resistive) | Điện trở (resistive) |
| Dải đo ẩm | 5–95 %RH | không ghi trong văn bản (chưa xác minh) | 20–90 %RH (tùy nhiệt độ: 0 °C 30–90; 25 °C 20–90; 50 °C 20–80) |
| Dải đo nhiệt | −20–60 °C | không ghi | 0–50 °C |
| Độ chính xác ẩm | ±5 %RH @25 °C | ±5 %RH @25 °C | ±4 %RH điển hình @25 °C; ±5 %RH tối đa 0–50 °C |
| Độ chính xác nhiệt | ±2 °C @25 °C | ±2 °C @25 °C | ±1 °C (min) … ±2 °C (max) |
| Độ phân giải | **không ghi trong bảng** | ghi "16Bit" (cả ẩm và nhiệt) | 1 %RH; 1 °C; 8 bit |
| Độ lặp lại (repeatability) | ±1 %RH; ±1 °C | ±1 %RH; ±0.2 °C | ±1 %RH; ±1 °C |
| Trễ (hysteresis) | ±0.3 %RH; ±0.3 °C | <±0.3 %RH | ±1 %RH |
| Trôi dài hạn | <±0.5 %RH/năm; <±0.5 °C/năm | <±0.5 %RH/năm | ±1 %RH/năm |
| Thời gian đáp ứng τ63% ẩm | <6 s (25 °C, gió 1 m/s) | 6 s (25 °C, gió 1 m/s) | 6 / 10 / 15 s (min/typ/max; 25 °C, gió 1 m/s) |
| Thời gian đáp ứng τ63% nhiệt | <10 s (25 °C, gió 1 m/s) | 10 s | 6 … 30 s (min … max) |
| Chu kỳ lấy mẫu tối thiểu | >2 s | >2 s (mục 5), nhưng mục 6 ghi ">5 s" | ≥1 s |
| Chờ sau khi cấp nguồn | 1 s | 1 s | 1 s |
| Khung dữ liệu | 40 bit: RH nguyên + RH thập phân + T nguyên + T thập phân + checksum | như cột trái | như cột trái |
| Byte thập phân | RH thập phân luôn = 0; T thập phân đơn vị 0.1 °C (ví dụ 24.4 °C); bit cao nhất của byte T thập phân = 1 → nhiệt độ âm | ví dụ trong datasheet có byte T thập phân = 0 | không mô tả riêng |

### 0.2 Bộ lọc: tóm tắt hành vi

| Bộ lọc | Hợp với loại nhiễu | Xung đơn (1 mẫu) | Bước nhảy thật (step) | Tín hiệu lượng tử hóa (số nguyên) | Nguồn |
|---|---|---|---|---|---|
| Moving average (SMA, M điểm) | Nhiễu trắng ngẫu nhiên | Không loại được, chỉ chia nhỏ: lệch A/M kéo dài M mẫu (suy luận) | Thành dốc (ramp) dài M mẫu | Tạo giá trị lẻ; không giảm được sai số lượng tử khi tín hiệu đứng yên | `[S8]` 15.2, `[S10]` 3.1 |
| EMA / IIR bậc 1 | Nhiễu ngẫu nhiên, cần ít bộ nhớ | Lệch α·A ngay, tắt dần theo cấp số nhân (suy luận) | Tăng mượt kiểu RC, hằng số thời gian d mẫu | Như SMA | `[S9]` 19.2, `[S11]` 6.4.3.1 |
| Running median (cửa sổ 2K+1) | Nhiễu xung (impulse) | Loại hoàn toàn xung dài ≤ K mẫu | Giữ nguyên cạnh (edge là "root signal") | Đầu ra luôn là một giá trị đầu vào, nên giữ đúng lưới số nguyên | `[S14]` mục 2–3 |
| Hampel (median + MAD, ngưỡng t) | Nhiễu xung chồng lên nhiễu nền nhỏ | Thay mẫu lệch > t·S bằng median | Giữ cạnh (tập root ⊇ root của median) | **MAD = 0 khi ≥ K+1 giá trị giống nhau** → suy biến thành median filter | `[S14]` mục 2–3, 5 |
| Kalman 1-D | Nhiễu trắng Gauss đã biết phương sai R | Không robust: xung được nhân với gain K (suy luận) | Đáp ứng chậm/nhanh tùy Q/R | Mô hình Gauss không khớp nhiễu lượng tử khi tín hiệu đứng yên (suy luận) | `[S20]` mục 1, 3 |

Hằng số MAD → σ: **1.4826** (= 1/Φ⁻¹(0.75) ≈ 1/0.67449). Nguồn: `[S14]` mục 2, Eq. 4; dạng tương đương 0.6745 trong modified Z-score `[S13]` mục 1.3.5.17.

---

## A. DHT11: dữ kiện từ datasheet

### A.1 Các bản datasheet đã tìm được

- **`[S1]` Aosong/ASAIR, "温湿度模块 DHT11 产品手册" (bản tiếng Trung), phiên bản V1.3_20170331.** Footer mỗi trang ghi "广州奥松电子有限公司 … www.aosong.com 版本号:V1.3_20170331". Đây là bản mới nhất của nhà sản xuất mà tôi đọc được. Không tìm được link tải trực tiếp trên aosong.com; bản đọc được là bản do nhà phân phối host (xem danh mục). **(chưa xác minh: bản trên aosong.com có trùng từng chữ hay không.)**
- **`[S2]` Bản dịch tiếng Anh của V1.3** (logo AOSONG, có bảng "Document modification record" V1.3 ngày 2017-03-31), do Akizuki Denshi host. Bản dịch có lỗi: bảng nhiệt độ thiếu giá trị max, cột đơn vị của "response time" và "hysteresis" bị tráo (°C ↔ s) `[S2]` tr. 4. Khi có mâu thuẫn, ưu tiên bản tiếng Trung `[S1]`.
- **`[S3]` Aosong, "Temperature and humidity module DHT11 Product Manual", bản tiếng Anh cũ, không ghi ngày/phiên bản.** Mô tả phần tử ẩm là "resistive" `[S3]` tr. 1, tức là trước V1.3 (V1.3 đổi "resistance type" thành "capacitive" `[S2]` tr. 2).
- **`[S4]` D-Robotics UK, "DHT11 Humidity & Temperature Sensor", ngày 7/30/2010.** Tài liệu tự ghi là bản dịch datasheet của nhà sản xuất và D-Robotics không chịu trách nhiệm về độ chính xác của bản dịch `[S4]` tr. 9 ("Declaim"). Bản này mô tả module DFRobot DHT11 `[S4]` tr. 2.
  - **Bản trên Mouser** (URL ở `[S4]`): truy cập bị timeout, nên **chưa xác minh** được bản Mouser có trùng nội dung với bản Hackaday ở trên.

### A.2 Dải đo

- V1.3: độ ẩm 5–95 %RH; nhiệt độ −20–60 °C `[S1]` tr. 2, Bảng 1 và Bảng 2.
- Bảng sửa đổi của V1.3 ghi rõ việc đổi dải ẩm "20-90%RH → 5-95% RH" và dải nhiệt "0 to 50 ℃ → -20 to 60 ℃" `[S2]` tr. 2 (Document modification record, mục 3–4).
- D-Robotics: 20–90 %RH và 0–50 °C ở bảng tổng quan `[S4]` tr. 3. Bảng chi tiết cho dải ẩm phụ thuộc nhiệt độ: 0 °C 30–90 %RH, 25 °C 20–90 %RH, 50 °C 20–80 %RH `[S4]` tr. 4.
- Aosong bản cũ `[S3]`: phần "Product parameters" không ghi dải đo **(chưa xác minh dải đo của bản này)**.
- **Bất đồng:** 20–90 %RH (bản cũ/D-Robotics) và 5–95 %RH (V1.3). Hai bản cũng mô tả phần tử ẩm khác loại (resistive và capacitive), nên rất có thể đây là hai thế hệ phần cứng khác nhau **(suy luận)**. Module thực tế của nhóm thuộc thế hệ nào thì **không xác minh được**: ngày 2026-12-19 xem tận nơi, đó là module xanh phổ thông, mạch in "DHT11模块" và "V128", không có tên ASAIR hay AOSONG.

### A.3 Độ chính xác, độ phân giải, lặp lại, trễ, trôi

- **V1.3 `[S1]` tr. 2, Bảng 1–2:** độ chính xác ±5 %RH và ±2 °C ở 25 °C. Repeatability ±1 %RH và ±1 °C. Hysteresis ±0.3 %RH và ±0.3 °C. Drift điển hình <±0.5 %RH/năm và <±0.5 °C/năm.
  - Chú thích [1]: độ chính xác là kết quả kiểm tra xuất xưởng ở 25 °C và 5 V, **không gồm hysteresis và phi tuyến**, chỉ áp dụng cho môi trường không ngưng tụ `[S1]` tr. 2.
  - Chú thích [3]: drift có thể cao hơn khi có hợp chất hữu cơ bay hơi (VOC) `[S1]` tr. 2.
  - **V1.3 không có dòng "độ phân giải" trong bảng thông số** `[S1]` tr. 2.
- **Aosong bản cũ `[S3]` tr. 2:** "Resolution: 16Bit" cho cả ẩm và nhiệt. Repeatability ±1 %RH và ±0.2 °C. Accuracy ±5 %RH và ±2 °C ở 25 °C. Hysteresis <±0.3 %RH. Long-term stability <±0.5 %RH/năm.
- **D-Robotics `[S4]` tr. 4:** resolution 1 %RH (8 bit) và 1 °C (8 bit). Repeatability ±1 %RH và ±1 °C. Accuracy ±4 %RH điển hình ở 25 °C, ±5 %RH tối đa trong 0–50 °C. Nhiệt độ ±1 °C (min) đến ±2 °C (max). Hysteresis ±1 %RH. Long-term ±1 %RH/năm.
- **Bất đồng:**
  - Về độ phân giải: "16Bit" `[S3]`, 1 đơn vị/8 bit `[S4]`, còn V1.3 bỏ trống `[S1]`. Tuy vậy, chính ví dụ khung dữ liệu của V1.3 cho thấy byte nhiệt thập phân mang đơn vị 0.1 °C (xem A.6).
  - Về hysteresis và drift: ±0.3 và ±0.5/năm `[S1]`, so với ±1 và ±1/năm `[S4]`.
- **Ra ngoài dải làm việc:** có thể gây trôi tạm thời đến 3 %RH; sensor tự hồi phục chậm khi trở lại điều kiện bình thường `[S1]` tr. 6, mục 八.1; `[S4]` tr. 8, mục 7(1). (Bản `[S3]` tr. 6 in nhầm thành "300%RH".)
- **Nguồn điện:** "电源部分如有波动，会影响到温度。如使用开关电源，温度就会跳动", tức là nguồn có dao động sẽ làm nhiệt độ đọc được bị nhảy `[S1]` tr. 3, mục 六.4. Đây là một nguyên nhân gây spike mà chính nhà sản xuất nêu.

### A.4 Thời gian đáp ứng (τ 63 %)

- **V1.3:** độ ẩm <6 s, nhiệt độ <10 s. Chú thích [2]: đo ở 25 °C, luồng khí 1 m/s, là thời gian đạt 63 % đáp ứng bậc nhất `[S1]` tr. 2.
- **Aosong bản cũ:** độ ẩm 6 s (25 °C, 1 m/s), nhiệt độ 10 s `[S3]` tr. 2.
- **D-Robotics:** độ ẩm 6 / 10 / 15 s (min/typ/max, 25 °C, 1 m/s); nhiệt độ 6 … 30 s (min … max) `[S4]` tr. 4.
- Trong không khí tĩnh (dưới 1 m/s), τ có thể lớn hơn **(suy luận, chưa xác minh: không datasheet nào cho số liệu ở gió < 1 m/s)**.

### A.5 Chu kỳ lấy mẫu và khởi động

- **V1.3:** "采样周期 >2 S/次" `[S1]` tr. 2, Bảng 3. Phần mạch điển hình ghi thêm: giá trị đọc ra là kết quả của **lần đo trước**; muốn lấy dữ liệu tức thời phải đọc 2 lần liên tiếp; **không khuyến nghị đọc liên tục nhiều lần**; mỗi lần đọc cách nhau >2 s thì dữ liệu chính xác `[S1]` tr. 3, mục 六.3.
- **Aosong bản cũ:** "Sampling period: more than 2 seconds" `[S3]` tr. 2. Mục 6, ghi chú 3 lại viết khoảng cách giữa các lần đọc "greater than 5 seconds" `[S3]` tr. 3. Hai chỗ trong cùng tài liệu này mâu thuẫn nhau.
- **D-Robotics:** "Sampling period at intervals should be no less than 1 second" `[S4]` tr. 8, mục 6.
- **Warm-up:** sau khi cấp nguồn phải chờ 1 s, trong thời gian đó không gửi lệnh nào `[S1]` tr. 5 (步骤一); `[S3]` tr. 5 (Step 1); `[S4]` tr. 5, mục 4.
- **Giá trị luôn trễ một lần đọc:** sau khi gửi xong 40 bit, DHT11 mới đo lại và lưu kết quả, chờ lệnh tiếp theo `[S1]` tr. 6 (结束信号); `[S1]` tr. 4 cũng ghi một lần gửi start signal "触发一次信采集".
  - Hệ quả với chu kỳ đọc 5 s: mỗi giá trị nhận được phản ánh môi trường khoảng 5 s trước đó **(suy luận)**.
- Chu kỳ 5 s của đề tài thỏa cả ba mức tối thiểu: ≥1 s `[S4]`, >2 s `[S1]`, và >5 s của `[S3]` (đúng bằng biên, nên nếu theo `[S3]` thì vừa sát ngưỡng) **(suy luận)**.

### A.6 Khung dữ liệu và checksum

- 40 bit, bit cao gửi trước: 8 bit RH nguyên + 8 bit RH thập phân + 8 bit T nguyên + 8 bit T thập phân + 8 bit checksum `[S1]` tr. 3; `[S4]` tr. 5.
- **Checksum** bằng 8 bit thấp của tổng 4 byte đầu `[S1]` tr. 3–4; `[S4]` tr. 5. Datasheet hướng dẫn: nếu checksum sai thì "本次接收的数据不正确，放弃，重新接收数据" (bỏ dữ liệu, đọc lại) `[S1]` tr. 4, ví dụ 2.
- **Byte thập phân:**
  - V1.3 ghi rõ "注：其中湿度小数部分为0", tức byte RH thập phân luôn = 0 `[S1]` tr. 3.
  - Ví dụ 1 của V1.3: byte T nguyên = 0x18 (24), byte T thập phân = 0x04 (0.4 °C), nên T = 24.4 °C `[S1]` tr. 4.
  - Nhiệt độ âm: bit cao nhất của byte T thập phân = 1. Ví dụ −10.1 °C mã hóa thành 0x0A, 0x81 `[S1]` tr. 4 (特殊说明).
  - Bản cũ `[S3]` tr. 4 cho ví dụ với byte T thập phân = 0x00 (T = 24 °C), và D-Robotics ghi resolution nhiệt 1 °C `[S4]` tr. 4.
- **Giải thích quan sát "định dạng 0.1 °C nhưng dữ liệu thật toàn số nguyên" (suy luận, chưa xác minh trên phần cứng):** giao thức có chỗ cho 0.1 °C. Tuy nhiên, các chip thế hệ cũ theo `[S3]`/`[S4]` có độ phân giải 1 °C, có thể luôn gửi byte thập phân = 0. Muốn xác minh, cần log thô byte `data[3]` từ Uno.
- Thời lượng một lần giao tiếp khoảng 4 ms `[S4]` tr. 5. Start signal: kéo thấp ≥18 ms (V1.3 giới hạn tối đa 30 ms) `[S1]` tr. 5–6, Bảng 4.

---

## B. Bộ lọc: nguồn tham chiếu và hành vi

### B.1 Simple moving average (SMA)

- **Định nghĩa:** SMA là phép tích chập với xung chữ nhật có diện tích đơn vị. Trung bình một phía (causal) gây lệch pha giữa đầu vào và đầu ra; trung bình đối xứng cần M lẻ `[S8]` mục 15.1.
- **Hợp với loại nhiễu:**
  - SMA "optimal for a common problem, reducing random white noise while keeping the sharpest step response" `[S8]` mục 15.2.
  - Mức giảm nhiễu bằng √M `[S8]` mục 15.2.
  - Step response tăng dần (ramp) trong M điểm `[S8]` mục 15.2 (ví dụ 11 điểm).
- **Xung đơn (suy luận):** SMA là bộ lọc tuyến tính, nên một xung biên độ A chỉ bị chia thành độ lệch A/M kéo dài M mẫu, không bị loại.
- **Bước nhảy (suy luận từ `[S8]` 15.2):** với bản causal, độ trễ khoảng (M−1)/2 mẫu. Ví dụ M = 5 ở 5 s/mẫu cho dốc 25 s và trễ khoảng 10 s.
- **Tín hiệu lượng tử hóa:**
  - Sai số lượng tử chỉ được coi như nhiễu ngẫu nhiên phân bố đều ±½ LSB (σ = 1/√12 ≈ 0.29 LSB) khi tín hiệu thay đổi `[S10]` mục 3.1.
  - Mô hình này hỏng khi "the analog signal remains at about the same value for many consecutive samples" `[S10]` mục 3.1. Khi đó lấy trung bình không giảm được sai số lượng tử, vì sai số không còn ngẫu nhiên.
  - Với DHT11 có bước 1 °C/1 %RH và môi trường nhà kính thay đổi chậm, đây đúng là trường hợp hỏng mô hình **(suy luận)**.

### B.2 Exponential moving average (EMA, IIR một cực)

- **NIST:** công thức S_t = α·y_{t−1} + (1−α)·S_{t−1}, 0 < α ≤ 1. Trọng số của các mẫu cũ giảm theo cấp số nhân. α gần 1 thì "dampening is quick", α gần 0 thì chậm. Chọn α theo MSE nhỏ nhất `[S11]` mục 6.4.3.1.
- **Smith:** bộ lọc recursive một cực "completely analogous to an electronic low-pass filter composed of a single resistor and capacitor"; step response là "a smooth rise". Hằng số thời gian d là số mẫu để suy giảm còn 36.8 %; ví dụ x = 0.86 ứng với d = 6.63 mẫu `[S9]` mục 19.2.
  - Quan hệ x = e^(−1/d) nằm trong ảnh công thức của trang `[S9]`, nên **chưa xác minh từng chữ**. Ví dụ x = 0.86 → d = 6.63 khớp với −1/ln(0.86) = 6.63.
- **Xung đơn (suy luận):** đầu ra lệch ngay α·A rồi tắt dần theo (1−α)^n. Ví dụ α = 0.3, spike 10 °C cho lệch 3 °C ở mẫu đầu. EMA không robust với xung.
- **Bước nhảy (suy luận):** d = −1/ln(1−α) mẫu. α = 0.2 cho d ≈ 4.5 mẫu (≈22 s); α = 0.3 cho d ≈ 2.8 mẫu (≈14 s); α = 0.5 cho d ≈ 1.4 mẫu (≈7 s).
- **Lượng tử hóa:** tương tự SMA (B.1).

### B.3 Running median (median filter)

- **Nguồn gốc:** running median gắn với John W. Tukey, *Exploratory Data Analysis*, Addison-Wesley, 1977 `[S17]`. **(chưa xác minh: không đọc được nguyên văn sách, chỉ có thông tin thư mục.)**
- **Tính chất (từ `[S14]` mục 2–3, dựa trên Gallagher & Wise 1981 `[S16]`):**
  - Một chuỗi là "root" của median filter (đi qua bộ lọc không đổi) khi và chỉ khi nó chỉ gồm các vùng hằng (constant neighborhoods) và các cạnh đơn điệu (edges). Vì vậy cạnh/bước nhảy được giữ nguyên.
  - "Impulse" được định nghĩa là đoạn lệch dài tối đa K mẫu giữa hai vùng hằng giống nhau, và bị loại bỏ.
- **Xung đơn:** loại hoàn toàn nếu độ dài xung ≤ K (cửa sổ 2K+1) `[S14]` mục 3.
- **Bước nhảy:** không làm mềm cạnh `[S14]` mục 2. Khi chạy thời gian thực, cửa sổ trung tâm cần K mẫu "tương lai", nên đầu ra trễ K mẫu, ví dụ K = 2 ở 5 s/mẫu là 10 s **(suy luận)**.
- **Nhược điểm:** với tín hiệu dao động trơn, median (t = 0) cắt đỉnh/đáy và làm méo vùng nhiễu mức thấp `[S14]` mục 5.2 (Fig. 4).
- **Lượng tử hóa (suy luận):** đầu ra luôn là một trong các giá trị đầu vào, nên với dữ liệu nguyên thì đầu ra vẫn nguyên, không sinh giá trị lẻ giả.

### B.4 Hampel filter (median + MAD)

- **Định nghĩa** `[S14]` mục 2, Eq. 1–4:
  - Cửa sổ đối xứng 2K+1 điểm, m_k là median của cửa sổ.
  - S_k = 1.4826 × median{|x_{k−j} − m_k|}, j ∈ [−K, K].
  - Giữ x_k nếu |x_k − m_k| ≤ t·S_k; ngược lại thay x_k bằng m_k.
  - "The factor 1.4826 makes the MAD scale estimate an unbiased estimate of the standard deviation for Gaussian data" `[S14]` mục 2.
  - Bộ lọc xây dựng trên "Hampel identifier" của Davies & Gather `[S15]` `[S14]` mục 2.
- **Các trường hợp giới hạn:** t = 0 cho median filter chuẩn; t → ∞ tiến về bộ lọc identity `[S14]` mục 2, Eq. 5.
- **Chọn t:** không có giá trị mặc định chung.
  - Trong mô phỏng với K = 5, khử xung tốt với khoảng 3.0 ≤ t ≤ 6.5 (ví dụ dùng t = 5) `[S14]` mục 5.2.
  - Trên dữ liệu thật (chỉ số sản xuất Ý), t = 2, K = 5 cho kết quả tốt nhất `[S14]` mục 6.
  - Với t vừa phải, nhiễu mức thấp và thành phần trơn đi qua gần như nguyên vẹn, ưu điểm so với median `[S14]` mục 5.2.
- **Bước nhảy:** tập root của Hampel chứa tập root của median với mọi t, nên cạnh được giữ `[S14]` mục 2, Eq. 6.
- **Điểm then chốt cho DHT11: MAD "implosion".**
  - MAD = 0 khi "more than 50 % of the data values are the same"; chính xác hơn, S_k = 0 khi có ít nhất K+1 giá trị giống nhau trong cửa sổ `[S14]` mục 3 (Theorem).
  - Khi đó đầu ra bằng m_k bất kể t, tức Hampel suy biến thành median filter: **mọi** mẫu khác median, kể cả lệch đúng 1 °C hợp lệ, đều bị thay `[S14]` mục 3.
  - Dữ liệu DHT11 bước 1 đơn vị, thay đổi chậm, sẽ rơi vào trường hợp này rất thường xuyên **(suy luận)**.
  - Một cách xử lý là đặt sàn cho thang đo, ví dụ S_k = max(1.4826·MAD, q) với q = 1 °C hoặc 1 %RH **(đề xuất của người viết, không phải từ nguồn; cần thử trên dữ liệu thật)**.
- **Hằng số 1.4826:**
  - Xác minh số học: 1/Φ⁻¹(0.75) = 1/0.674490 = 1.482602 (tính bằng `statistics.NormalDist` của Python).
  - Dạng tương đương: NIST dùng modified Z-score M_i = 0.6745·(x_i − x̃)/MAD và gắn nhãn "potential outlier" khi |M_i| > 3.5 (theo Iglewicz & Hoaglin) `[S13]` mục 1.3.5.17. NIST nhấn mạnh đây là cờ để xem xét, không phải tự động xóa.
  - NIST định nghĩa MAD = median(|Y_i − Ỹ|), coi MAD là ước lượng thang đo có "robustness of validity" và khuyến nghị dùng khi dữ liệu có đuôi dài `[S12]` mục 1.3.5.6. Trang này **không** nêu hằng số 1.4826.
  - Rousseeuw & Croux 1993 `[S7]` định nghĩa MAD có hệ số b = 1.4826 **(chưa xác minh nguyên văn: không truy cập được toàn văn; chỉ xác minh thư mục qua Crossref)**.
- **Hampel 1974** `[S6]`: thông tin thư mục đã xác minh qua Crossref (JASA 69(346):383–393). Nội dung (influence curve, breakdown point, vai trò của median deviation) **chưa xác minh** do không truy cập được toàn văn.

### B.5 Kalman filter 1-D

- **Gốc:** Kalman 1960, "A New Approach to Linear Filtering and Prediction Problems" `[S19]`. Thư mục xác minh qua Crossref; toàn văn ASME không truy cập được **(chưa xác minh nội dung trực tiếp)**.
- **Welch & Bishop `[S20]`:**
  - Mô hình giả định nhiễu quá trình và nhiễu đo "independent …, white, and with normal probability distributions" N(0, Q), N(0, R) `[S20]` mục 1, Eq. 1.3–1.4.
  - Ví dụ ước lượng hằng số vô hướng: x_k = x_{k−1} + w, z_k = x_k + v, Q = 1e−5, R = 0.01 `[S20]` mục 3, tr. 11–13.
  - Đổi R tác động đến tốc độ đáp ứng: R lớn gấp 100 lần thì filter "slower to believe the measurements" `[S20]` tr. 14, Fig. 3-3; R nhỏ gấp 100 lần thì "very quick to believe the noisy measurements" `[S20]` tr. 14–15, Fig. 3-4.
  - Khi Q, R là hằng số, P_k và gain K_k "will stabilize quickly and then remain constant" `[S20]` tr. 6.
- **Hệ quả (suy luận toán học từ `[S20]` Eq. 3.1):** khi K_k đã hằng thì phương trình cập nhật x̂_k = x̂_{k−1} + K(z_k − x̂_{k−1}) có đúng dạng EMA với α = K. Vì vậy, với mô hình random walk 1-D, Kalman ở trạng thái dừng không mạnh hơn EMA, chỉ cho một cách chọn α có cơ sở (từ Q/R).
- **Xung đơn (suy luận):** lệch K·A, giống EMA. Kalman chuẩn không robust với outlier, vì giả định Gauss bị vi phạm.
- **Lượng tử hóa (suy luận):** có thể đặt R = q²/12 (σ ≈ 0.29q `[S10]` mục 3.1), nhưng mô hình này không đúng khi tín hiệu đứng yên `[S10]` mục 3.1. Ngoài ra sai số lớn nhất của DHT11 là bias ±2 °C/±5 %RH `[S1]`, mà bias thì không lọc được.

### B.6 Ý nghĩa tổng hợp cho đề tài (suy luận của người viết, không phải phát biểu của nguồn)

1. Độ chính xác tuyệt đối (±2 °C, ±5 %RH `[S1]`) lớn hơn nhiều so với bước lượng tử (1 đơn vị). Lọc chỉ làm giảm dao động và spike, không cải thiện độ chính xác.
2. Spike là có thật theo nhà sản xuất (nguồn dao động làm nhiệt độ nhảy `[S1]` mục 六.4). Thêm vào đó, cảm biến có τ ≥ 6–10 s `[S1]`, nên một bước nhảy lớn xuất hiện ở đúng 1 mẫu rồi quay lại khó là thay đổi vật lý. Đây là lý do dùng luật dựa trên median: median/Hampel loại xung ≤ K mẫu mà vẫn giữ cạnh thật `[S14]`.
3. Hampel thuần túy sẽ suy biến (MAD = 0) trên dữ liệu số nguyên ít biến động `[S14]` mục 3. Cần sàn cho S_k (ví dụ ≥ 1 đơn vị) hoặc ngưỡng tuyệt đối; giá trị cụ thể của K, t và sàn phải kiểm chứng trên log thật.
4. Nếu sau đó muốn làm mượt để hiển thị, EMA/SMA đều tạo giá trị lẻ từ dữ liệu nguyên. Cần nói rõ trên UI rằng đó là giá trị đã làm mượt, không phải độ phân giải thật.

---

## C. Kiểu lỗi thường gặp của DHT11 (từ datasheet và mã nguồn thư viện chính thức)

### C.1 Từ datasheet

- **Checksum sai:** bỏ dữ liệu và đọc lại `[S1]` tr. 4, ví dụ 2; `[S3]` tr. 4, Example 2.
- **Không phản hồi:** nếu đường DATA luôn ở mức cao sau start signal thì DHT11 không phản hồi, cần kiểm tra kết nối `[S4]` tr. 8. Nếu chuỗi tín hiệu sai thời gian thì "器件将不响应主机" (thiết bị không trả lời) `[S1]` tr. 3.
- **Đọc quá nhanh / đọc liên tục:** giá trị là của lần đo trước; không khuyến nghị đọc nhiều lần liên tiếp; cần cách >2 s `[S1]` tr. 3, mục 六.3. Bản cũ ghi >5 s `[S3]` tr. 3.
- **Dây dài / nguồn 3.3 V:** dây dài làm thiếu nguồn và gây sai số đo `[S1]` tr. 3, mục 六.2. Bản cũ ghi: với nguồn 3.5 V, dây không được dài quá 20 cm `[S3]` tr. 3.
- **Nhiễu nguồn → nhiệt độ nhảy** `[S1]` tr. 3, mục 六.4.
- **Môi trường:** ra ngoài dải làm việc gây trôi tạm thời đến 3 %RH; hơi hóa chất có thể làm trôi hoặc hỏng hẳn lớp cảm biến; có quy trình hồi phục (sấy 45 °C, <10 %RH trong 2 h, rồi 20–30 °C, >70 %RH trên 5 h) `[S1]` tr. 6–7, mục 八.1, 八.2, 八.5. D-Robotics ghi bước sấy là 50–60 °C `[S4]` tr. 9; hai bản không thống nhất.
- **Ngưng tụ:** độ chính xác chỉ áp dụng cho môi trường không ngưng tụ `[S1]` tr. 2, chú thích [1]. D-Robotics: "Avoid using the sensor under dew condition" `[S4]` tr. 9. Điều này quan trọng trong nhà kính có độ ẩm cao **(suy luận)**.

### C.2 Từ Adafruit DHT sensor library v1.4.7 `[S5]` (DHT.cpp; số dòng theo v1.4.7)

- **Đọc quá nhanh trả về kết quả cũ:** `#define MIN_INTERVAL 2000` (dòng 28). Trong `read()`, nếu chưa đủ 2000 ms kể từ lần đọc trước thì `return _lastresult; // return last correct measurement` (dòng 239–240). Mảng `data[]` không được đọc mới, nên giá trị lặp lại y hệt.
  - Lưu ý: nếu lần trước thất bại thì `_lastresult = false`, nên trong 2 s tiếp theo vẫn trả lỗi, không phải "last correct measurement" như comment **(đọc mã nguồn)**.
- **Timeout:** `TIMEOUT` = `UINT32_MAX` (dòng 29–30). Có ba điểm báo lỗi: chờ xung thấp của start signal, chờ xung cao, và chờ từng bit. Mỗi điểm gán `_lastresult = false` (khoảng dòng 291–297, 321–322).
- **Checksum:** `data[4] == ((data[0] + data[1] + data[2] + data[3]) & 0xFF)`. Nếu sai thì `DEBUG_PRINTLN(F("DHT checksum failure!"))` và `_lastresult = false` (dòng 348–355).
- **Giá trị khi lỗi:** `readTemperature()` và `readHumidity()` khởi tạo `float f = NAN` và trả `NAN` khi `read()` thất bại (dòng 86, 153).
- **Giải mã DHT11:**
  - Độ ẩm: `f = data[0] + data[1] * 0.1` (dòng 158).
  - Nhiệt độ: `f = data[2]`; nếu `data[3] & 0x80` thì `f = -1 - f`; sau đó `f += (data[3] & 0x0f) * 0.1` (dòng 90–95).
  - So với V1.3 (−10.1 °C mã hóa 0x0A, 0x81 `[S1]` tr. 4), cách giải mã này cho −11 + 0.1 = −10.9 °C, không khớp ví dụ datasheet **(đọc mã nguồn; chưa xác minh trên chip thật)**. Lệch này không ảnh hưởng nhà kính nếu nhiệt độ luôn dương.
- **Start signal:** DHT11 dùng `delay(20); // data sheet says at least 18ms` (dòng 269).

### C.3 Từ DHTesp (thư viện ESP32/ESP8266 của beegee-tokyo) `[S21]`

- Mã lỗi: `ERROR_NONE`, `ERROR_TIMEOUT`, `ERROR_CHECKSUM` (DHTesp.h).
- `getMinimumSamplingPeriod()` trả 1000 ms cho DHT11 và 2000 ms cho DHT22 (DHTesp.h). Trong `readSensor()`, nếu gọi sớm hơn 999 ms (DHT11) thì hàm return ngay và giữ giá trị cũ. Mức tối thiểu này theo `[S4]` (1 s), khác Adafruit (2 s, theo `[S1]`).
- Khi lỗi timeout hoặc checksum, nhiệt độ và độ ẩm là `NAN` (DHTesp.cpp).
- Thư viện có comment khuyên chờ ≥1000 ms trước lần đọc DHT11 đầu tiên khi dùng auto-detect (DHTesp.cpp).

### C.4 Nghiên cứu đánh giá độc lập

- Yulizar et al. (ICSES 2022, xuất bản 2023) so sánh DHT11, DHT22, DS18B20 với chuẩn phòng thí nghiệm và trạm AWS 24 h. DHT11 có uncertainty 0.18 °C, tương quan 0.999098 (thấp nhất trong ba cảm biến), độ chính xác thực địa 97.19 % (thấp nhất) `[S22]`, theo tóm tắt trên trang của nhà xuất bản. Nghiên cứu chỉ xét nhiệt độ, không xét độ ẩm.
- **Chưa tìm được nguồn gốc (paper hoặc tài liệu chính thức) mô tả hiện tượng "giá trị bị kẹt" (stuck) do cảm biến hỏng.** Cơ chế lặp giá trị duy nhất đã xác minh là (1) thư viện trả kết quả cũ khi đọc quá nhanh `[S5]` `[S21]` và (2) giá trị luôn là của lần đo trước `[S1]`. Hiện tượng stuck do phần cứng **chưa xác minh**.

---

## Danh mục nguồn

| Mã | Nguồn |
|---|---|
| S1 | 广州奥松电子有限公司 (Aosong Guangzhou Electronics / ASAIR), *温湿度模块 DHT11 产品手册*, V1.3_20170331, 2017. Bản đọc: https://pdf.direnc.net/upload/dht11.pdf (bản do nhà phân phối host; footer ghi www.aosong.com). |
| S2 | Aosong, *Temperature and Humidity Module DHT11 Product Manual* (bản dịch tiếng Anh của V1.3, có bảng sửa đổi 2017-03-31), host bởi Akizuki Denshi: https://akizukidenshi.com/goodsaffix/DHT11_20180119.pdf |
| S3 | Aosong (Guangzhou) Electronics Co., Ltd., *Temperature and humidity module DHT11 Product Manual*, bản tiếng Anh cũ (không ghi phiên bản), bản đọc: https://openlab.citytech.cuny.edu/cet4711/files/2018/05/DHT11.pdf |
| S4 | D-Robotics UK, *DHT11 Humidity & Temperature Sensor*, 30/07/2010. Bản đọc: https://cdn.hackaday.io/files/273481170056832/Datasheet%20DHT11.pdf. Bản Mouser (chưa truy cập được): https://www.mouser.com/datasheet/2/758/DHT11-Technical-Data-Sheet-Translated-Version-1143054.pdf |
| S5 | Adafruit Industries, *DHT sensor library* v1.4.7, `DHT.cpp`/`DHT.h`, MIT license. https://github.com/adafruit/DHT-sensor-library/blob/master/DHT.cpp |
| S6 | Hampel, F. R. (1974). "The Influence Curve and Its Role in Robust Estimation." *Journal of the American Statistical Association*, 69(346), 383–393. https://doi.org/10.1080/01621459.1974.10482962 (thư mục xác minh qua Crossref; nội dung chưa xác minh) |
| S7 | Rousseeuw, P. J., & Croux, C. (1993). "Alternatives to the Median Absolute Deviation." *JASA*, 88(424), 1273–1283. https://doi.org/10.1080/01621459.1993.10476408 (thư mục xác minh qua Crossref; nội dung chưa xác minh) |
| S8 | Smith, S. W. (1997). *The Scientist and Engineer's Guide to Digital Signal Processing*, California Technical Publishing, ch. 15 "Moving Average Filters", mục 15.1–15.2. https://www.dspguide.com/ch15/1.htm, https://www.dspguide.com/ch15/2.htm |
| S9 | Smith (1997), ch. 19 "Recursive Filters", mục 19.2 "Single Pole Recursive Filters". https://www.dspguide.com/ch19/2.htm |
| S10 | Smith (1997), ch. 3 "ADC and DAC", mục 3.1 "Quantization". https://www.dspguide.com/ch3/1.htm |
| S11 | NIST/SEMATECH *e-Handbook of Statistical Methods*, mục 6.4.3.1 "Single Exponential Smoothing". https://www.itl.nist.gov/div898/handbook/pmc/section4/pmc431.htm |
| S12 | NIST/SEMATECH *e-Handbook*, mục 1.3.5.6 "Measures of Scale". https://www.itl.nist.gov/div898/handbook/eda/section3/eda356.htm |
| S13 | NIST/SEMATECH *e-Handbook*, mục 1.3.5.17 "Detection of Outliers" (modified Z-score theo Iglewicz & Hoaglin, *How to Detect and Handle Outliers*, ASQC, 1993). https://www.itl.nist.gov/div898/handbook/eda/section3/eda35h.htm |
| S14 | Pearson, R. K., Neuvo, Y., Astola, J., & Gabbouj, M. (2016). "Generalized Hampel Filters." *EURASIP Journal on Advances in Signal Processing*, 2016, article 87. https://doi.org/10.1186/s13634-016-0383-6 (open access, CC BY 4.0) |
| S15 | Davies, L., & Gather, U. (1993). "The Identification of Multiple Outliers." *JASA*, 88(423), 782–792. https://doi.org/10.1080/01621459.1993.10476339 (thư mục xác minh qua Crossref; nội dung dẫn qua S14) |
| S16 | Gallagher, N. C., & Wise, G. L. (1981). "A theoretical analysis of the properties of median filters." *IEEE Trans. Acoustics, Speech, and Signal Processing*, 29(6), 1136–1141. https://doi.org/10.1109/TASSP.1981.1163708 (thư mục xác minh qua Crossref; nội dung dẫn qua S14) |
| S17 | Tukey, J. W. (1977). *Exploratory Data Analysis*. Addison-Wesley. (chưa xác minh nội dung) |
| S19 | Kalman, R. E. (1960). "A New Approach to Linear Filtering and Prediction Problems." *Journal of Basic Engineering*, 82(1), 35–45. https://doi.org/10.1115/1.3662552 (thư mục xác minh qua Crossref; nội dung dẫn qua S20) |
| S20 | Welch, G., & Bishop, G. *An Introduction to the Kalman Filter*, TR 95-041, Dept. of Computer Science, UNC Chapel Hill, cập nhật 05/04/2004. https://techreports.cs.unc.edu/papers/95-041.pdf |
| S21 | beegee-tokyo (B. Giesecke; gốc của M. Ruys), *DHTesp* library, `DHTesp.h`/`DHTesp.cpp`. https://github.com/beegee-tokyo/DHTesp |
| S22 | Yulizar, D., Soekirno, S., Ananda, N., Prabowo, M. A., Perdana, I. F. P., & Aofany, D. (2023). "Performance Analysis Comparison of DHT11, DHT22 and DS18B20 as Temperature Measurement." *Proc. ICSES 2022*, Atlantis Press. https://doi.org/10.2991/978-94-6463-232-3_5 |

Ghi chú về phạm vi: không có link tải datasheet trực tiếp từ aosong.com (trang sản phẩm thử truy cập trả 404). Mọi bản datasheet ở trên là bản do bên thứ ba host nhưng mang nhãn và số phiên bản của nhà sản xuất hoặc người dịch.
