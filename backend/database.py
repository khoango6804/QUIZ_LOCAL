import json
import sqlite3
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


DB_PATH = Path(__file__).with_name("openquiz_local.db")


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    with get_connection() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS decks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT DEFAULT '',
                category TEXT DEFAULT ''
            );
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS cards (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                deck_id INTEGER NOT NULL,
                term TEXT NOT NULL,
                definition TEXT NOT NULL,
                pronunciation TEXT DEFAULT '',
                word_type TEXT DEFAULT '',
                example TEXT DEFAULT '',
                synonyms TEXT DEFAULT '',
                next_review_date TEXT NOT NULL,
                interval INTEGER NOT NULL DEFAULT 1,
                repetitions INTEGER NOT NULL DEFAULT 0,
                easiness REAL NOT NULL DEFAULT 2.5,
                last_review_date TEXT DEFAULT '',
                card_type TEXT NOT NULL DEFAULT 'flashcard',
                mcq_distractors TEXT NOT NULL DEFAULT '[]',
                n INTEGER NOT NULL DEFAULT 0,
                ef REAL NOT NULL DEFAULT 2.5,
                total_reviews INTEGER NOT NULL DEFAULT 0,
                last_quality INTEGER,
                FOREIGN KEY (deck_id) REFERENCES decks(id) ON DELETE CASCADE
            );
            """
        )
        # Backward-compatible migration for existing local DB.
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(cards)").fetchall()}
        if "repetitions" not in columns:
            conn.execute("ALTER TABLE cards ADD COLUMN repetitions INTEGER NOT NULL DEFAULT 0")
        if "easiness" not in columns:
            conn.execute("ALTER TABLE cards ADD COLUMN easiness REAL NOT NULL DEFAULT 2.5")
        if "last_review_date" not in columns:
            conn.execute("ALTER TABLE cards ADD COLUMN last_review_date TEXT DEFAULT ''")
        if "card_type" not in columns:
            conn.execute("ALTER TABLE cards ADD COLUMN card_type TEXT NOT NULL DEFAULT 'flashcard'")
        if "mcq_distractors" not in columns:
            conn.execute("ALTER TABLE cards ADD COLUMN mcq_distractors TEXT NOT NULL DEFAULT '[]'")
        if "n" not in columns:
            conn.execute("ALTER TABLE cards ADD COLUMN n INTEGER NOT NULL DEFAULT 0")
            conn.execute("UPDATE cards SET n = repetitions")
        if "ef" not in columns:
            conn.execute("ALTER TABLE cards ADD COLUMN ef REAL NOT NULL DEFAULT 2.5")
            conn.execute("UPDATE cards SET ef = easiness")
        if "total_reviews" not in columns:
            conn.execute("ALTER TABLE cards ADD COLUMN total_reviews INTEGER NOT NULL DEFAULT 0")
        if "last_quality" not in columns:
            conn.execute("ALTER TABLE cards ADD COLUMN last_quality INTEGER")


def rating_to_sm2_quality(rating: str) -> int:
    """Map Vietnamese labels to SM-2 quality q ∈ [0, 5]."""
    key = str(rating).strip()
    q_map = {"Khó": 2, "Trung bình": 3, "Dễ": 5}
    return q_map.get(key, 2)


def compute_sm2_schedule(
    n: int,
    ef: float,
    interval_days: int,
    quality: int,
) -> Tuple[int, float, int]:
    """
    SUPERMEMO-2 (SM-2): given repetition count n, easiness EF, current interval (days),
    and recall quality q (0–5), return (new_n, new_ef, new_interval_days).
    """
    q = max(0, min(5, int(quality)))
    ef_new = ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
    ef_new = max(1.3, float(ef_new))

    if q < 3:
        return 0, ef_new, 1

    n_new = int(n) + 1
    if n_new == 1:
        return n_new, ef_new, 1
    if n_new == 2:
        return n_new, ef_new, 6
    prev_interval = max(1, int(interval_days))
    new_ivl = max(1, round(prev_interval * ef_new))
    return n_new, ef_new, new_ivl


def _normalize_card_type(raw: Any) -> str:
    v = str(raw or "flashcard").strip().lower()
    return "mcq" if v == "mcq" else "flashcard"


def _normalize_mcq_distractors(card: Dict[str, Any]) -> List[str]:
    raw = card.get("mcq_distractors", [])
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            raw = []
    if not isinstance(raw, list):
        return ["", "", ""]
    out = [str(x).strip() for x in raw[:3]]
    while len(out) < 3:
        out.append("")
    return out[:3]


def _card_row_valid(card: Dict[str, Any]) -> bool:
    term = str(card.get("term", "")).strip()
    definition = str(card.get("definition", "")).strip()
    if not term or not definition:
        return False
    ctype = _normalize_card_type(card.get("card_type"))
    if ctype != "mcq":
        return True
    distractors = _normalize_mcq_distractors(card)
    return all(bool(x) for x in distractors)


def validate_card_payload_for_api(payload: Dict[str, Any]) -> str | None:
    """Return error message in Vietnamese if invalid, else None."""
    term = str(payload.get("term", "")).strip()
    definition = str(payload.get("definition", "")).strip()
    if not term or not definition:
        return "Thuật ngữ/câu hỏi và định nghĩa/đáp án đúng không được để trống."
    if _normalize_card_type(payload.get("card_type")) == "mcq":
        distractors = _normalize_mcq_distractors(payload)
        if not all(bool(x) for x in distractors):
            return "Thẻ trắc nghiệm cần đủ 3 phương án sai (A–D với 1 đáp án đúng)."
    return None


def create_deck(title: str, description: str, category: str) -> int:
    with get_connection() as conn:
        cur = conn.execute(
            "INSERT INTO decks (title, description, category) VALUES (?, ?, ?)",
            (title, description, category),
        )
        return int(cur.lastrowid)


def add_cards_to_deck(deck_id: int, cards: List[Dict[str, Any]]) -> int:
    today = date.today().isoformat()
    valid_cards = [c for c in cards if _card_row_valid(c)]
    if not valid_cards:
        return 0

    with get_connection() as conn:
        conn.executemany(
            """
            INSERT INTO cards (
                deck_id, term, definition, pronunciation, word_type, example, synonyms,
                next_review_date, interval, repetitions, easiness, last_review_date,
                card_type, mcq_distractors,
                n, ef, total_reviews, last_quality
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    deck_id,
                    card.get("term", "").strip(),
                    card.get("definition", "").strip(),
                    card.get("pronunciation", "").strip(),
                    card.get("word_type", "").strip(),
                    card.get("example", "").strip(),
                    card.get("synonyms", "").strip(),
                    today,
                    1,
                    0,
                    2.5,
                    "",
                    _normalize_card_type(card.get("card_type")),
                    json.dumps(_normalize_mcq_distractors(card), ensure_ascii=False)
                    if _normalize_card_type(card.get("card_type")) == "mcq"
                    else "[]",
                    0,
                    2.5,
                    0,
                    None,
                )
                for card in valid_cards
            ],
        )
    return len(valid_cards)


