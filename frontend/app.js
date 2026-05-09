const state = {
  page: "home",
  decks: [],
  selectedDeckId: null,
  managingDeckId: null,
  categoryFilter: "Tất cả",
  dueCards: [],
  studyIndex: 0,
  showBack: false,
  draftCards: [],
};

const contentEl = document.getElementById("content");

function ensureUiOverlays() {
  if (!document.getElementById("toastRoot")) {
    const toastRoot = document.createElement("div");
    toastRoot.id = "toastRoot";
    toastRoot.className = "toast-root";
    document.body.appendChild(toastRoot);
  }
  if (!document.getElementById("modalRoot")) {
    const modalRoot = document.createElement("div");
    modalRoot.id = "modalRoot";
    document.body.appendChild(modalRoot);
  }
}

function showToast(message, kind = "ok") {
  const root = document.getElementById("toastRoot");
  if (!root) return;
  const item = document.createElement("div");
  item.className = `toast ${kind === "error" ? "toast-error" : "toast-ok"}`;
  item.textContent = message;
  root.appendChild(item);
  setTimeout(() => {
    item.classList.add("hide");
    setTimeout(() => item.remove(), 220);
  }, 2600);
}

function categoriesFromDecks() {
  const cats = new Set(["Tất cả"]);
  state.decks.forEach((d) => {
    const c = (d.category || "").trim();
    if (c) cats.add(c);
  });
  return [...cats];
}

async function exportBackupJson() {
  const res = await fetch("/api/backup/export");
  if (!res.ok) throw new Error("Không thể export dữ liệu.");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "openquiz-backup.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function importBackupJson(file, replaceExisting) {
  const text = await file.text();
  const parsed = JSON.parse(text);
  return api("/api/backup/import", {
    method: "POST",
    body: JSON.stringify({ data: parsed, replaceExisting }),
  });
}

function closeModal() {
  const modalRoot = document.getElementById("modalRoot");
  if (modalRoot) modalRoot.innerHTML = "";
}

