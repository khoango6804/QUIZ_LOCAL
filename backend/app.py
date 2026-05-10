import json
import re
from pathlib import Path
from typing import Any, Dict, List

import google.generativeai as genai
from flask import Flask, jsonify, request, send_from_directory, Response
from openai import OpenAI
from PyPDF2 import PdfReader

from database import (
    add_cards_to_deck,
    create_deck,
    deck_exists,
    delete_card,
    delete_deck,
    export_all_data,
    get_all_due_cards_global,
    get_cards_by_deck,
    get_due_cards_for_deck,
    get_stats,
    import_all_data,
    init_db,
    list_decks,
    reset_deck_schedule,
    update_card,
    update_card_review,
    update_deck,
    validate_card_payload_for_api,
)


BASE_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = BASE_DIR.parent / "frontend"
AI_PROMPT = (
    "Trích xuất các từ vựng quan trọng từ văn bản sau và định dạng thành JSON list. "
    "Mỗi object gồm: term, definition (tiếng Việt), pronunciation (IPA), word_type, "
    "example (song ngữ), synonyms. Chỉ trả về JSON."
)
CARD_FIELDS = ["term", "definition", "pronunciation", "word_type", "example", "synonyms"]

app = Flask(__name__, static_folder=str(FRONTEND_DIR), static_url_path="")