def get_stats() -> Dict[str, int]:
    with get_connection() as conn:
        decks = conn.execute("SELECT COUNT(*) FROM decks").fetchone()[0]
        cards = conn.execute("SELECT COUNT(*) FROM cards").fetchone()[0]
        due = conn.execute(
            "SELECT COUNT(*) FROM cards WHERE next_review_date <= ?",
            (date.today().isoformat(),),
        ).fetchone()[0]
    return {"decks": int(decks), "cards": int(cards), "due_today": int(due)}


def get_due_cards_count() -> int:
    """Tương thích giao diện Streamlit tùy chọn: số thẻ đến hạn toàn cục."""
    return int(get_stats()["due_today"])


def list_decks() -> List[Dict[str, object]]:
    today = date.today().isoformat()
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT
                d.id,
                d.title,
                d.description,
                d.category,
                COUNT(c.id) AS card_count,
                COALESCE(SUM(CASE WHEN c.next_review_date <= ? THEN 1 ELSE 0 END), 0) AS due_count
            FROM decks d
            LEFT JOIN cards c ON c.deck_id = d.id
            GROUP BY d.id
            ORDER BY d.id DESC
            """,
            (today,),
        ).fetchall()
    return [dict(r) for r in rows]


def update_deck(deck_id: int, title: str, description: str, category: str) -> bool:
    with get_connection() as conn:
        cur = conn.execute(
            "UPDATE decks SET title = ?, description = ?, category = ? WHERE id = ?",
            (title, description, category, deck_id),
        )
    return cur.rowcount > 0


def delete_deck(deck_id: int) -> bool:
    with get_connection() as conn:
        cur = conn.execute("DELETE FROM decks WHERE id = ?", (deck_id,))
    return cur.rowcount > 0


def deck_exists(deck_id: int) -> bool:
    with get_connection() as conn:
        row = conn.execute("SELECT 1 FROM decks WHERE id = ?", (deck_id,)).fetchone()
    return row is not None


def get_cards_by_deck(deck_id: int) -> List[Dict[str, object]]:
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT *
            FROM cards
            WHERE deck_id = ?
            ORDER BY id ASC
            """,
            (deck_id,),
        ).fetchall()
    return [dict(r) for r in rows]


