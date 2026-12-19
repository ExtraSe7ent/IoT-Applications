# Chọn cách kiểm tra và lọc nhiễu số đo DHT11

Ngày: 2026-12-18. Trạng thái: **đã chốt** (2026-12-18), các con số đánh dấu *(chỉnh ở P0)* sẽ được xác nhận lại bằng dữ liệu mới đo trên bo.

Nguồn gốc (datasheet, bài báo, mã thư viện) nằm ở [`dht11-va-bo-loc-nguon.md`](dht11-va-bo-loc-nguon.md), mã `[Sx]` bên dưới trỏ về đó. Thử nghiệm số chạy lại được bằng:

```bash
cd Plan/research/filter-study && python3 study.py old-db-readings.csv
```

Kết quả đầy đủ: [`filter-study/ket-qua.txt`](filter-study/ket-qua.txt).

## 1. Kết luận

Chia làm **hai việc tách biệt**: mỗi việc dùng công cụ hợp với nó.

1. **Phát hiện số đo sai** (gắn nhãn, không sửa): kiểm tra dải đo của datasheet, rồi so với **trung vị 5 mẫu tốt gần nhất**, ngưỡng = max(3 × 1,4826 × MAD, **sàn**), sàn = 4 %RH và 3 °C *(chỉnh ở P0)*. Nếu **2 mẫu liên tiếp cùng lệch và gần nhau** (≤ nửa sàn) thì đó là thay đổi thật, chấp nhận mức mới.
2. **Làm mượt** những mẫu đã được nhận là tốt: **trung bình trượt 5 mẫu** (cửa sổ 25 s ở chu kỳ 5 s).

Đây là thay đổi so với đề xuất ở vòng 9 (trung vị 5 mẫu làm bộ lọc): thử nghiệm cho thấy khi việc bắt số đo sai đã có bước 1 lo, trung vị không còn lợi thế mà lại kém chính xác hơn (mục 4).

## 2. Dữ liệu thật nói gì

CSDL của bản cũ có 1489 số đo, nhưng **phần lớn là dữ liệu giả lập**: bảng sự kiện ghi `simulator booted` cho các phiên trước 14:44 ngày 2026-12-01. Bộ giả lập (`Old/dashboard/tools/simulator.js`) gắn nhãn `source: 'uno'` giống hệt số đo thật. Khi trích ra, file [`old-db-readings.csv`](filter-study/old-db-readings.csv) có thêm cột `is_simulated` để tách hai loại.

Số đo thật (phiên `79b3f79f`, khoảng 18 phút, 430 mẫu mỗi 2 s):

| | Nhiệt độ | Độ ẩm |
|---|---|---|
| Dải giá trị | 25,0 °C suốt 18 phút | 64–66 %RH |
| Bước thay đổi | 0 | ±1 %RH, 14 % số lần đọc |
| Lỗi đọc | 0 | 0 |

Hệ quả:
- **Giá trị trong CSDL cũ luôn là số nguyên** (độ phân giải 1 đơn vị, đúng bản datasheet D-Robotics `[S4]`). Chip có thể là đời cũ; xác nhận ở P0 bằng cách in byte thập phân `data[3]` trên Uno.
- **Cập nhật P0 (2026-12-18):** trên bo thật, Uno báo nhiệt độ **có phần lẻ 0,1 °C** (24,2; 24,3; 24,4) còn độ ẩm vẫn là số nguyên. Vậy số nguyên trong CSDL cũ nhiều khả năng do firmware cũ làm tròn, và chip này có phần lẻ nhiệt độ như bản datasheet `[S1]`. Dải đo hợp lệ đã đổi theo (mục 3).
- "Nhiễu" thật chủ yếu là **nhảy qua lại giữa hai mức liền kề** (64↔65), không phải nhiễu lớn.
- **Không thể dùng "giá trị đứng yên lâu" làm dấu hiệu cảm biến kẹt**: nhiệt độ thật đứng yên 18 phút. Hệ chỉ hiển thị thông tin "không đổi trong X phút", không gắn nhãn lỗi.

## 3. Bước 1: phát hiện số đo sai

### Vì sao cần, theo nguồn
- Nhà sản xuất ghi rõ nguồn điện dao động làm số đo nhiệt độ nhảy `[S1]` mục 六.4.
- Thư viện Adafruit trả `NAN` khi timeout hoặc sai checksum `[S5]`. Lỗi kiểu này đã thành `MISSING` ở bước trước.
- Bước nhảy thật có thể rất nhanh: thời gian đáp ứng độ ẩm dưới 6 s `[S1]`, nên ở chu kỳ 5 s một thay đổi thật có thể hiện ra gần hết chỉ trong **một** mẫu. Vì vậy **không thể chỉ dựa vào độ lớn bước nhảy** để phân biệt lỗi với thay đổi thật.

