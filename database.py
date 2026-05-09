import sqlite3
from datetime import date, timedelta
from pathlib import Path
from typing import Dict, List


DB_PATH = Path(__file__).with_name("openquiz_local.db")


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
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
                FOREIGN KEY (deck_id) REFERENCES decks(id) ON DELETE CASCADE
            );
            """
        )


def create_deck(title: str, description: str, category: str) -> int:
    with get_connection() as conn:
        cur = conn.execute(
            "INSERT INTO decks (title, description, category) VALUES (?, ?, ?)",
            (title, description, category),
        )
        return int(cur.lastrowid)


def add_cards_to_deck(deck_id: int, cards: List[Dict[str, str]]) -> None:
    today = date.today().isoformat()
    with get_connection() as conn:
        conn.executemany(
            """
            INSERT INTO cards (
                deck_id, term, definition, pronunciation, word_type, example, synonyms, next_review_date, interval
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    deck_id,
                    card.get("term", ""),
                    card.get("definition", ""),
                    card.get("pronunciation", ""),
                    card.get("word_type", ""),
                    card.get("example", ""),
                    card.get("synonyms", ""),
                    today,
                    1,
                )
                for card in cards
            ],
        )


def get_stats() -> Dict[str, int]:
    with get_connection() as conn:
        decks = conn.execute("SELECT COUNT(*) FROM decks").fetchone()[0]
        cards = conn.execute("SELECT COUNT(*) FROM cards").fetchone()[0]
    return {"decks": int(decks), "cards": int(cards)}


def get_due_cards_count() -> int:
    today = date.today().isoformat()
    with get_connection() as conn:
        count = conn.execute("SELECT COUNT(*) FROM cards WHERE next_review_date <= ?", (today,)).fetchone()[0]
    return int(count)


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
                SUM(CASE WHEN c.next_review_date <= ? THEN 1 ELSE 0 END) AS due_count
            FROM decks d
            LEFT JOIN cards c ON c.deck_id = d.id
            GROUP BY d.id
            ORDER BY d.id DESC
            """,
            (today,),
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


def update_card_review(card_id: int, rating: str) -> None:
    with get_connection() as conn:
        row = conn.execute("SELECT interval FROM cards WHERE id = ?", (card_id,)).fetchone()
        if not row:
            return
        current_interval = int(row["interval"])
        if rating == "Dễ":
            next_interval = current_interval * 3
        elif rating == "Trung bình":
            next_interval = current_interval * 2
        else:
            next_interval = 1

        next_date = (date.today() + timedelta(days=max(1, next_interval))).isoformat()
        conn.execute(
            "UPDATE cards SET interval = ?, next_review_date = ? WHERE id = ?",
            (next_interval, next_date, card_id),
        )
