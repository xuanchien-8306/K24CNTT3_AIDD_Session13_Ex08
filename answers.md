# S13 Bài 08 – Hai nhóm cùng đến một phòng

## 1. Kết quả kiểm tra và chạy test ban đầu

- Đã đọc `docs/incident.md`, `server/index.js`, `server/db.js`, `scripts/find-overlaps.js` và bộ test hiện có.
- Chạy `npm test` ban đầu trước khi sửa code: **27/27 test PASS** (3 suite: `Booking API` 14, `date helpers` 7, `Booking API safety` 6). Log tại `evidence/01-baseline-tests.txt`.

## 2. Tái hiện sự cố và bảng so sánh thứ tự đặt lịch

### Tình huống 1 – Theo đúng lời kể trong `docs/incident.md`
1. Anh Minh đặt lịch lẻ Phòng Sen (`roomId: 1`), ngày `2027-03-29`, `09:00–10:00` → HTTP `201 {"ok":true}` (booking `#4`).
2. Chị Hà đặt lịch lặp hằng tuần 3 tuần bắt đầu từ `2027-03-22`, Phòng Sen (`roomId: 1`), `09:00–10:00` (`repeatWeekly: true, weeks: 3`) → HTTP `201` (tạo luôn 3 buổi `2027-03-22`, `2027-03-29`, `2027-04-05` — booking `#5`, `#6`, `#7`, **không hề hỏi xác nhận**).
3. Chạy `node scripts/find-overlaps.js`: phát hiện **1 cặp lịch trùng**:
   - `firstId: 4`, `secondId: 6`, `roomId: 1` (Phòng Sen), `date: '2027-03-29'`, `firstSlot: '09:00-10:00'`, `secondSlot: '09:00-10:00'`.

### Tình huống 2 – Đảo thứ tự (lịch lặp trước, lịch lẻ sau)
1. Chị Hà đặt lịch lặp hằng tuần 3 tuần từ `2027-03-22`, Phòng Sen, `09:00–10:00` → HTTP `201`.
2. Anh Minh đặt lịch lẻ ngày `2027-03-29`, Phòng Sen, `09:00–10:00` → HTTP `409 {"error":"Phòng đã có người đặt trong giờ này"}`.

### Bảng so sánh

| Thử nghiệm | Thứ tự đặt lịch | Kết quả thực tế | Kết luận |
|---|---|---|---|
| 1 | Theo đúng lời kể trong incident (lịch lẻ ngày 29/03 trước, lịch lặp từ 22/03 sau) | Lịch lặp trả `201` cho cả 3 tuần mà không hỏi xác nhận; `find-overlaps.js` báo `1 overlapping pair(s)` ngày `2027-03-29` (`#4` và `#6`, `09:00-10:00`, Phòng Sen) | Hệ thống không kiểm tra xung đột cho các tuần sau của lịch lặp |
| 2 | Lịch lặp trước (từ 22/03), lịch lẻ sau (29/03) | Lịch lẻ bị chặn với HTTP `409 {"error":"Phòng đã có người đặt trong giờ này"}`, không tạo trùng lịch | Nhánh đặt lịch lẻ kiểm tra đúng ngày được đặt; lỗi chỉ nằm ở nhánh đặt lịch lặp |

## 3. Test RED và nguyên nhân lỗi

Đã tạo `tests/recurring-overlap.api.test.js` với 4 test (chạy trước khi sửa code — log tại `evidence/05-red-tests.txt`):

- **Kết quả chạy RED:** **31 test — 28 pass, 3 fail**.
- **3 test thất bại:**
  1. `detects conflict on a later week when single booking exists first, asks confirmation, and preserves existing booking` — Mong muốn HTTP `409` kèm `partialConflict: true`, thực tế nhận HTTP `201`.
  2. `detects partial time overlap on a later week of a recurring booking` — Mong muốn HTTP `409` kèm `partialConflict: true`, thực tế nhận HTTP `201`.
  3. `reports partialConflict when only the first week is occupied and later weeks are free` — Mong muốn `partialConflict: true` với `conflictDates: ['2027-06-07']`, `availableDates: ['2027-06-14', '2027-06-21']`, thực tế nhận `partialConflict: undefined` (báo sai tất cả các tuần đều trùng).
- **Test thứ 4** (`rejects single booking when recurring booking was created first (reversed order)`) PASS đúng như kết quả thử nghiệm đảo thứ tự.
- **Nguyên nhân gốc rễ:** Tại `server/index.js` dòng 155, trong vòng lặp kiểm tra xung đột từng tuần của lịch lặp:
  ```js
  for (const candidateDate of candidateDates) {
    if (clashStmt.get(roomId, date, endTime, startTime)) {
  ```
  Code đã truyền nhầm biến `date` (ngày của tuần đầu tiên) thay vì `candidateDate` (ngày thực tế của từng tuần). Hệ quả là mọi tuần lặp đều bị kiểm tra dựa trên trạng thái phòng của riêng tuần đầu tiên.

