# OpenQuiz Local

Ứng dụng học flashcard / trắc nghiệm chạy trên máy, lưu SQLite và ôn tập theo **SM-2**.

## Chạy ứng dụng chính (Flask + web UI)

```bash
cd backend
python app.py
```

Mở trình duyệt: **http://127.0.0.1:8000**

Cơ sở dữ liệu: `backend/openquiz_local.db`

## Tài liệu đầy đủ

Xem **[HUONG-DAN.md](./HUONG-DAN.md)** (chức năng từ cơ bản đến nâng cao, API, SM-2).

## Giao diện Streamlit (tuỳ chọn)

File **`app.py`** ở thư mục gốc dùng **chung database** với backend (`backend/database.py`). Chạy:

```bash
pip install streamlit
streamlit run app.py
```

Luồng chính được khuyến nghị vẫn là Flask ở trên.

## Cài phụ thuộc Python

```bash
pip install -r requirements.txt
```