def get_due_cards_for_deck(deck_id: int) -> List[Dict[str, object]]:
    today = date.today().isoformat()
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT * FROM cards
            WHERE deck_id = ? AND next_review_date <= ?
            ORDER BY next_review_date ASC, id ASC
            """,
            (deck_id, today),
        ).fetchall()
    return [dict(r) for r in rows]


def get_all_due_cards_global() -> List[Dict[str, object]]:
    """All cards due today or earlier, with deck title (for home / overview)."""
    today = date.today().isoformat()
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT
                c.*,
                d.title AS deck_title,
                d.category AS deck_category
            FROM cards c
            INNER JOIN decks d ON d.id = c.deck_id
            WHERE c.next_review_date <= ?
            ORDER BY c.next_review_date ASC, d.id ASC, c.id ASC
            """,
            (today,),
        ).fetchall()
    return [dict(r) for r in rows]


def update_card(card_id: int, payload: Dict[str, Any]) -> bool:
    ctype = _normalize_card_type(payload.get("card_type"))
    mcq_json = (
        json.dumps(_normalize_mcq_distractors(payload), ensure_ascii=False)
        if ctype == "mcq"
        else "[]"
    )
    with get_connection() as conn:
        cur = conn.execute(
            """
            UPDATE cards
            SET term = ?, definition = ?, pronunciation = ?, word_type = ?, example = ?, synonyms = ?,
                card_type = ?, mcq_distractors = ?
            WHERE id = ?
            """,
            (
                str(payload.get("term", "")).strip(),
                str(payload.get("definition", "")).strip(),
                str(payload.get("pronunciation", "")).strip(),
                str(payload.get("word_type", "")).strip(),
                str(payload.get("example", "")).strip(),
                str(payload.get("synonyms", "")).strip(),
                ctype,
                mcq_json,
                card_id,
            ),
        )
    return cur.rowcount > 0


def delete_card(card_id: int) -> bool:
    with get_connection() as conn:
        cur = conn.execute("DELETE FROM cards WHERE id = ?", (card_id,))
    return cur.rowcount > 0