### Các phương án đã thử
Thử nghiệm dùng dữ liệu thật, lấy lại theo chu kỳ 5 s (211 mẫu):
- Cài thêm lỗi trong dải đo với tỉ lệ 3 %, mỗi lần lỗi kéo dài 1–2 mẫu, lặp 300 lượt.
- Mô phỏng 3 thay đổi thật: phun sương +15 %RH (τ 8 s), +25 %RH (τ 6 s), và giảm 20 %RH (τ 10 s).

| Phương án | Báo nhầm trên dữ liệu thật | Bắt được lỗi | Bị chặn khi có thay đổi thật |
|---|---|---|---|
| Lệch > 10 %RH so với mẫu tốt trước (đề xuất cũ trong hợp đồng) | 0 | 80,7 % | **295 s, tức chặn mãi** với +25 %RH |
| Hampel k=3 (chuẩn `[S14]`) | **123/211** | 100 % | chặn mãi |
| Hampel + sàn 4 %RH | 0 | 100 % | chặn mãi |
| **Hampel + sàn 4 %RH + xác nhận 2 mẫu** | **0** | **97,3 %** | **10–15 s** |

Giải thích:
- **Hampel nguyên bản hỏng trên số nguyên**: khi phần lớn cửa sổ có cùng một giá trị thì MAD = 0, ngưỡng = 0, và mọi thay đổi 1 %RH đều bị coi là lỗi. Pearson và cộng sự chỉ ra đúng hiện tượng này `[S14]` mục 3. Vì vậy cần có **sàn**.
- **Có sàn nhưng không có xác nhận** thì hệ "khóa cứng": sau một thay đổi thật, mọi mẫu mới đều lệch xa trung vị cũ nên bị loại mãi, và luật tự động mất dữ liệu. Ngưỡng cố định trong hợp đồng cũ cũng mắc lỗi này.
- **Xác nhận 2 mẫu** phân biệt hai trường hợp: lỗi thường chỉ là 1 mẫu rồi trở lại, còn thay đổi thật thì giữ nguyên. Cái giá là 2,7 % lỗi kéo dài 2 mẫu có giá trị giống nhau sẽ lọt qua. Bước 2 làm nhỏ phần lọt này (mục 4, cột "lỗi lọt").
- **Sàn 4 %RH** lấy từ: dao động thật ±1 + độ lặp lại ±1 `[S1]`/`[S4]` + trễ ±1 `[S4]`, cộng thêm biên an toàn. **Sàn 3 °C** cho nhiệt độ: độ lặp lại ±1 °C và bước 1 °C. Chưa có dữ liệu nhiệt độ biến thiên thật để thử, nên con số này sẽ chỉnh ở P0.

**Sau khi nhận mức mới thì giữ hay xóa lịch sử cũ?** (thử thêm 2026-12-19, `filter-study/level_shift_check.py`) Xóa lịch sử cũ bớt được 1 mẫu thật bị loại mỗi lần thay đổi (3,2 → 2,2 mẫu với +15 %RH), nhưng bắt đầu loại nhầm mẫu tốt (0 → 0,17 mẫu mỗi lượt 18 phút) vì một lỗi kéo dài 2 mẫu đủ để xóa lịch sử đúng. Vì vậy **giữ lịch sử cũ**.

### Dải đo hợp lệ
Hai bản datasheet khác nhau: 0–50 °C, 20–90 %RH `[S4]` và −20–60 °C, 5–95 %RH `[S1]`. Chip trên bo có phần lẻ nhiệt độ, khớp `[S1]`, nên dùng **−20–60 °C và 5–95 %RH** (vòng 12, 2026-12-19; thay cho dải hẹp chọn lúc đầu). Ngày 2026-12-19 đã xem cảm biến: module phổ thông không rõ hãng, chỉ in "V128", nên không xác nhận được bằng datasheet; vẫn giữ dải này. Ngoài dải này cảm biến không còn được hiệu chuẩn, nên gắn nhãn `SUSPECT` nhưng vẫn lưu giá trị gốc.

## 4. Bước 2: làm mượt

Đầu vào chỉ gồm mẫu đã qua bước 1.

