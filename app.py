import json
import sys
from pathlib import Path
from typing import Any, Dict, List

import google.generativeai as genai
import streamlit as st
from PyPDF2 import PdfReader
from openai import OpenAI

_BACKEND = Path(__file__).resolve().parent / "backend"
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

from database import (
    add_cards_to_deck,
    create_deck,
    get_due_cards_count,
    get_due_cards_for_deck,
    get_stats,
    init_db,
    list_decks,
    update_card_review,
)


st.set_page_config(page_title="OpenQuiz Local", page_icon="🧠", layout="wide")

AI_PROMPT = (
    "Trích xuất các từ vựng quan trọng từ văn bản sau và định dạng thành JSON list. "
    "Mỗi object gồm: term, definition (tiếng Việt), pronunciation (IPA), word_type, "
    "example (song ngữ), synonyms. Chỉ trả về JSON."
)

CARD_FIELDS = ["term", "definition", "pronunciation", "word_type", "example", "synonyms"]
PROVIDERS = ["Gemini", "ChatGPT", "Grok"]


def inject_styles() -> None:
    st.markdown(
        """
        <style>
        #MainMenu, footer, header {visibility: hidden;}
        .block-container {padding-top: 1.2rem; padding-bottom: 2rem; max-width: 1180px;}
        .stApp {background: #f4f5f7;}
        [data-testid="stAppViewContainer"] {background: #f4f5f7;}
            [data-testid="stAppViewContainer"] .main {background: #f4f5f7;}
            [data-testid="stAppViewContainer"] .main * {color: #111827;}
        [data-testid="stAppViewContainer"] .main .stCaption {color: #6b7280 !important;}
        [data-testid="stAppViewContainer"] .main .stAlert * {color: inherit !important;}

        [data-testid="stSidebar"] {
            background: #111317;
            border-right: 1px solid #22252c;
        }
        [data-testid="stSidebar"] * {color: #f3f4f6 !important;}
        [data-testid="stSidebar"] .stRadio > div {background: #191d23; border-radius: 12px; padding: 0.45rem;}

        .oq-navbar {
            background: #ffffff;
            border: 1px solid #e6e8ed;
            border-radius: 14px;
            padding: 12px 16px;
            margin-bottom: 14px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            box-shadow: 0 1px 2px rgba(16, 24, 40, 0.04);
        }
        .oq-brand {font-weight: 700; font-size: 20px; color: #111827;}
        .oq-sub {font-size: 13px; color: #6b7280;}
        .oq-chip {
            background: #f3f4f6;
            color: #111827;
            border-radius: 999px;
            padding: 5px 10px;
            font-size: 12px;
            border: 1px solid #e5e7eb;
        }
        .oq-panel {
            background: #ffffff;
            border: 1px solid #e8eaf0;
            border-radius: 14px;
            padding: 18px;
            margin-bottom: 12px;
            box-shadow: 0 1px 2px rgba(16, 24, 40, 0.04);
        }
        .oq-title {font-size: 20px; font-weight: 700; color: #111827; margin-bottom: 4px;}
        .oq-caption {font-size: 13px; color: #6b7280;}

        [data-testid="metric-container"] {
            background: #ffffff;
            border: 1px solid #e8eaf0;
            border-radius: 14px;
            padding: 14px 16px;
            box-shadow: 0 1px 2px rgba(16, 24, 40, 0.04);
        }
        [data-testid="metric-container"] label {color: #6b7280 !important;}
        [data-testid="metric-container"] [data-testid="stMetricValue"] {color: #111827;}

        .stButton > button {
            border-radius: 10px;
            border: 1px solid #111827;
            background: #111827;
            color: #ffffff;
            font-weight: 600;
            min-height: 40px;
        }
        .stButton > button:hover {background: #1f2937; border-color: #1f2937;}
        .stButton > button p {color: #ffffff !important;}

        .stTextInput input, .stTextArea textarea, .stSelectbox div[data-baseweb="select"] > div,
        .stNumberInput input {
            border-radius: 10px !important;
            border-color: #dde1e8 !important;
            background: #ffffff !important;
            color: #111827 !important;
        }
        .stTextInput label, .stTextArea label, .stSelectbox label, .stNumberInput label {
            color: #111827 !important;
            font-weight: 600;
        }

        .stTabs [role="tablist"] {gap: 6px;}
        .stTabs [role="tab"] {
            border-radius: 10px;
            border: 1px solid #e5e7eb;
            background: #ffffff;
            padding: 6px 14px;
        }
        .stTabs [role="tab"] p {color: #111827 !important;}
        .stTabs [aria-selected="true"] {
            background: #111827 !important;
            color: #ffffff !important;
            border-color: #111827 !important;
        }
        .stTabs [aria-selected="true"] p {color: #ffffff !important;}
        </style>
        """,
        unsafe_allow_html=True,
    )