def update_card_review(card_id: int, rating: str) -> Optional[Dict[str, Any]]:
    """
    Apply SUPERMEMO-2 using stored n, ef, interval; sync repetitions/easiness for compatibility.
    Returns updated scheduling fields or None if card missing.
    """
    q = rating_to_sm2_quality(rating)
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT interval, repetitions, easiness, n, ef, total_reviews
            FROM cards WHERE id = ?
            """,
            (card_id,),
        ).fetchone()
        if not row:
            return None

        interval = int(row["interval"])
        n = int(row["n"]) if row["n"] is not None else int(row["repetitions"])
        ef = float(row["ef"]) if row["ef"] is not None else float(row["easiness"])
        total_reviews = int(row["total_reviews"] or 0)

        n_new, ef_new, interval_new = compute_sm2_schedule(n, ef, interval, q)

        today = date.today()
        next_date = (today + timedelta(days=interval_new)).isoformat()
        total_reviews_new = total_reviews + 1

        conn.execute(
            """
            UPDATE cards
            SET interval = ?, repetitions = ?, easiness = ?, n = ?, ef = ?,
                last_review_date = ?, next_review_date = ?,
                total_reviews = ?, last_quality = ?
            WHERE id = ?
            """,
            (
                interval_new,
                n_new,
                ef_new,
                n_new,
                ef_new,
                today.isoformat(),
                next_date,
                total_reviews_new,
                q,
                card_id,
            ),
        )

    return {
        "n": n_new,
        "ef": round(ef_new, 4),
        "interval": interval_new,
        "next_review_date": next_date,
        "last_quality": q,
        "total_reviews": total_reviews_new,
    }


def reset_deck_schedule(deck_id: int) -> bool:
    today = date.today().isoformat()
    with get_connection() as conn:
        cur = conn.execute(
            """
            UPDATE cards
            SET interval = 1, repetitions = 0, easiness = 2.5, n = 0, ef = 2.5,
                last_review_date = '', next_review_date = ?,
                total_reviews = 0, last_quality = NULL
            WHERE deck_id = ?
            """,
            (today, deck_id),
        )
    return cur.rowcount > 0


def export_all_data() -> Dict[str, Any]:
    with get_connection() as conn:
        deck_rows = conn.execute("SELECT * FROM decks ORDER BY id ASC").fetchall()
        card_rows = conn.execute("SELECT * FROM cards ORDER BY id ASC").fetchall()
    decks = [dict(r) for r in deck_rows]
    cards = [dict(r) for r in card_rows]
    cards_by_deck: Dict[int, List[Dict[str, Any]]] = {}
    for c in cards:
        cards_by_deck.setdefault(int(c["deck_id"]), []).append(c)
    nested = []
    for d in decks:
        nested.append(
            {
                "deck": d,
                "cards": cards_by_deck.get(int(d["id"]), []),
            }
        )
    return {
        "version": 1,
        "exported_at": date.today().isoformat(),
        "data": nested,
    }


def import_all_data(payload: Dict[str, Any], replace_existing: bool = False) -> Dict[str, int]:
    if "data" not in payload or not isinstance(payload["data"], list):
        raise ValueError("Invalid backup format: missing 'data' list.")

    created_decks = 0
    created_cards = 0
    with get_connection() as conn:
        if replace_existing:
            conn.execute("DELETE FROM cards")
            conn.execute("DELETE FROM decks")

        for block in payload["data"]:
            if not isinstance(block, dict):
                continue
            deck_data = block.get("deck", {})
            if not isinstance(deck_data, dict):
                continue
            title = str(deck_data.get("title", "")).strip()
            if not title:
                continue
            cur = conn.execute(
                "INSERT INTO decks (title, description, category) VALUES (?, ?, ?)",
                (
                    title,
                    str(deck_data.get("description", "")).strip(),
                    str(deck_data.get("category", "")).strip(),
                ),
            )
            new_deck_id = int(cur.lastrowid)
            created_decks += 1

            cards = block.get("cards", [])
            if not isinstance(cards, list):
                continue
            for card in cards:
                if not isinstance(card, dict):
                    continue
                term = str(card.get("term", "")).strip()
                definition = str(card.get("definition", "")).strip()
                if not term or not definition:
                    continue
                ctype = _normalize_card_type(card.get("card_type"))
                mcq_raw = card.get("mcq_distractors", [])
                if isinstance(mcq_raw, str):
                    try:
                        mcq_raw = json.loads(mcq_raw)
                    except json.JSONDecodeError:
                        mcq_raw = []
                mcq_store = (
                    json.dumps(_normalize_mcq_distractors({"mcq_distractors": mcq_raw}), ensure_ascii=False)
                    if ctype == "mcq"
                    else "[]"
                )
                n_imp = int(card.get("n", card.get("repetitions", 0)) or 0)
                ef_imp = float(card.get("ef", card.get("easiness", 2.5)) or 2.5)
                tr_imp = int(card.get("total_reviews", 0) or 0)
                lq = card.get("last_quality")
                lq_val = int(lq) if lq is not None and str(lq).strip() != "" else None
                conn.execute(
                    """
                    INSERT INTO cards (
                        deck_id, term, definition, pronunciation, word_type, example, synonyms,
                        next_review_date, interval, repetitions, easiness, last_review_date,
                        card_type, mcq_distractors,
                        n, ef, total_reviews, last_quality
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        new_deck_id,
                        term,
                        definition,
                        str(card.get("pronunciation", "")).strip(),
                        str(card.get("word_type", "")).strip(),
                        str(card.get("example", "")).strip(),
                        str(card.get("synonyms", "")).strip(),
                        str(card.get("next_review_date", date.today().isoformat())).strip(),
                        int(card.get("interval", 1) or 1),
                        int(card.get("repetitions", n_imp) or 0),
                        float(card.get("easiness", ef_imp) or 2.5),
                        str(card.get("last_review_date", "")).strip(),
                        ctype,
                        mcq_store,
                        n_imp,
                        ef_imp,
                        tr_imp,
                        lq_val,
                    ),
                )
                created_cards += 1
    return {"decks": created_decks, "cards": created_cards}