function openDeckEditModal(deck, onSubmit) {
  const modalRoot = document.getElementById("modalRoot");
  if (!modalRoot) return;
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="deckEditBackdrop">
      <div class="modal-card">
        <div class="modal-head">
          <h3>Sửa bộ thẻ</h3>
          <button class="modal-close" id="deckEditClose">✕</button>
        </div>
        <div class="field"><label>Tiêu đề</label><input id="editDeckTitle" value="${esc(deck.title || "")}" /></div>
        <div class="field"><label>Mô tả</label><textarea id="editDeckDescription">${esc(deck.description || "")}</textarea></div>
        <div class="field"><label>Danh mục</label><input id="editDeckCategory" value="${esc(deck.category || "")}" /></div>
        <div class="modal-actions">
          <button class="secondary-btn action-btn" id="deckEditCancel">Hủy</button>
          <button class="primary-btn action-btn" id="deckEditSave">Lưu thay đổi</button>
        </div>
      </div>
    </div>
  `;
  const doClose = () => closeModal();
  document.getElementById("deckEditClose").onclick = doClose;
  document.getElementById("deckEditCancel").onclick = doClose;
  document.getElementById("deckEditBackdrop").onclick = (e) => {
    if (e.target.id === "deckEditBackdrop") doClose();
  };
  document.getElementById("deckEditSave").onclick = async () => {
    const title = document.getElementById("editDeckTitle").value.trim();
    const description = document.getElementById("editDeckDescription").value.trim();
    const category = document.getElementById("editDeckCategory").value.trim();
    if (!title) {
      showToast("Tiêu đề không được để trống.", "error");
      return;
    }
    await onSubmit({ title, description, category });
    doClose();
  };
}

document.querySelectorAll(".menu-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".menu-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.page = btn.dataset.page;
    renderPage();
  });
});

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "API error");
  return json;
}

function esc(text = "") {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function renderHomeTemplate(stats) {
  return `
    <div class="home-layout">
      <div class="left-col">
        <div class="panel activity-card">
          <h3>Hoạt động học tập</h3>
          <div class="metric-row">
            <div class="small-metric"><div class="v">0</div><div class="l">Chuỗi hiện tại</div></div>
            <div class="small-metric"><div class="v">${stats.due_today}/${Math.max(10, stats.cards || 10)}</div><div class="l">Từ hôm nay</div></div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px;">
            <button class="primary-btn" data-go-create>Tạo Bộ Thẻ</button>
            <button class="secondary-btn" data-go-library>Tạo lộ trình</button>
          </div>
          <button class="warn-btn" style="margin-top:10px;">Nâng cấp Premium</button>
        </div>
        <div class="panel" style="padding:14px;">
          <div style="font-weight:600;">Cài đặt OpenQuiz Extension</div>
          <div class="muted" style="margin-top:6px;">Hỗ trợ lưu từ khi đọc web hoặc tài liệu.</div>
        </div>
        <div class="panel" style="padding:14px;">
          <div style="font-weight:600;">Sao lưu dữ liệu local</div>
          <div class="muted" style="margin:6px 0 10px;">Export/Import JSON để backup và chuyển máy.</div>
          <div class="deck-actions">
            <button class="secondary-btn action-btn" id="exportBackupBtn">Export JSON</button>
            <label class="secondary-btn action-btn" style="display:flex;align-items:center;justify-content:center;cursor:pointer;">
              Import JSON
              <input id="importBackupFile" type="file" accept=".json,application/json" style="display:none;" />
            </label>
          </div>
          <label style="display:flex;gap:8px;margin-top:8px;align-items:center;">
            <input id="replaceImportChk" type="checkbox" />
            <span class="muted">Ghi đè toàn bộ dữ liệu hiện tại khi import</span>
          </label>
        </div>
      </div>
      <div class="right-col">
        <div class="tab-head">
          <button class="active">Đang học</button>
          <button>Lộ trình gợi ý</button>
        </div>
        <div class="lang-row">
          <span class="pill">English</span><span class="pill">中文</span><span class="pill">+ Thêm</span>
        </div>
        ${renderSection("IELTS")}
        ${renderSection("TOEIC")}
        ${renderSection("CEFR")}
      </div>
    </div>
  `;
}

function renderSection(name) {
  return `
    <div class="section-block">
      <div class="section-head"><h4>${name}</h4><span class="see-all">Xem tất cả</span></div>
      <div class="deck-row">
        ${[1, 2, 3]
          .map(
            (i) => `
          <div class="mini-deck">
            <div class="t">${name} Deck ${i}</div>
            <div class="m">Định nghĩa: Anh-Việt</div>
            <span class="pill">${20 + i * 10} bộ thẻ</span>
          </div>
        `
          )
          .join("")}
      </div>
    </div>
  `;
}

function createPageTemplate() {
  return `
    <div class="create-header">
      <h2>Tạo bộ thẻ mới</h2>
      <div class="head-actions">
        <button class="secondary-btn" style="width:auto;padding:0 14px;">Nhập</button>
        <button class="secondary-btn" style="width:auto;padding:0 14px;">Ảnh</button>
        <span class="muted">Công khai</span><span class="toggle"></span>
        <button class="secondary-btn" style="width:auto;padding:0 14px;">Hủy</button>
        <button class="primary-btn" style="width:auto;padding:0 18px;">Tạo</button>
      </div>
    </div>
    <div class="panel form-panel">
      <div class="field"><label>Tiêu đề</label><input id="deckTitle" placeholder="Thêm tiêu đề..." /></div>
      <div class="field"><label>Mô tả (Tùy chọn)</label><textarea id="deckDescription" placeholder="Thêm mô tả cho bộ thẻ của bạn..."></textarea></div>
      <div class="field"><label>Danh mục</label><input id="deckCategory" placeholder="IELTS, TOEIC, CEFR..." /></div>
      <div class="field">
        <label>Nhà cung cấp AI</label>
        <select id="provider">
          <option>Gemini</option>
          <option selected>ChatGPT</option>
          <option>Groq</option>
          <option>Grok</option>
        </select>
      </div>
      <div class="field"><label id="apiLabel">OpenAI API Key</label><input id="apiKey" type="password" placeholder="Nhập API key..." /></div>
      <div class="field"><label>Nhập văn bản để tạo thẻ AI</label><textarea id="aiText"></textarea></div>
      <div class="card-actions">
        <button id="genAiBtn">Sinh thẻ bằng AI</button>
        <button id="addRowBtn">+ Thêm thẻ</button>
        <input id="pdfFile" type="file" accept=".pdf" style="max-width:220px;" />
      </div>
      <p id="deckMsg"></p>
      <p id="aiMsg"></p>
    </div>
    <div class="panel form-panel">
      <div id="cardsWrap"></div>
      <div class="card-actions">
        <button id="saveDeckBtn">Lưu bộ thẻ</button>
        <button id="saveCardsBtn">Lưu các thẻ</button>
      </div>
      <p id="cardsMsg"></p>
    </div>
  `;
}

function renderCardsForm() {
  const wrap = document.getElementById("cardsWrap");
  if (!wrap) return;
  wrap.innerHTML = "";
  state.draftCards.forEach((card, idx) => {
    const block = document.createElement("div");
    block.className = "card-item";
    block.innerHTML = `
      <div class="index">${idx + 1}</div>
      <div class="card-grid">
        <div class="field"><label>Thuật ngữ</label><input data-idx="${idx}" data-key="term" value="${esc(card.term || "")}" /></div>
        <div class="field"><label>Định nghĩa</label><input data-idx="${idx}" data-key="definition" value="${esc(card.definition || "")}" /></div>
        <div class="field"><label>Cách phát âm</label><input data-idx="${idx}" data-key="pronunciation" value="${esc(card.pronunciation || "")}" /></div>
        <div class="field"><label>Loại từ</label><input data-idx="${idx}" data-key="word_type" value="${esc(card.word_type || "")}" /></div>
        <div class="field"><label>Ví dụ</label><input data-idx="${idx}" data-key="example" value="${esc(card.example || "")}" /></div>
        <div class="field"><label>Từ đồng nghĩa</label><input data-idx="${idx}" data-key="synonyms" value="${esc(card.synonyms || "")}" /></div>
      </div>
    `;
    wrap.appendChild(block);
  });
  wrap.querySelectorAll("input").forEach((el) => {
    el.addEventListener("input", (e) => {
      const target = e.target;
      state.draftCards[Number(target.dataset.idx)][target.dataset.key] = target.value;
    });
  });
}

async function renderHome() {
  const stats = await api("/api/dashboard");
  contentEl.innerHTML = renderHomeTemplate(stats);
  document.querySelector("[data-go-create]").onclick = () => goPage("create");
  document.querySelector("[data-go-library]").onclick = () => goPage("library");
  document.getElementById("exportBackupBtn").onclick = async () => {
    try {
      await exportBackupJson();
      showToast("Export JSON thành công.");
    } catch (e) {
      showToast(e.message, "error");
    }
  };
  document.getElementById("importBackupFile").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const replaceExisting = document.getElementById("replaceImportChk").checked;
    try {
      const out = await importBackupJson(file, replaceExisting);
      showToast(`Import thành công: ${out.decks} bộ, ${out.cards} thẻ.`);
      await refreshDecks();
      await renderHome();
    } catch (err) {
      showToast(err.message || "Import thất bại.", "error");
    }
  };
}

async function renderCreate() {
  if (!state.draftCards.length) {
    state.draftCards = [{}, {}].map(() => ({
      term: "",
      definition: "",
      pronunciation: "",
      word_type: "",
      example: "",
      synonyms: "",
    }));
  }
  contentEl.innerHTML = createPageTemplate();
  renderCardsForm();

  const providerEl = document.getElementById("provider");
  const apiKeyEl = document.getElementById("apiKey");
  const apiLabelEl = document.getElementById("apiLabel");
  providerEl.addEventListener("change", () => {
    const map = {
      Gemini: "Gemini API Key",
      ChatGPT: "OpenAI API Key",
      Groq: "Groq API Key",
      Grok: "xAI API Key",
    };
    apiLabelEl.textContent = map[providerEl.value];
  });

  document.getElementById("addRowBtn").onclick = () => {
    state.draftCards.push({ term: "", definition: "", pronunciation: "", word_type: "", example: "", synonyms: "" });
    renderCardsForm();
  };

  document.getElementById("saveDeckBtn").onclick = async () => {
    const title = document.getElementById("deckTitle").value.trim();
    const description = document.getElementById("deckDescription").value.trim();
    const category = document.getElementById("deckCategory").value.trim();
    const msg = document.getElementById("deckMsg");
    if (!title) return (msg.className = "error"), (msg.textContent = "Can nhap tieu de.");
    try {
      const out = await api("/api/decks", {
        method: "POST",
        body: JSON.stringify({ title, description, category }),
      });
      state.selectedDeckId = out.id;
      msg.className = "ok";
      msg.textContent = `Đã tạo bộ thẻ ID ${out.id}.`;
      showToast("Tạo bộ thẻ thành công.");
      await refreshDecks();
    } catch (e) {
      msg.className = "error";
      msg.textContent = e.message;
      showToast(e.message, "error");
    }
  };

  document.getElementById("genAiBtn").onclick = async () => {
    const msg = document.getElementById("aiMsg");
    const content = document.getElementById("aiText").value.trim();
    try {
      const out = await api("/api/ai/generate", {
        method: "POST",
        body: JSON.stringify({
          provider: providerEl.value,
          apiKey: apiKeyEl.value.trim(),
          content,
        }),
      });
      state.draftCards = out.cards;
      renderCardsForm();
      msg.className = "ok";
      msg.textContent = `Đã sinh ${out.cards.length} thẻ.`;
      showToast(`Sinh thành công ${out.cards.length} thẻ.`);
    } catch (e) {
      msg.className = "error";
      msg.textContent = e.message;
      showToast(e.message, "error");
    }
  };

  document.getElementById("pdfFile").onchange = async (event) => {
    const msg = document.getElementById("aiMsg");
    const file = event.target.files[0];
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);
    try {
      const res = await fetch("/api/pdf/extract", { method: "POST", body: formData });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || "PDF error");
      document.getElementById("aiText").value = out.text || "";
      msg.className = "ok";
      msg.textContent = "Đã trích xuất text từ PDF.";
      showToast("Đọc PDF thành công.");
    } catch (e) {
      msg.className = "error";
      msg.textContent = e.message;
      showToast(e.message, "error");
    }
  };

  document.getElementById("saveCardsBtn").onclick = async () => {
    const msg = document.getElementById("cardsMsg");
    if (!state.selectedDeckId) return (msg.className = "error"), (msg.textContent = "Hãy lưu bộ thẻ trước.");
    try {
      const out = await api(`/api/decks/${state.selectedDeckId}/cards`, {
        method: "POST",
        body: JSON.stringify({ cards: state.draftCards }),
      });
      msg.className = "ok";
      msg.textContent = `Đã lưu ${out.saved} thẻ.`;
      showToast(`Đã lưu ${out.saved} thẻ.`);
    } catch (e) {
      msg.className = "error";
      msg.textContent = e.message;
      showToast(e.message, "error");
    }
  };
}

async function renderLibrary() {
  await refreshDecks();
  const searchVal = state.search || "";
  const category = state.categoryFilter || "Tất cả";
  const filtered = state.decks.filter((d) => {
    const key = `${d.title} ${d.description} ${d.category}`.toLowerCase();
    const categoryMatch = category === "Tất cả" || (d.category || "").trim() === category;
    return key.includes(searchVal.toLowerCase()) && categoryMatch;
  });
  const cards = filtered
    .map(
      (d) => `
      <div class="panel deck-card" style="cursor:pointer">
        <h3>${d.title}</h3>
        <div class="desc">${d.description || "Không có mô tả."}</div>
        <div class="meta">
          <span>${d.card_count} bộ thẻ</span>
          <span>${d.due_count} đến hạn</span>
        </div>
        <div class="deck-actions">
          <button class="secondary-btn action-btn" data-open="${d.id}">Học</button>
          <button class="secondary-btn action-btn" data-edit="${d.id}">Sửa bộ</button>
          <button class="secondary-btn action-btn" data-manage="${d.id}">Quản lý thẻ</button>
          <button class="secondary-btn action-btn" data-reset="${d.id}">Reset ôn tập</button>
          <button class="danger-btn action-btn" data-delete="${d.id}">Xóa</button>
        </div>
      </div>
    `
    )
    .join("");
  contentEl.innerHTML = `
    <div class="library-top">
      <input id="searchInput" class="search-box" placeholder="Tìm kiếm 10 triệu flashcard, người dùng..." value="${esc(searchVal)}" />
      <div class="cat-row">
        ${categoriesFromDecks()
          .map(
            (cat) =>
              `<button class="cat-btn ${cat === category ? "active" : ""}" data-cat="${esc(cat)}">${esc(cat)}</button>`
          )
          .join("")}
      </div>
    </div>
    <div class="panel" style="padding:12px;">
      <div class="library-grid">${cards || "<p>Chưa có bộ thẻ.</p>"}</div>
    </div>
    <div id="studyWrap"></div>
  `;
  document.getElementById("searchInput").oninput = (e) => {
    state.search = e.target.value;
    renderLibrary();
  };
  document.querySelectorAll("[data-cat]").forEach((btn) => {
    btn.onclick = () => {
      state.categoryFilter = btn.dataset.cat;
      renderLibrary();
    };
  });
  document.querySelectorAll("[data-open]").forEach((btn) => {
    btn.onclick = async () => {
      state.selectedDeckId = Number(btn.dataset.open);
      state.studyIndex = 0;
      state.showBack = false;
      state.dueCards = await api(`/api/decks/${state.selectedDeckId}/due-cards`);
      renderStudy();
    };
  });
  document.querySelectorAll("[data-delete]").forEach((btn) => {
    btn.onclick = async () => {
      const deckId = Number(btn.dataset.delete);
      if (!confirm("Xóa bộ thẻ này? Toàn bộ thẻ trong bộ cũng sẽ bị xóa.")) return;
      await api(`/api/decks/${deckId}`, { method: "DELETE" });
      if (state.selectedDeckId === deckId) {
        state.selectedDeckId = null;
        state.dueCards = [];
      }
      if (state.managingDeckId === deckId) {
        state.managingDeckId = null;
      }
      showToast("Đã xóa bộ thẻ.");
      await renderLibrary();
    };
  });
  document.querySelectorAll("[data-reset]").forEach((btn) => {
    btn.onclick = async () => {
      const deckId = Number(btn.dataset.reset);
      try {
        await api(`/api/decks/${deckId}/reset-schedule`, { method: "POST" });
        showToast("Đã reset lịch ôn tập của bộ thẻ.");
        await renderLibrary();
      } catch (e) {
        showToast(e.message, "error");
      }
    };
  });
  document.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.onclick = async () => {
      const deckId = Number(btn.dataset.edit);
      const deck = state.decks.find((d) => d.id === deckId);
      if (!deck) return;
      openDeckEditModal(deck, async (payload) => {
        try {
          await api(`/api/decks/${deckId}`, {
            method: "PUT",
            body: JSON.stringify(payload),
          });
          showToast("Cập nhật bộ thẻ thành công.");
          await renderLibrary();
        } catch (e) {
          showToast(e.message, "error");
        }
      });
    };
  });
  document.querySelectorAll("[data-manage]").forEach((btn) => {
    btn.onclick = async () => {
      state.managingDeckId = Number(btn.dataset.manage);
      await renderDeckManager();
    };
  });
  if (state.managingDeckId) {
    await renderDeckManager();
  }
}

async function renderDeckManager() {
  const wrap = document.getElementById("studyWrap");
  if (!wrap || !state.managingDeckId) return;
  const cards = await api(`/api/decks/${state.managingDeckId}/cards`);
  const deck = state.decks.find((d) => d.id === state.managingDeckId);
  wrap.innerHTML = `
    <div class="panel form-panel">
      <h3>Quản lý thẻ - ${esc(deck?.title || "")}</h3>
      <p class="muted">Sửa trực tiếp từng thẻ hoặc xóa thẻ không cần thiết.</p>
      <div id="manageCardsWrap"></div>
      <div class="card-actions">
        <button id="addCardToDeckBtn">+ Thêm thẻ trống</button>
      </div>
    </div>
  `;
  const mWrap = document.getElementById("manageCardsWrap");
  mWrap.innerHTML = cards.length
    ? cards
        .map(
          (card, idx) => `
      <div class="card-item" data-card-id="${card.id}">
        <div class="index">${idx + 1} - ID ${card.id}</div>
        <div class="card-grid">
          <div class="field"><label>Thuật ngữ</label><input data-key="term" value="${esc(card.term || "")}" /></div>
          <div class="field"><label>Định nghĩa</label><input data-key="definition" value="${esc(card.definition || "")}" /></div>
          <div class="field"><label>Phát âm</label><input data-key="pronunciation" value="${esc(card.pronunciation || "")}" /></div>
          <div class="field"><label>Loại từ</label><input data-key="word_type" value="${esc(card.word_type || "")}" /></div>
          <div class="field"><label>Ví dụ</label><input data-key="example" value="${esc(card.example || "")}" /></div>
          <div class="field"><label>Từ đồng nghĩa</label><input data-key="synonyms" value="${esc(card.synonyms || "")}" /></div>
        </div>
        <div class="deck-actions" style="margin-top:8px;">
          <button class="secondary-btn action-btn" data-save-card="${card.id}">Lưu sửa</button>
          <button class="danger-btn action-btn" data-delete-card="${card.id}">Xóa thẻ</button>
        </div>
      </div>
    `
        )
        .join("")
    : "<p class='muted'>Bộ này chưa có thẻ.</p>";

  document.querySelectorAll("[data-save-card]").forEach((btn) => {
    btn.onclick = async () => {
      const cardId = Number(btn.dataset.saveCard);
      const block = document.querySelector(`[data-card-id="${cardId}"]`);
      const payload = {};
      block.querySelectorAll("input[data-key]").forEach((input) => {
        payload[input.dataset.key] = input.value;
      });
      await api(`/api/cards/${cardId}`, { method: "PUT", body: JSON.stringify(payload) });
      await refreshDecks();
      await renderDeckManager();
      showToast("Đã lưu thay đổi thẻ.");
    };
  });
  document.querySelectorAll("[data-delete-card]").forEach((btn) => {
    btn.onclick = async () => {
      const cardId = Number(btn.dataset.deleteCard);
      if (!confirm("Xóa thẻ này?")) return;
      await api(`/api/cards/${cardId}`, { method: "DELETE" });
      await refreshDecks();
      await renderDeckManager();
      showToast("Đã xóa thẻ.");
    };
  });

  document.getElementById("addCardToDeckBtn").onclick = async () => {
    await api(`/api/decks/${state.managingDeckId}/cards`, {
      method: "POST",
      body: JSON.stringify({
        cards: [{ term: "Thẻ mới", definition: "Nhập định nghĩa", pronunciation: "", word_type: "", example: "", synonyms: "" }],
      }),
    });
    await refreshDecks();
    await renderDeckManager();
    showToast("Đã thêm thẻ mới.");
  };
}

function renderStudy() {
  const wrap = document.getElementById("studyWrap");
  if (!state.selectedDeckId) return (wrap.innerHTML = "");
  if (!state.dueCards.length) {
    wrap.innerHTML = `<div class="panel study-box"><p class="ok">Không có thẻ đến hạn trong bộ này.</p></div>`;
    return;
  }
  const index = Math.min(state.studyIndex, state.dueCards.length - 1);
  const card = state.dueCards[index];
  wrap.innerHTML = `
    <div class="panel study-box">
      <div class="muted">Tiến độ ${index + 1}/${state.dueCards.length}</div>
      <div class="study-term">${card.term}</div>
      <div class="actions">
        <button class="secondary-btn" style="width:auto;padding:0 16px;" id="flipBtn">Lật thẻ</button>
      </div>
      <div id="back"></div>
    </div>
  `;
  document.getElementById("flipBtn").onclick = () => {
    state.showBack = true;
    const back = document.getElementById("back");
    back.innerHTML = `
      <p><b>Định nghĩa:</b> ${card.definition}</p>
      <p><b>Phát âm:</b> ${card.pronunciation || "-"}</p>
      <p><b>Loại từ:</b> ${card.word_type || "-"}</p>
      <p><b>Ví dụ:</b> ${card.example || "-"}</p>
      <p><b>Từ đồng nghĩa:</b> ${card.synonyms || "-"}</p>
      <div class="actions">
        <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="Kho">Khó</button>
        <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="Trung binh">Trung bình</button>
        <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="De">Dễ</button>
      </div>
    `;
    back.querySelectorAll("[data-rate]").forEach((btn) => {
      btn.onclick = async () => {
        const map = { Kho: "Khó", "Trung binh": "Trung bình", De: "Dễ" };
        await api(`/api/cards/${card.id}/review`, {
          method: "POST",
          body: JSON.stringify({ rating: map[btn.dataset.rate] }),
        });
        state.studyIndex += 1;
        state.showBack = false;
        state.dueCards = await api(`/api/decks/${state.selectedDeckId}/due-cards`);
        renderStudy();
      };
    });
  };
}

async function refreshDecks() {
  state.decks = await api("/api/decks");
}

async function renderPage() {
  try {
    if (state.page === "home") return await renderHome();
    if (state.page === "create") return await renderCreate();
    return await renderLibrary();
  } catch (e) {
    contentEl.innerHTML = `<div class="panel"><p class="error">${e.message}</p></div>`;
  }
}

function goPage(page) {
  state.page = page;
  document.querySelectorAll(".menu-btn").forEach((b) => b.classList.remove("active"));
  const active = [...document.querySelectorAll(".menu-btn")].find((b) => b.dataset.page === page);
  if (active) active.classList.add("active");
  renderPage();
}

ensureUiOverlays();
renderPage();
