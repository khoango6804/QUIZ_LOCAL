import sqlite3
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Dict, List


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


def create_deck(title: str, description: str, category: str) -> int:
    with get_connection() as conn:
        cur = conn.execute(
            "INSERT INTO decks (title, description, category) VALUES (?, ?, ?)",
            (title, description, category),
        )
        return int(cur.lastrowid)


def add_cards_to_deck(deck_id: int, cards: List[Dict[str, str]]) -> int:
    today = date.today().isoformat()
    valid_cards = [
        c
        for c in cards
        if c.get("term", "").strip() and c.get("definition", "").strip()
    ]
    if not valid_cards:
        return 0

    with get_connection() as conn:
        conn.executemany(
            """
            INSERT INTO cards (
                deck_id, term, definition, pronunciation, word_type, example, synonyms, next_review_date, interval, repetitions, easiness, last_review_date
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
            ORDER BY id ASC
            """,
            (deck_id, today),
        ).fetchall()
    return [dict(r) for r in rows]


def update_card(card_id: int, payload: Dict[str, str]) -> bool:
    with get_connection() as conn:
        cur = conn.execute(
            """
            UPDATE cards
            SET term = ?, definition = ?, pronunciation = ?, word_type = ?, example = ?, synonyms = ?
            WHERE id = ?
            """,
            (
                payload.get("term", "").strip(),
                payload.get("definition", "").strip(),
                payload.get("pronunciation", "").strip(),
                payload.get("word_type", "").strip(),
                payload.get("example", "").strip(),
                payload.get("synonyms", "").strip(),
                card_id,
            ),
        )
    return cur.rowcount > 0


def delete_card(card_id: int) -> bool:
    with get_connection() as conn:
        cur = conn.execute("DELETE FROM cards WHERE id = ?", (card_id,))
    return cur.rowcount > 0


def update_card_review(card_id: int, rating: str) -> bool:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT interval, repetitions, easiness FROM cards WHERE id = ?",
            (card_id,),
        ).fetchone()
        if not row:
            return False

        # SM-2-like scheduling (Anki-style simplified)
        quality_map = {"Khó": 2, "Trung bình": 3, "Dễ": 5}
        quality = quality_map.get(rating, 2)
        interval = int(row["interval"])
        repetitions = int(row["repetitions"])
        easiness = float(row["easiness"])

        easiness = easiness + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))
        easiness = max(1.3, easiness)

        if quality < 3:
            repetitions = 0
            interval = 1
        else:
            repetitions += 1
            if repetitions == 1:
                interval = 1
            elif repetitions == 2:
                interval = 6
            else:
                interval = max(1, round(interval * easiness))

        today = date.today()
        next_date = (today + timedelta(days=interval)).isoformat()
        conn.execute(
            """
            UPDATE cards
            SET interval = ?, repetitions = ?, easiness = ?, last_review_date = ?, next_review_date = ?
            WHERE id = ?
            """,
            (interval, repetitions, easiness, today.isoformat(), next_date, card_id),
        )
    return True


def reset_deck_schedule(deck_id: int) -> bool:
    with get_connection() as conn:
        cur = conn.execute(
            """
            UPDATE cards
            SET interval = 1, repetitions = 0, easiness = 2.5, last_review_date = '', next_review_date = ?
            WHERE deck_id = ?
            """,
            (date.today().isoformat(), deck_id),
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
                conn.execute(
                    """
                    INSERT INTO cards (
                        deck_id, term, definition, pronunciation, word_type, example, synonyms,
                        next_review_date, interval, repetitions, easiness, last_review_date
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                        int(card.get("repetitions", 0) or 0),
                        float(card.get("easiness", 2.5) or 2.5),
                        str(card.get("last_review_date", "")).strip(),
                    ),
                )
                created_cards += 1
    return {"decks": created_decks, "cards": created_cards}
