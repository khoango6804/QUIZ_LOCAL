# OpenQuiz Local — Hướng dẫn đầy đủ

Tài liệu này mô tả toàn bộ chức năng của ứng dụng học flashcard / trắc nghiệm chạy trên máy **localhost**, kết hợp ôn tập theo lịch **SUPERMEMO-2 (SM-2)**. Đọc lần lượt từ phần cơ bản đến nâng cao.

---

## 1. Ứng dụng là gì?

- **OpenQuiz Local** là trang web đơn giản (frontend HTML/CSS/JS + backend Flask) để:
  - Tạo **bộ thẻ** (deck), thêm **thẻ** (card).
  - Học theo **lật thẻ**, **trắc nghiệm ABCD**, hoặc **tự luận** (gõ đáp án rồi tự đánh giá).
  - **Phát âm** qua trình duyệt (Web Speech API).
  - **Lập lịch ôn** bằng thuật toán **SM-2** (lưu trong SQLite).
  - **Sinh thẻ bằng AI** (Gemini, ChatGPT/OpenAI, Groq, Grok) và **đọc PDF** lấy chữ.
  - **Export / Import JSON** để sao lưu hoặc chuyển máy.

Dữ liệu nằm cục bộ trong file **`backend/openquiz_local.db`** (SQLite).

---

## 2. Cài đặt và chạy (cơ bản)

### Yêu cầu

- Python 3.11+ (khuyến nghị).
- Cài gói: **`pip install -r requirements.txt`** (từ thư mục gốc dự án; xem thêm **README.md**).

### Khởi động server (ứng dụng web chính)

Từ thư mục `backend`:

```bash
python app.py
```

Mặc định: **`http://127.0.0.1:8000`**

Lần đầu chạy, `init_db()` sẽ tạo / cập nhật file SQLite và các cột migration nếu có. File DB nằm tại **`backend/openquiz_local.db`** (không dùng thêm `database.py` ở thư mục gốc).

### Streamlit (tuỳ chọn)

Ở thư mục gốc dự án, **`app.py`** là giao diện Streamlit; module DB được nạp từ **`backend/`** để dùng chung một file SQLite với Flask. Chạy: `streamlit run app.py`.

---

## 3. Giao diện chính — ba trang

Thanh menu trên cùng:

| Trang | Mục đích ngắn gọn |
|--------|-------------------|
| **Trang chủ** | Xem thống kê nhanh, **danh sách thẻ đến hạn ôn** (toàn hệ thống), sao lưu JSON. |
| **Thư viện** | Danh sách bộ thẻ, lọc danh mục, **học**, sửa bộ, quản lý thẻ, reset lịch, xóa bộ. |
| **Tạo bộ thẻ** | Tạo deck mới, sinh thẻ AI, nhập PDF, soạn thẻ tay, lưu vào DB. |

---

## 4. Trang chủ (chi tiết)

### Số liệu hoạt động

- **Thẻ đến hạn hôm nay**: số thẻ có `next_review_date` ≤ ngày hôm nay (theo máy chủ/local).
- **Tổng thẻ**: tất cả thẻ trong database.

### Bảng “Thẻ cần ôn”

- Chỉ hiển thị thẻ **đến hạn hôm nay hoặc quá hạn** (`next_review_date` không sau “hôm nay”).
- Mỗi dòng gồm: **tên bộ**, **mặt trước / câu hỏi** (rút gọn), **tiến độ SM-2** (n, EF, khoảng ngày, ngày ôn tiếp).
- **Học bộ**: chuyển sang **Thư viện** và mở phiên học cho bộ đó (chỉ các thẻ đến hạn trong bộ).

### Sao lưu cục bộ

- **Export JSON**: tải file backup (toàn bộ deck + card + trường lịch SM-2).
- **Import JSON**: nạp lại; có tuỳ chọn **ghi đè** toàn bộ dữ liệu hiện tại (cẩn thận).

---

## 5. Thư viện

### Thẻ bộ (deck card)

Mỗi bộ hiển thị:

- Tiêu đề, mô tả.
- Số **thẻ**, số thẻ **đến hạn**.
- Nút:
  - **Học**: chỉ lấy thẻ **đến hạn** trong bộ đó và bắt đầu phiên học (ở khối bên dưới).
  - **Sửa bộ**: modal chỉnh tiêu đề / mô tả / **danh mục** (danh mục **bắt buộc** khi lưu).
  - **Quản lý thẻ**: sửa / xóa / thêm thẻ, đổi loại flashcard ↔ MCQ.
  - **Reset ôn tập**: đưa mọi thẻ trong bộ về trạng thái lịch ban đầu (SM-2 reset: `n`, `ef`, `interval`, …).
  - **Xóa**: xóa cả bộ và toàn bộ thẻ con.

### Tìm kiếm & danh mục