def strip_code_fence(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.replace("```json", "").replace("```", "").strip()
    return cleaned


def parse_ai_cards(raw_text: str) -> List[Dict[str, str]]:
    data = json.loads(strip_code_fence(raw_text))
    if not isinstance(data, list):
        raise ValueError("AI response must be a JSON list.")

    cards: List[Dict[str, str]] = []
    for item in data:
        if not isinstance(item, dict):
            continue
        synonyms_value = item.get("synonyms", "")
        if isinstance(synonyms_value, list):
            synonyms = ", ".join(str(x).strip() for x in synonyms_value if str(x).strip())
        else:
            synonyms = str(synonyms_value).strip()
        if synonyms in {"[]", "N/A", "n/a", "None", "none", "-"}:
            synonyms = ""

        pronunciation = str(item.get("pronunciation", "")).strip()
        if pronunciation in {"[]", "N/A", "n/a", "None", "none", "-"}:
            pronunciation = ""

        card = {
            "term": str(item.get("term", "")).strip(),
            "definition": str(item.get("definition", "")).strip(),
            "pronunciation": pronunciation,
            "word_type": str(item.get("word_type", "")).strip(),
            "example": str(item.get("example", "")).strip(),
            "synonyms": synonyms,
        }
        if card["term"] and card["definition"]:
            cards.append(card)
    if not cards:
        raise ValueError("No valid cards found in AI response.")
    return cards


def try_parse_vocab_table(content: str) -> List[Dict[str, str]]:
    """
    Parse direct table-like input:
    STT | Chữ Hán | Pinyin | Nghĩa tiếng Việt
    """
    cards: List[Dict[str, str]] = []
    seen_terms: set[str] = set()

    vi_marker_pattern = re.compile(r"[ăâđêôơưĂÂĐÊÔƠƯ]")

    def add_card(term: str, pronunciation: str, definition: str) -> None:
        clean_term = term.strip()
        clean_pron = pronunciation.strip()
        clean_def = definition.strip()
        if not clean_term or not clean_def:
            return
        if clean_term in seen_terms:
            return
        seen_terms.add(clean_term)
        cards.append(
            {
                "term": clean_term,
                "definition": clean_def,
                "pronunciation": clean_pron,  # keep original pinyin
                "word_type": "",
                "example": "",
                "synonyms": "",
            }
        )

    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        lower = line.lower()
        if (
            "stt" in lower
            or "chữ hán" in lower
            or "pinyin" in lower
            or "nghĩa tiếng việt" in lower
            or "số từ" in lower
            or lower.startswith("bài ")
        ):
            continue

        # Prefer tab-separated rows copied from spreadsheet/docs
        if "\t" in line:
            parts = [p.strip() for p in line.split("\t") if p.strip()]
            if len(parts) >= 4 and parts[0].isdigit():
                add_card(parts[1], parts[2], " ".join(parts[3:]))
                continue

        # Fallback: split by multiple spaces
        parts = [p.strip() for p in re.split(r"\s{2,}", line) if p.strip()]
        if len(parts) >= 4 and parts[0].isdigit():
            add_card(parts[1], parts[2], " ".join(parts[3:]))
            continue

        # Robust fallback when user paste collapses spacing:
        # "1 他們 tāmen họ" or "4 山上 shān shàng trên núi"
        number_match = re.match(r"^(\d+)\s+(.+)$", line)
        if not number_match:
            continue
        rest = number_match.group(2).strip()
        if not rest:
            continue
        tokens = rest.split()
        if len(tokens) < 3:
            continue

        term = tokens[0]
        # Split pinyin/definition by first token that looks like Vietnamese meaning.
        split_idx = -1
        for i in range(1, len(tokens)):
            token = tokens[i]
            if vi_marker_pattern.search(token) or "," in token:
                split_idx = i
                break
        if split_idx == -1:
            # Last-resort heuristic
            split_idx = 2 if len(tokens) > 2 else 1

        pronunciation = " ".join(tokens[1:split_idx]).strip()
        definition = " ".join(tokens[split_idx:]).strip()
        add_card(term, pronunciation, definition)

    return cards if len(cards) >= 3 else []


def _repair_json_with_provider(provider: str, api_key: str, broken_text: str) -> str:
    repair_prompt = (
        "Chuyển nội dung sau thành JSON list hợp lệ. "
        "Mỗi object bắt buộc có các key: term, definition, pronunciation, word_type, example, synonyms. "
        "Không thêm giải thích. Chỉ trả về JSON list hợp lệ.\n\n"
        f"Nội dung cần sửa:\n{broken_text[:12000]}"
    )

    if provider == "Gemini":
        genai.configure(api_key=api_key.strip())
        model = genai.GenerativeModel("gemini-1.5-flash")
        response = model.generate_content(repair_prompt)
        return response.text.strip() if response and response.text else ""
    if provider == "ChatGPT":
        client = OpenAI(api_key=api_key.strip())
        response = client.responses.create(model="gpt-4.1-mini", input=repair_prompt, temperature=0)
        return response.output_text.strip() if response and response.output_text else ""
    if provider == "Groq":
        client = OpenAI(api_key=api_key.strip(), base_url="https://api.groq.com/openai/v1")
        response = client.responses.create(model="openai/gpt-oss-20b", input=repair_prompt, temperature=0)
        return response.output_text.strip() if response and response.output_text else ""
    if provider == "Grok":
        client = OpenAI(api_key=api_key.strip(), base_url="https://api.x.ai/v1")
        response = client.responses.create(model="grok-beta", input=repair_prompt, temperature=0)
        return response.output_text.strip() if response and response.output_text else ""
    return ""


def generate_cards_with_ai(provider: str, api_key: str, content: str) -> List[Dict[str, str]]:
    if not api_key.strip():
        raise ValueError(f"Missing API key for {provider}.")
    if not content.strip():
        raise ValueError("Input text is empty.")

    # If input is already a structured vocabulary table, parse directly to keep pinyin exact.
    parsed_cards = try_parse_vocab_table(content)
    if parsed_cards:
        return parsed_cards

    prompt = f"{AI_PROMPT}\n\nNội dung:\n{content[:12000]}\n\nChỉ trả về JSON hợp lệ."
    raw = ""

    if provider == "Gemini":
        genai.configure(api_key=api_key.strip())
        model = genai.GenerativeModel("gemini-1.5-flash")
        response = model.generate_content(prompt)
        raw = response.text.strip() if response and response.text else ""
    elif provider == "ChatGPT":
        client = OpenAI(api_key=api_key.strip())
        response = client.responses.create(model="gpt-4.1-mini", input=prompt, temperature=0.2)
        raw = response.output_text.strip() if response and response.output_text else ""
    elif provider == "Grok":
        client = OpenAI(api_key=api_key.strip(), base_url="https://api.x.ai/v1")
        # xAI model names can change over time, so we try a short fallback list.
        last_error: Exception | None = None
        for model_name in ["grok-beta", "grok-2", "grok-2-vision-latest", "grok-3-latest"]:
            try:
                response = client.responses.create(model=model_name, input=prompt, temperature=0.2)
                raw = response.output_text.strip() if response and response.output_text else ""
                if raw:
                    break
            except Exception as exc:
                last_error = exc
        if not raw and last_error:
            raise ValueError(
                "Không tìm thấy model Grok khả dụng. Hãy kiểm tra model được cấp quyền trong tài khoản xAI."
            ) from last_error
    elif provider == "Groq":
        # Groq uses OpenAI-compatible API with its own base URL and model catalog.
        client = OpenAI(api_key=api_key.strip(), base_url="https://api.groq.com/openai/v1")
        last_error: Exception | None = None
        for model_name in ["openai/gpt-oss-20b", "llama-3.1-8b-instant", "llama-3.3-70b-versatile"]:
            try:
                response = client.responses.create(model=model_name, input=prompt, temperature=0.2)
                raw = response.output_text.strip() if response and response.output_text else ""
                if raw:
                    break
            except Exception as exc:
                last_error = exc
        if not raw and last_error:
            raise ValueError(
                "Không tìm thấy model Groq khả dụng. Hãy kiểm tra model được cấp quyền trong tài khoản Groq."
            ) from last_error
    else:
        raise ValueError("Unsupported provider.")

    if not raw:
        raise ValueError(f"{provider} returned empty output.")

    try:
        return parse_ai_cards(raw)
    except Exception:
        # Fallback: ask model to repair malformed JSON, then parse again.
        repaired = _repair_json_with_provider(provider, api_key, raw)
        if not repaired:
            raise ValueError("Model trả về dữ liệu không hợp lệ và không thể tự sửa JSON.")
        try:
            return parse_ai_cards(repaired)
        except Exception as exc:
            raise ValueError(
                "Dữ liệu AI không đúng định dạng JSON hợp lệ. Hãy thử lại với nội dung ngắn hơn hoặc chia nhỏ văn bản."
            ) from exc


def extract_text_from_pdf_bytes(raw_bytes: bytes) -> str:
    from io import BytesIO

    reader = PdfReader(BytesIO(raw_bytes))
    return "\n".join((p.extract_text() or "") for p in reader.pages).strip()


@app.route("/")
def index() -> Any:
    return send_from_directory(FRONTEND_DIR, "index.html")


@app.route("/api/health")
def health() -> Any:
    return jsonify({"ok": True})


@app.route("/api/dashboard")
def dashboard() -> Any:
    return jsonify(get_stats())


@app.route("/api/cards/due", methods=["GET"])
def all_due_cards() -> Any:
    """Every card due today or earlier (next_review_date <= today), with deck_title."""
    return jsonify(get_all_due_cards_global())


@app.route("/api/decks", methods=["GET"])
def decks_list() -> Any:
    return jsonify(list_decks())


@app.route("/api/decks", methods=["POST"])
def decks_create() -> Any:
    payload = request.get_json(force=True, silent=True) or {}
    title = str(payload.get("title", "")).strip()
    category = str(payload.get("category", "")).strip()
    if not title:
        return jsonify({"error": "Tiêu đề bộ thẻ là bắt buộc."}), 400
    if not category:
        return jsonify({"error": "Danh mục (môn học) là bắt buộc."}), 400
    deck_id = create_deck(
        title=title,
        description=str(payload.get("description", "")).strip(),
        category=category,
    )
    return jsonify({"id": deck_id})


@app.route("/api/decks/<int:deck_id>", methods=["PUT"])
def decks_update(deck_id: int) -> Any:
    payload = request.get_json(force=True, silent=True) or {}
    title = str(payload.get("title", "")).strip()
    category = str(payload.get("category", "")).strip()
    if not title:
        return jsonify({"error": "Tiêu đề bộ thẻ là bắt buộc."}), 400
    if not category:
        return jsonify({"error": "Danh mục (môn học) là bắt buộc."}), 400
    ok = update_deck(
        deck_id=deck_id,
        title=title,
        description=str(payload.get("description", "")).strip(),
        category=category,
    )
    if not ok:
        return jsonify({"error": "Deck not found."}), 404
    return jsonify({"ok": True})


@app.route("/api/decks/<int:deck_id>", methods=["DELETE"])
def decks_delete(deck_id: int) -> Any:
    ok = delete_deck(deck_id)
    if not ok:
        return jsonify({"error": "Deck not found."}), 404
    return jsonify({"ok": True})


@app.route("/api/decks/<int:deck_id>/cards", methods=["POST"])
def decks_add_cards(deck_id: int) -> Any:
    payload = request.get_json(force=True, silent=True) or {}
    cards = payload.get("cards", [])
    if not isinstance(cards, list):
        return jsonify({"error": "cards must be a list."}), 400
    if not deck_exists(deck_id):
        return jsonify({"error": "Bộ thẻ không tồn tại (kiểm tra ID hoặc tạo bộ mới)."}), 404
    saved = add_cards_to_deck(deck_id, cards)
    return jsonify({"saved": saved})


@app.route("/api/decks/<int:deck_id>/cards", methods=["GET"])
def decks_get_cards(deck_id: int) -> Any:
    return jsonify(get_cards_by_deck(deck_id))


@app.route("/api/decks/<int:deck_id>/due-cards", methods=["GET"])
def deck_due_cards(deck_id: int) -> Any:
    return jsonify(get_due_cards_for_deck(deck_id))


@app.route("/api/decks/<int:deck_id>/reset-schedule", methods=["POST"])
def deck_reset_schedule(deck_id: int) -> Any:
    ok = reset_deck_schedule(deck_id)
    if not ok:
        return jsonify({"error": "Deck not found or no cards to reset."}), 404
    return jsonify({"ok": True})


@app.route("/api/cards/<int:card_id>/review", methods=["POST"])
def card_review(card_id: int) -> Any:
    payload = request.get_json(force=True, silent=True) or {}
    rating = str(payload.get("rating", "Khó"))
    result = update_card_review(card_id, rating)
    if result is None:
        return jsonify({"error": "Card not found."}), 404
    return jsonify({"ok": True, **result})


@app.route("/api/cards/<int:card_id>", methods=["PUT"])
def cards_update(card_id: int) -> Any:
    payload = request.get_json(force=True, silent=True) or {}
    err = validate_card_payload_for_api(payload)
    if err:
        return jsonify({"error": err}), 400
    ok = update_card(
        card_id,
        {
            "term": str(payload.get("term", "")),
            "definition": str(payload.get("definition", "")),
            "pronunciation": str(payload.get("pronunciation", "")),
            "word_type": str(payload.get("word_type", "")),
            "example": str(payload.get("example", "")),
            "synonyms": str(payload.get("synonyms", "")),
            "card_type": str(payload.get("card_type", "flashcard")),
            "mcq_distractors": payload.get("mcq_distractors", []),
        },
    )
    if not ok:
        return jsonify({"error": "Card not found."}), 404
    return jsonify({"ok": True})


@app.route("/api/cards/<int:card_id>", methods=["DELETE"])
def cards_delete(card_id: int) -> Any:
    ok = delete_card(card_id)
    if not ok:
        return jsonify({"error": "Card not found."}), 404
    return jsonify({"ok": True})


@app.route("/api/ai/generate", methods=["POST"])
def ai_generate() -> Any:
    payload = request.get_json(force=True, silent=True) or {}
    try:
        cards = generate_cards_with_ai(
            provider=str(payload.get("provider", "ChatGPT")),
            api_key=str(payload.get("apiKey", "")),
            content=str(payload.get("content", "")),
        )
        return jsonify({"cards": cards})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 400


@app.route("/api/pdf/extract", methods=["POST"])
def pdf_extract() -> Any:
    if "file" not in request.files:
        return jsonify({"error": "Missing file."}), 400
    file = request.files["file"]
    try:
        text = extract_text_from_pdf_bytes(file.read())
        return jsonify({"text": text})
    except Exception as exc:
        return jsonify({"error": f"Cannot parse PDF: {exc}"}), 400


@app.route("/api/backup/export", methods=["GET"])
def backup_export() -> Any:
    payload = export_all_data()
    body = json.dumps(payload, ensure_ascii=False, indent=2)
    return Response(
        body,
        mimetype="application/json",
        headers={"Content-Disposition": 'attachment; filename="openquiz-backup.json"'},
    )


@app.route("/api/backup/import", methods=["POST"])
def backup_import() -> Any:
    payload = request.get_json(force=True, silent=True) or {}
    data = payload.get("data")
    replace_existing = bool(payload.get("replaceExisting", False))
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid import payload. Expected JSON object in 'data'."}), 400
    try:
        result = import_all_data(data, replace_existing=replace_existing)
        return jsonify({"ok": True, **result})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 400


if __name__ == "__main__":
    init_db()
    app.run(host="127.0.0.1", port=8000, debug=True)