## 4. Giải pháp đã sửa

Trong `server/index.js` dòng 155, sửa tham số ngày truyền vào `clashStmt.get` từ `date` thành `candidateDate`:

```js
for (const candidateDate of candidateDates) {
  if (clashStmt.get(roomId, candidateDate, endTime, startTime)) {
    conflictDates.push(candidateDate);
  } else {
    availableDates.push(candidateDate);
  }
}
```

Nhờ đó:
- Mỗi tuần trong chuỗi lặp được kiểm tra xung đột theo đúng ngày thực tế (`candidateDate`).
- Nếu chỉ một số tuần bị trùng và người dùng chưa xác nhận (`skipConflicts = false`), API trả HTTP `409` với `partialConflict: true`, danh sách `conflictDates` và `availableDates`, không tạo lịch nào và không làm thay đổi lịch đã có.
- Chỉ khi người dùng xác nhận (`skipConflicts = true`), hệ thống mới đặt các tuần còn trống (`availableDates`).

## 5. Kết quả test GREEN và kiểm chứng lại hai tình huống

- Chạy `npm test` sau khi sửa: **31/31 test PASS** (0 fail — 27 test cũ + 4 test mới). Log tại `evidence/06-green-tests.txt`.
- Kiểm chứng lại hai tình huống sau sửa (log tại `evidence/07-verify-scenarios-after-fix.txt`):
  - **Tình huống 1 (lịch lẻ trước, lịch lặp sau):** Bước đặt lịch lặp trả `409` với `partialConflict: true`, `conflictDates: ["2027-03-29"]`, `availableDates: ["2027-03-22", "2027-04-05"]`. Sau khi xác nhận `skipConflicts: true`, chỉ đặt 2 ngày trống `2027-03-22` và `2027-04-05`, lịch ngày `2027-03-29` của anh Minh được giữ nguyên.
  - **Tình huống 2 (lịch lặp trước, lịch lẻ sau):** Lịch lẻ ngày `2027-03-29` bị chặn với HTTP `409 {"error":"Phòng đã có người đặt trong giờ này"}`.

## 6. Kết quả `node scripts/find-overlaps.js` trước và sau sửa

- **Trước sửa (`evidence/03-find-overlaps-before.txt`):** `1 overlapping pair(s)` — cặp `#4` và `#6`, Phòng Sen (`roomId: 1`), ngày `2027-03-29`, `09:00-10:00`.
- **Sau sửa (`evidence/08-find-overlaps-after.txt`):** vẫn còn nguyên `1 overlapping pair(s)` — cặp `#4` và `#6`, Phòng Sen (`roomId: 1`), ngày `2027-03-29`, `09:00-10:00` (không tự ý xóa hay chỉnh sửa dữ liệu cũ).

## 7. Lưu ý dành cho nhân viên lễ tân về dữ liệu lịch trùng đã tồn tại

1. **Bản sửa có tự làm mất các cặp lịch trùng đã tồn tại trước đó không?**
   Không. Bản sửa chỉ ngăn chặn việc tạo ra các cặp lịch trùng mới từ thời điểm này trở đi; các lịch đã được lưu trong cơ sở dữ liệu trước khi sửa (cụ thể là cặp lịch `#4` của anh Minh và `#6` của chị Hà tại Phòng Sen lúc `09:00–10:00` ngày `29/03/2027`) vẫn được giữ nguyên.
2. **Những cặp lịch trùng cũ còn tồn tại cần được xử lý thế nào?**
   Cần rà soát danh sách từ `node scripts/find-overlaps.js` và xử lý thủ công cùng người đặt: thống nhất chuyển một trong hai nhóm sang phòng trống khác (ví dụ Phòng Trúc hoặc Phòng Mai) hoặc đổi sang khung giờ khác, sau đó hủy/đổi giờ lịch tương ứng trên hệ thống theo đúng thỏa thuận.
3. **Nhân viên lễ tân cần kiểm tra và liên hệ những người đặt lịch ra sao?**
   Kiểm tra chi tiết hai lịch bị trùng (`#4` – anh Minh, `Họp nhóm Minh`; `#6` – chị Hà, `Họp tuần Hà` ngày `29/03/2027` `09:00–10:00` tại Phòng Sen), kiểm tra sức chứa và phòng trống cùng khung giờ ngày `29/03/2027`, rồi chủ động liên hệ cả anh Minh và chị Hà để thông báo sự cố trùng phòng trước ngày họp và chốt phương án đổi phòng/đổi giờ cho một bên.
4. **Vì sao không được tự động xóa một lịch cũ?**
   Vì hệ thống không thể tự biết cuộc họp nào ưu tiên hơn, có khách bên ngoài hay không, hay nhóm nào thuận tiện đổi phòng/đổi giờ hơn. Tự động xóa sẽ làm mất dữ liệu đặt lịch của người dùng mà họ không biết, gây lỡ cuộc họp và mất tin cậy vào hệ thống.