- Ô tìm kiếm lọc theo tiêu đề / mô tả / danh mục.
- Nút danh mục động (gom từ các bộ đã có).

---

## 6. Phiên học (ôn thẻ)

### Điều kiện hiển thị

- Chỉ các thẻ có **`next_review_date` ≤ hôm nay** mới vào hàng đợi ôn của bộ đó.

### Chế độ học (lưu trong trình duyệt)

Trong thanh công cụ phiên học có **Chế độ**:

1. **Lật thẻ**  
   - Hiện mặt trước → **Lật thẻ** → định nghĩa, phát âm, ví dụ… → chọn **Khó / Trung bình / Dễ** để cập nhật SM-2.

2. **Trắc nghiệm ABCD**  
   - Chỉ áp dụng đầy đủ khi thẻ là kiểu **MCQ** và có đủ **3 phương án sai** (ghép với đáp án đúng thành 4 lựa chọn, xáo trộn).  
   - Nếu không đủ dữ liệu MCQ nhưng bạn vẫn chọn chế độ trắc nghiệm → giao diện **tự giảm xuống lật thẻ** (có ghi chú).

3. **Tự luận**  
   - Hiện câu hỏi / thuật ngữ, ô nhập đáp án → **Xem đáp án & đánh giá SM-2** → chọn Khó / Trung bình / Dễ.  
   - So khớp đáp án chỉ mang tính **gợi ý** (chuỗi đơn giản); việc chọn mức nhớ **trung thực** vẫn quan trọng cho SM-2.

### Âm thanh (phát âm)

- Nút **🔊 Nghe**: dùng **Web Speech API** của trình duyệt để đọc **thuật ngữ** và **phiên âm** (nếu có).  
- **Giọng đọc**: trong thanh công cụ phiên học, ô **«Giọng đọc»** liệt kê các giọng do hệ điều hành / trình duyệt cung cấp (thường có tiếng Việt, Anh, Trung… tùy máy). Chọn **«Mặc định trình duyệt»** để để trình duyệt tự chọn. Lựa chọn được **lưu trong `localStorage`** (`openquiz_tts_voice`).  
- Danh sách giọng có thể **chưa đầy đủ lần đầu** mở trang; sau sự kiện nạp giọng của trình duyệt, danh sách sẽ được làm mới.  
- Chất lượng giọng phụ thuộc **OS / trình duyệt**; không cần API server.

### Thanh tiến độ SM-2 trên màn học

Hiển thị (theo thẻ hiện tại):

- **n**: bước nhớ liên tiếp trong SM-2 sau các lần đánh giá “đạt” (`q ≥ 3`).
- **EF**: hệ số dễ (easiness), tối thiểu 1.3.
- **Khoảng**: số ngày đến lần ôn tiếp theo (sau khi vừa đánh giá).
- **Ôn tiếp**: `next_review_date`.
- **Lượt đánh giá**: `total_reviews` (mỗi lần bấm Khó/Trung bình/Dễ).
- **q cuối**: `last_quality` (0–5).

---

## 7. Thuật toán SM-2 (trung bình → nâng cao)

Ứng dụng dùng **SUPERMEMO-2** để tính:

- **EF mới** từ EF cũ và độ chất lượng ôn **q ∈ [0, 5]**.
- Nếu **q < 3**: coi như không nhớ tốt → **n = 0**, khoảng cách **1 ngày**.
- Nếu **q ≥ 3**: **n** tăng 1; khoảng cách:
  - lần đầu nhớ: **1 ngày**,
  - lần hai: **6 ngày**,
  - sau đó: **`round(khoảng_trước × EF_mới)`**.

Ánh xạ nút giao diện → **q**:

| Nút | q |
|-----|---|
| Khó | 2 |
| Trung bình | 3 |
| Dễ | 5 |

Response API **`POST /api/cards/<id>/review`** trả về các giá trị **`n`, `ef`, `interval`, `next_review_date`** (và các trường theo dõi khác) sau khi cập nhật.

Trong database, **`repetitions`** và **`easiness`** được **đồng bộ** với **`n`** và **`ef`** để tương thích backup và schema cũ.

---

## 8. Trang “Tạo bộ thẻ”

### Thông tin bộ (bắt buộc)

- **Tiêu đề** (*).
- **Danh mục / môn học** (*).
- **Mô tả**: tuỳ chọn.

### API key AI (lưu cục bộ)

- Key được lưu trong **`localStorage`** theo từng nhà cung cấp (Gemini, ChatGPT, Groq, Grok).
- Lưu khi **rời ô nhập** (blur) và sau khi **Sinh thẻ bằng AI** thành công.
- **Không** gửi lưu key lên server; chỉ dùng khi gọi backend `/api/ai/generate`.

### Sinh thẻ AI