def render_topbar() -> None:
    st.markdown(
        """
        <div class="oq-navbar">
            <div>
                <div class="oq-brand">OpenQuiz Local</div>
                <div class="oq-sub">Flashcards + AI + Smart Review (không Premium)</div>
            </div>
            <div class="oq-chip">Local SQLite</div>
        </div>
        """,
        unsafe_allow_html=True,
    )


def init_state() -> None:
    if "selected_deck_id" not in st.session_state:
        st.session_state.selected_deck_id = None
    if "study_index" not in st.session_state:
        st.session_state.study_index = 0
    if "show_answer" not in st.session_state:
        st.session_state.show_answer = False
    if "draft_cards" not in st.session_state:
        st.session_state.draft_cards = [
            {field: "" for field in CARD_FIELDS},
            {field: "" for field in CARD_FIELDS},
        ]


def extract_text_from_pdf(uploaded_file: Any) -> str:
    try:
        reader = PdfReader(uploaded_file)
        content = [page.extract_text() or "" for page in reader.pages]
        return "\n".join(content).strip()
    except Exception as exc:
        raise ValueError(f"Không đọc được PDF: {exc}") from exc


def strip_code_fence(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.replace("```json", "").replace("```", "").strip()
    return cleaned


def parse_ai_cards(raw_text: str) -> List[Dict[str, str]]:
    try:
        data = json.loads(strip_code_fence(raw_text))
    except Exception as exc:
        raise ValueError("Model không trả về JSON hợp lệ.") from exc

    if not isinstance(data, list):
        raise ValueError("JSON AI trả về phải là list.")

    cards: List[Dict[str, str]] = []
    for item in data:
        if not isinstance(item, dict):
            continue
        card = {field: str(item.get(field, "")).strip() for field in CARD_FIELDS}
        if card["term"] and card["definition"]:
            cards.append(card)

    if not cards:
        raise ValueError("Không tạo được thẻ hợp lệ từ dữ liệu AI.")
    return cards


def generate_cards_with_ai(provider: str, api_key: str, content: str) -> List[Dict[str, str]]:
    if not api_key.strip():
        raise ValueError(f"Vui lòng nhập API Key cho {provider}.")
    if not content.strip():
        raise ValueError("Nội dung đầu vào đang trống.")

    prompt = f"{AI_PROMPT}\n\nNội dung:\n{content[:12000]}\n\nChỉ trả về JSON hợp lệ."

    try:
        raw = ""
        if provider == "Gemini":
            genai.configure(api_key=api_key.strip())
            model = genai.GenerativeModel("gemini-1.5-flash")
            response = model.generate_content(prompt)
            raw = response.text.strip() if response and response.text else ""
        elif provider == "ChatGPT":
            client = OpenAI(api_key=api_key.strip())
            response = client.responses.create(
                model="gpt-4.1-mini",
                input=prompt,
                temperature=0.2,
            )
            raw = response.output_text.strip() if response and response.output_text else ""
        elif provider == "Grok":
            client = OpenAI(api_key=api_key.strip(), base_url="https://api.x.ai/v1")
            response = client.responses.create(
                model="grok-2-latest",
                input=prompt,
                temperature=0.2,
            )
            raw = response.output_text.strip() if response and response.output_text else ""
        else:
            raise ValueError("Nhà cung cấp AI không hợp lệ.")

        if not raw:
            raise ValueError(f"{provider} trả về rỗng.")
        return parse_ai_cards(raw)
    except Exception as exc:
        raise ValueError(f"Lỗi khi gọi API {provider}. Hãy kiểm tra API key/hạn mức.") from exc


def render_home() -> None:
    stats = get_stats()
    due_cards = get_due_cards_count()

    st.markdown(
        """
        <div class="oq-panel">
            <div class="oq-title">Dashboard</div>
            <div class="oq-caption">Theo dõi tổng quan bộ thẻ và lịch ôn tập hôm nay.</div>
        </div>
        """,
        unsafe_allow_html=True,
    )

    c1, c2, c3 = st.columns(3)
    c1.metric("Tổng bộ thẻ", stats["decks"])
    c2.metric("Tổng flashcards", stats["cards"])
    c3.metric("Thẻ cần ôn hôm nay", due_cards)

    st.subheader("Gợi ý hôm nay")
    if due_cards > 0:
        st.info("Bạn có thẻ đến hạn. Vào Thư viện và chọn bộ thẻ để ôn tập.")
    else:
        st.success("Tuyệt! Hôm nay chưa có thẻ đến hạn.")


def render_create_deck(provider: str, api_key: str) -> None:
    st.markdown(
        """
        <div class="oq-panel">
            <div class="oq-title">Tạo bộ thẻ mới</div>
            <div class="oq-caption">Tạo thủ công hoặc tự động bằng AI, sau đó lưu vào SQLite local.</div>
        </div>
        """,
        unsafe_allow_html=True,
    )

    with st.form("deck_info"):
        title = st.text_input("Tiêu đề bộ thẻ")
        description = st.text_area("Mô tả")
        category = st.text_input("Danh mục", placeholder="IELTS, TOEIC, Công việc...")
        submit_deck = st.form_submit_button("Lưu bộ thẻ")

    if submit_deck:
        if not title.strip():
            st.error("Tiêu đề không được để trống.")
        else:
            new_id = create_deck(title=title.strip(), description=description.strip(), category=category.strip())
            st.session_state.selected_deck_id = new_id
            st.success("Đã tạo bộ thẻ. Tiếp theo hãy thêm card bên dưới.")

    st.markdown("---")
    st.subheader("Tạo thẻ bằng AI")
    tab_text, tab_pdf = st.tabs(["Nhập văn bản", "Upload PDF"])
    source_text = ""

    with tab_text:
        source_text = st.text_area("Dán nội dung", height=180, placeholder="Dán đoạn văn để AI trích xuất từ vựng...")
    with tab_pdf:
        uploaded_file = st.file_uploader("Chọn file PDF", type=["pdf"])
        if uploaded_file is not None:
            try:
                pdf_text = extract_text_from_pdf(uploaded_file)
                source_text = pdf_text or source_text
                st.success("Đã đọc PDF.")
                st.text_area("Xem trước", pdf_text[:2000], height=160)
            except ValueError as err:
                st.error(str(err))

    if st.button("Sinh thẻ bằng AI", type="primary", use_container_width=True):
        with st.spinner(f"Đang tạo thẻ bằng {provider}..."):
            try:
                st.session_state.draft_cards = generate_cards_with_ai(
                    provider=provider, api_key=api_key, content=source_text
                )
                st.success("Đã sinh thẻ, bạn có thể chỉnh sửa trước khi lưu.")
            except ValueError as err:
                st.error(str(err))

    st.markdown("---")
    st.subheader("Tạo thủ công / chỉnh sửa thẻ")
    edited = st.data_editor(
        st.session_state.draft_cards,
        num_rows="dynamic",
        use_container_width=True,
        hide_index=True,
        key="cards_editor",
    )

    save_col, clear_col = st.columns(2)
    with save_col:
        if st.button("Lưu các thẻ vào bộ đã chọn", use_container_width=True):
            deck_id = st.session_state.selected_deck_id
            if not deck_id:
                st.error("Hãy tạo bộ thẻ trước khi lưu card.")
            else:
                valid_cards = []
                for row in edited:
                    normalized = {field: str(row.get(field, "")).strip() for field in CARD_FIELDS}
                    if normalized["term"] and normalized["definition"]:
                        valid_cards.append(normalized)
                if not valid_cards:
                    st.error("Cần ít nhất 1 thẻ có term và definition.")
                else:
                    add_cards_to_deck(deck_id, valid_cards)
                    st.success(f"Đã lưu {len(valid_cards)} thẻ vào bộ ID {deck_id}.")
    with clear_col:
        if st.button("Xoá nháp", use_container_width=True):
            st.session_state.draft_cards = [{field: "" for field in CARD_FIELDS}]
            st.rerun()


def render_study_mode(deck_id: int, deck_title: str) -> None:
    due_cards = get_due_cards_for_deck(deck_id)
    st.subheader(f"Ôn tập: {deck_title}")

    if not due_cards:
        st.success("Không có thẻ đến hạn trong bộ này.")
        return

    index = min(st.session_state.study_index, len(due_cards) - 1)
    card = due_cards[index]

    st.markdown(f"### {card['term']}")
    if st.button("Lật thẻ", use_container_width=True):
        st.session_state.show_answer = True

    if st.session_state.show_answer:
        st.write(f"**Định nghĩa:** {card['definition']}")
        st.write(f"**Phát âm:** {card['pronunciation'] or '-'}")
        st.write(f"**Loại từ:** {card['word_type'] or '-'}")
        st.write(f"**Ví dụ:** {card['example'] or '-'}")
        st.write(f"**Từ đồng nghĩa:** {card['synonyms'] or '-'}")

        c1, c2, c3 = st.columns(3)
        if c1.button("Khó", use_container_width=True):
            update_card_review(card["id"], "Khó")
            st.session_state.show_answer = False
            st.session_state.study_index += 1
            st.rerun()
        if c2.button("Trung bình", use_container_width=True):
            update_card_review(card["id"], "Trung bình")
            st.session_state.show_answer = False
            st.session_state.study_index += 1
            st.rerun()
        if c3.button("Dễ", use_container_width=True):
            update_card_review(card["id"], "Dễ")
            st.session_state.show_answer = False
            st.session_state.study_index += 1
            st.rerun()

    st.progress((index + 1) / len(due_cards), text=f"Tiến độ: {index + 1}/{len(due_cards)}")


def render_library() -> None:
    st.markdown(
        """
        <div class="oq-panel">
            <div class="oq-title">Thư viện bộ thẻ</div>
            <div class="oq-caption">Chọn bộ thẻ để vào chế độ học và chấm mức độ ghi nhớ.</div>
        </div>
        """,
        unsafe_allow_html=True,
    )
    decks = list_decks()
    if not decks:
        st.warning("Chưa có bộ thẻ. Hãy vào trang Tạo bộ thẻ.")
        return

    cols = st.columns(2, gap="medium")
    for idx, deck in enumerate(decks):
        with cols[idx % 2].container(border=True):
            st.markdown(f"### {deck['title']}")
            st.caption(deck["category"] or "Chưa phân loại")
            st.write(deck["description"] or "Không có mô tả.")
            st.write(f"Số thẻ: **{deck['card_count']}** | Đến hạn: **{deck['due_count']}**")
            if st.button(f"Học bộ này ({deck['id']})", key=f"open_{deck['id']}", use_container_width=True):
                st.session_state.selected_deck_id = deck["id"]
                st.session_state.study_index = 0
                st.session_state.show_answer = False

    selected = st.session_state.selected_deck_id
    if selected:
        current = next((d for d in decks if d["id"] == selected), None)
        if current:
            st.markdown("---")
            render_study_mode(selected, current["title"])


def main() -> None:
    init_db()
    init_state()
    inject_styles()
    render_topbar()

    with st.sidebar:
        st.header("Điều hướng")
        page = st.radio("Menu", ["Trang chủ", "Tạo bộ thẻ", "Thư viện"])
        st.markdown("---")
        provider = st.selectbox("Nhà cung cấp AI", PROVIDERS, index=1)
        key_label = {
            "Gemini": "Gemini API Key",
            "ChatGPT": "OpenAI API Key",
            "Grok": "xAI API Key",
        }[provider]
        api_key = st.text_input(key_label, type="password")
        st.caption("API key chỉ dùng trong phiên hiện tại.")

    if page == "Trang chủ":
        render_home()
    elif page == "Tạo bộ thẻ":
        render_create_deck(provider=provider, api_key=api_key)
    else:
        render_library()


if __name__ == "__main__":
    main()