| Bộ lọc | Số lần con số hiển thị đổi / giờ | Trễ t90 khi phun sương | Sai số khi đứng yên (RMSE) | Lỗi 3 %RH lọt qua bước 1 lệch tối đa | Đầu ra |
|---|---|---|---|---|---|
| Không lọc | 89 | 10 s | 0,52 | 3,0 | số nguyên |
| **Trung bình trượt 5** | **34** | 25 s | **0,23** | **0,6** | liên tục |
| EMA α=0,3 | 41 | 35 s | 0,21 | 0,9 | liên tục |
| Trung vị 5 | 34 | **20 s** | 0,48 | 1,0 | số nguyên |
| Kalman 1-D | 20 | 50–55 s | 0,17 | 0,65 | liên tục |

*(Hai cột "đổi số/giờ" và "lỗi lọt" đo trên dữ liệu thật, các cột còn lại trên mô phỏng; tất cả đều có trong `ket-qua.txt`.)*

**Chọn trung bình trượt 5 mẫu** vì nó cân bằng nhất:
- **Giảm con số nhảy qua lại gần 3 lần** (89 → 34 lần/giờ), bằng trung vị.
- **Chính xác hơn gấp đôi khi đứng yên** (0,23 so với 0,48). Khi số đo nhảy giữa 64 và 65, trung bình 5 mẫu cho ra 64,4, gần giá trị thật hơn. Trung vị luôn trả về đúng một số nguyên đã đo, nên không lấy lại được phần lẻ này `[S14]`. Lưu ý: điều này chỉ đúng khi tín hiệu có dao động qua lại như dữ liệu thật; nếu tín hiệu đứng yên tuyệt đối thì trung bình cũng không giúp gì `[S8]`.
- **Lỗi lọt qua bước 1 bị chia nhỏ** còn 1/5.
- Trễ thêm khoảng 15 s. Con số này nhỏ so với chính cảm biến (đáp ứng 6–15 s `[S4]`) và so với luật độ ẩm vốn đã có dải trễ vài %RH.
- **Đúng bài TH02** (trung bình trượt 5 mẫu), dễ giải thích khi bảo vệ.

Các bộ lọc bị loại:
- **Trung vị**: lợi thế của nó là loại xung `[S14]`, nhưng bước 1 đã làm việc đó. Còn lại thì nó kém chính xác hơn và lệch nhiều nhất khi có thay đổi thật (RMSE 2,2).
- **EMA**: trễ hơn mà không chính xác hơn.
- **Kalman 1-D**: ở trạng thái ổn định nó tương đương EMA `[S20]`. Nó trễ gần gấp đôi và phải chọn thêm hai tham số Q, R mà ta không có cơ sở để đặt.

## 5. Những gì cần làm ở P0
- ✅ Phần lẻ nhiệt độ: **có** (0,1 °C). Tạm dùng dải đo của `[S1]`; còn phải xem chữ in trên cảm biến.
- ⬜ Ghi ít nhất 30 phút dữ liệu mới để chỉnh sàn nhiệt độ. Mới có 110 s (`p0-data/`).
- ✅ Thử "một lần phun bơm": **bơm chạy 100 % trong 33 s không làm độ ẩm đổi** (59 % trước, trong, sau). Nước bơm không tới cảm biến, nên các kịch bản "phun sương" ở mục 3–4 chỉ là phép thử cho thay đổi thật nói chung, không phải tác dụng của bơm.
- ✅ Chu kỳ đọc: Uno in một dòng khoảng 2,4 s một lần, không nhanh hơn giới hạn 2 s của `[S1]`. Vì vậy chu kỳ gửi nhỏ nhất là 5 s: gửi nhanh hơn thì một mẫu bị gửi hai lần, và một gai sẽ tự "xác nhận" chính nó.
- Đối chiếu với nhiệt ẩm kế mượn ở lab để đặt hệ số hiệu chỉnh.

## 6. Hiển thị
Số lớn trên web: độ ẩm làm tròn số nguyên, nhiệt độ 1 chữ số lẻ (cảm biến chỉ chính xác ±5 %RH và ±2 °C `[S1]`). Biểu đồ vẽ Giá trị đã lọc liên tục, có nút xem số đo gốc.

## 7. Giới hạn của kết luận
- Dữ liệu thật mới có 18 phút, nhiệt độ không đổi; các lỗi và các lần phun sương là mô phỏng do ta tự đặt. Kết luận cần kiểm lại với dữ liệu P0.
- Bộ phát hiện là phương pháp chuẩn (Hampel / modified Z-score `[S13]` `[S14]`) cộng hai sửa đổi của nhóm (sàn, xác nhận 2 mẫu); hai sửa đổi này được chứng minh bằng thử nghiệm ở mục 3, không phải lấy từ tài liệu.