- Chọn nhà cung cấp, dán nội dung → **Sinh thẻ bằng AI**.
- Backend có thể nhận dạng bảng từ vựng (ví dụ STT | Chữ Hán | Pinyin | Nghĩa) để giữ pinyin chính xác.

### PDF

- Upload PDF → trích text vào ô nội dung → có thể kết hợp với AI.

### Soạn thẻ tay

- **Thuật ngữ / định nghĩa** (+ các trường mở rộng: phát âm, loại từ, ví dụ, đồng nghĩa).
- **Loại thẻ**:
  - **Thuật ngữ / định nghĩa** (`flashcard`),
  - **Trắc nghiệm**: câu hỏi, đáp án đúng, **3 phương án sai** (để có đủ ABCD khi học).

### Lưu

- **Lưu bộ thẻ**: tạo deck (nếu chưa có ID).
- **Lưu các thẻ**: đảm bảo có tiêu đề + danh mục (tự tạo bộ nếu cần), validate từng dòng thẻ rồi POST lên server.

---

## 9. Cơ sở dữ liệu SQLite (nâng cao)

File: **`backend/openquiz_local.db`**

### Bảng `decks`

- `id`, `title`, `description`, `category`.

### Bảng `cards`

| Trường | Ý nghĩa |
|--------|---------|
| `deck_id` | Thuộc bộ nào |
| `term`, `definition` | Mặt trước / đáp án hoặc nghĩa |
| `pronunciation`, `word_type`, `example`, `synonyms` | Tuỳ chọn |
| `card_type` | `flashcard` hoặc `mcq` |
| `mcq_distractors` | JSON mảng 3 chuỗi (phương án sai) |
| `interval` | Khoảng ngày SM-2 hiện tại |
| `next_review_date`, `last_review_date` | Ngày ôn tiếp theo / vừa ôn |
| `n`, `ef` | Thông số SM-2 chính |
| `repetitions`, `easiness` | Đồng bộ với `n`, `ef` |
| `total_reviews`, `last_quality` | Theo dõi lượt đánh giá và q gần nhất |

Xóa bộ → CASCADE xóa thẻ (foreign key).

---

## 10. API REST — tham khảo (nâng cao)

Base URL khi chạy local: `http://127.0.0.1:8000`

| Phương thức | Đường dẫn | Mô tả |
|-------------|-----------|--------|
| GET | `/api/health` | Kiểm tra server |
| GET | `/api/dashboard` | `{ decks, cards, due_today }` |
| GET | `/api/cards/due` | Mọi thẻ đến hạn + `deck_title`, `deck_category` |
| GET | `/api/decks` | Danh sách bộ + `card_count`, `due_count` |
| POST | `/api/decks` | Tạo bộ (`title`, `category` bắt buộc) |
| PUT | `/api/decks/<id>` | Cập nhật bộ |
| DELETE | `/api/decks/<id>` | Xóa bộ |
| GET | `/api/decks/<id>/cards` | Tất cả thẻ trong bộ |
| POST | `/api/decks/<id>/cards` | Thêm danh sách thẻ |
| GET | `/api/decks/<id>/due-cards` | Thẻ đến hạn trong bộ |
| POST | `/api/decks/<id>/reset-schedule` | Reset SM-2 cả bộ |
| POST | `/api/cards/<id>/review` | Body `{ "rating": "Khó"|"Trung bình"|"Dễ" }` → trả SM-2 mới |
| PUT | `/api/cards/<id>` | Sửa thẻ |
| DELETE | `/api/cards/<id>` | Xóa thẻ |
| POST | `/api/ai/generate` | `{ provider, apiKey, content }` |
| POST | `/api/pdf/extract` | Form-data `file` |
| GET | `/api/backup/export` | File JSON |
| POST | `/api/backup/import` | `{ data, replaceExisting }` |

---

## 11. Bảo mật & lưu ý

- **API key AI**: chỉ trong `localStorage` trình duyệt; không nhập trên máy dùng chung nếu ngại lộ key.
- **SQLite**: copy file `.db` là có toàn bộ nội dung học — giữ file backup ở nơi an toàn.
- Import **ghi đè** có thể xóa sạch dữ liệu cũ.

---

## 12. Khắc phục sự cố nhanh

| Hiện tượng | Gợi ý |
|------------|--------|
| Không có thẻ đến hạn | Đã ôn xong trong ngày hoặc `next_review_date` nằm trong tương lai. |
| Trắc nghiệm không hiện | Thẻ phải `mcq` và đủ 3 phương án sai; không thì dùng lật thẻ. |
| Không nghe được | Kiểm tra quyền âm thanh trình duyệt; thử Chrome/Edge. |
| Lỗi AI | Kiểm tra key, provider, quota; thử nội dung ngắn hơn. |

---

*Tài liệu phản ánh chức năng tại thời điểm viết; khi code thay đổi, nên cập nhật file này cho đồng bộ.*
