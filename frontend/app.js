const API_KEYS_STORAGE = "openquiz_local_api_keys";
const STUDY_MODE_STORAGE = "openquiz_study_mode";
const TTS_VOICE_STORAGE = "openquiz_tts_voice";

let _ttsVoicesListenerAttached = false;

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
  jumpToDeckStudy: null,
};

function getStudyMode() {
  try {
    const v = localStorage.getItem(STUDY_MODE_STORAGE);
    if (v === "mcq" || v === "written" || v === "flashcard") return v;
  } catch {}
  return "flashcard";
}

function setStudyMode(v) {
  localStorage.setItem(STUDY_MODE_STORAGE, v);
}

function sm2Snapshot(card) {
  const n = card.n ?? card.repetitions ?? 0;
  const ef = Number(card.ef ?? card.easiness ?? 2.5);
  const ivl = card.interval ?? 1;
  const next = card.next_review_date || "—";
  const reviews = card.total_reviews ?? 0;
  const lq = card.last_quality;
  return { n, ef, ivl, next, reviews, lq };
}

function fillTtsVoiceSelect(selectEl) {
  if (!selectEl || !window.speechSynthesis) return;
  const voices = speechSynthesis.getVoices();
  const saved = localStorage.getItem(TTS_VOICE_STORAGE) || "";
  selectEl.innerHTML = "";
  const def = document.createElement("option");
  def.value = "";
  def.textContent = "Mặc định trình duyệt";
  selectEl.appendChild(def);
  const sorted = [...voices].sort((a, b) => `${a.lang || ""}${a.name}`.localeCompare(`${b.lang || ""}${b.name}`));
  sorted.forEach((v) => {
    const o = document.createElement("option");
    o.value = v.voiceURI;
    o.textContent = `${v.name} — ${v.lang || "?"}`;
    selectEl.appendChild(o);
  });
  if (saved && sorted.some((v) => v.voiceURI === saved)) selectEl.value = saved;
  else selectEl.value = "";
}

function bindTtsVoiceSelect(selectEl) {
  if (!selectEl || !window.speechSynthesis) return;
  if (!_ttsVoicesListenerAttached) {
    _ttsVoicesListenerAttached = true;
    speechSynthesis.addEventListener("voiceschanged", () => {
      const el = document.getElementById("ttsVoiceSelect");
      if (el) fillTtsVoiceSelect(el);
    });
  }
  fillTtsVoiceSelect(selectEl);
  selectEl.onchange = () => localStorage.setItem(TTS_VOICE_STORAGE, selectEl.value);
}

function applySavedVoiceToUtterance(u) {
  if (!window.speechSynthesis || !u) return;
  const uri = localStorage.getItem(TTS_VOICE_STORAGE);
  if (!uri) return;
  const v = speechSynthesis.getVoices().find((x) => x.voiceURI === uri);
  if (v) u.voice = v;
}

function speakStudyCard(card) {
  if (!window.speechSynthesis) {
    showToast("Trình duyệt không hỗ trợ đọc phát âm (Web Speech).", "error");
    return;
  }
  window.speechSynthesis.cancel();
  const term = (card.term || "").trim();
  const pron = (card.pronunciation || "").trim();
  const parts = [];
  if (term) parts.push(term);
  if (pron) parts.push(pron);
  const text = parts.join(". ") || term;
  if (!text.trim()) {
    showToast("Không có nội dung để đọc.", "error");
    return;
  }
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 0.9;
  applySavedVoiceToUtterance(u);
  window.speechSynthesis.speak(u);
}

function attachStudyToolbar(card, onModeChange) {
  const sel = document.getElementById("studyModeSelect");
  const voiceSel = document.getElementById("ttsVoiceSelect");
  const speakBtn = document.getElementById("studySpeakBtn");
  if (sel) {
    sel.value = getStudyMode();
    sel.onchange = () => {
      setStudyMode(sel.value);
      onModeChange();
    };
  }
  bindTtsVoiceSelect(voiceSel);
  if (speakBtn) speakBtn.onclick = () => speakStudyCard(card);
}

function loadStoredApiKeys() {
  try {
    const raw = localStorage.getItem(API_KEYS_STORAGE);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function getApiKeyForProvider(provider) {
  const k = loadStoredApiKeys()[provider];
  return typeof k === "string" ? k : "";
}

function persistApiKey(provider, apiKey) {
  const trimmed = String(apiKey || "").trim();
  if (!trimmed) return;
  const all = loadStoredApiKeys();
  all[provider] = trimmed;
  localStorage.setItem(API_KEYS_STORAGE, JSON.stringify(all));
}

function emptyDraftCard() {
  return {
    card_type: "flashcard",
    term: "",
    definition: "",
    pronunciation: "",
    word_type: "",
    example: "",
    synonyms: "",
    mcq_distractors: ["", "", ""],
  };
}

function parseMcqDistractors(card) {
  let d = card.mcq_distractors;
  if (typeof d === "string") {
    try {
      d = JSON.parse(d);
    } catch {
      d = [];
    }
  }
  if (!Array.isArray(d)) return [];
  return d.map((x) => String(x).trim());
}

function normalizeMcqTriple(card) {
  const d = parseMcqDistractors(card);
  const out = [...d];
  while (out.length < 3) out.push("");
  return out.slice(0, 3);
}

function isMcqCard(card) {
  return String(card.card_type || "flashcard").toLowerCase() === "mcq";
}

function shuffleMcqChoices(correct, wrongThree) {
  const opts = [
    { text: correct, correct: true },
    ...wrongThree.map((t) => ({ text: t, correct: false })),
  ];
  for (let i = opts.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [opts[i], opts[j]] = [opts[j], opts[i]];
  }
  return opts;
}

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
    if (!category) {
      showToast("Danh mục (môn học) không được để trống.", "error");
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

function renderHomeTemplate(stats, dueCards) {
  const rows =
    dueCards && dueCards.length
      ? dueCards
          .map((c) => {
            const sm = sm2Snapshot(c);
            const termPrev = (c.term || "").trim().slice(0, 80);
            const deck = esc(c.deck_title || "");
            return `
            <tr data-card-row="${c.id}">
              <td class="due-deck">${deck}</td>
              <td class="due-term">${esc(termPrev)}${(c.term || "").length > 80 ? "…" : ""}</td>
              <td class="due-sm2 muted"><span title="Số lần ôn đúng SM-2">n=${sm.n}</span> · EF=${sm.ef.toFixed(2)} · ${sm.ivl}d · ${esc(String(sm.next))}</td>
              <td><button type="button" class="secondary-btn action-btn due-study-btn" data-deck-id="${c.deck_id}">Học bộ</button></td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="4" class="muted" style="padding:14px;">Không có thẻ đến hạn (mọi thẻ đã xếp lịch sau hôm nay).</td></tr>`;

  return `
    <div class="home-layout">
      <div class="left-col">
        <div class="panel activity-card">
          <h3>Hoạt động học tập</h3>
          <div class="metric-row">
            <div class="small-metric"><div class="v">${stats.due_today}</div><div class="l">Thẻ đến hạn hôm nay</div></div>
            <div class="small-metric"><div class="v">${stats.cards}</div><div class="l">Tổng thẻ</div></div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px;">
            <button class="primary-btn" data-go-create>Tạo Bộ Thẻ</button>
            <button class="secondary-btn" data-go-library>Thư viện</button>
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
        <div class="panel section-block" style="padding:14px;">
          <div class="section-head">
            <h4 style="margin:0;">Thẻ cần ôn (đến hạn hôm nay hoặc trước)</h4>
            <span class="muted" style="font-size:13px;">SM-2: n, EF, khoảng cách, ngày ôn tiếp</span>
          </div>
          <div class="due-table-wrap">
            <table class="due-table">
              <thead><tr><th>Bộ thẻ</th><th>Mặt trước / câu hỏi</th><th>Tiến độ SM-2</th><th></th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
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
      <div class="field"><label>Tiêu đề <span class="req">*</span></label><input id="deckTitle" placeholder="VD: Từ vựng HSK 3 — Bài 1" /></div>
      <div class="field"><label>Mô tả (tuỳ chọn)</label><textarea id="deckDescription" placeholder="Ghi chú ngắn cho bộ thẻ..."></textarea></div>
      <div class="field"><label>Danh mục / môn học <span class="req">*</span></label><input id="deckCategory" placeholder="VD: Tiếng Trung, HSK, IELTS..." /></div>
      <div class="field">
        <label>Nhà cung cấp AI</label>
        <select id="provider">
          <option>Gemini</option>
          <option selected>ChatGPT</option>
          <option>Groq</option>
          <option>Grok</option>
        </select>
      </div>
      <div class="field"><label id="apiLabel">OpenAI API Key</label><input id="apiKey" type="password" placeholder="Lưu cục bộ trên trình duyệt sau khi nhập" autocomplete="off" /></div>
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

function syncDraftCardsFromDom() {
  const wrap = document.getElementById("cardsWrap");
  if (!wrap) return;
  wrap.querySelectorAll("select[data-idx][data-key]").forEach((el) => {
    const idx = Number(el.dataset.idx);
    if (!state.draftCards[idx]) return;
    state.draftCards[idx][el.dataset.key] = el.value;
  });
  wrap.querySelectorAll("input[data-idx][data-key]").forEach((el) => {
    const idx = Number(el.dataset.idx);
    const key = el.dataset.key;
    if (!state.draftCards[idx]) return;
    state.draftCards[idx][key] = el.value;
  });
  wrap.querySelectorAll("input[data-idx][data-mcq-slot]").forEach((el) => {
    const idx = Number(el.dataset.idx);
    const slot = Number(el.dataset.mcqSlot);
    if (!state.draftCards[idx]) return;
    if (!Array.isArray(state.draftCards[idx].mcq_distractors)) {
      state.draftCards[idx].mcq_distractors = ["", "", ""];
    }
    state.draftCards[idx].mcq_distractors[slot] = el.value;
  });
}

function renderCardsForm() {
  const wrap = document.getElementById("cardsWrap");
  if (!wrap) return;
  wrap.innerHTML = "";
  state.draftCards.forEach((card, idx) => {
    const ctype = card.card_type === "mcq" ? "mcq" : "flashcard";
    const triple = normalizeMcqTriple(card);
    const block = document.createElement("div");
    block.className = "card-item";
    block.innerHTML = `
      <div class="card-draft-head">
        <span class="index">Thẻ ${idx + 1}</span>
        <select class="card-type-select" data-idx="${idx}" data-key="card_type">
          <option value="flashcard" ${ctype === "flashcard" ? "selected" : ""}>Thuật ngữ / định nghĩa</option>
          <option value="mcq" ${ctype === "mcq" ? "selected" : ""}>Trắc nghiệm (ABCD)</option>
        </select>
        <button type="button" class="danger-btn action-btn remove-draft-btn">Xóa dòng</button>
      </div>
      ${
        ctype === "flashcard"
          ? `
      <div class="card-grid">
        <div class="field"><label>Thuật ngữ <span class="req">*</span></label><input data-idx="${idx}" data-key="term" value="${esc(card.term || "")}" /></div>
        <div class="field"><label>Định nghĩa <span class="req">*</span></label><input data-idx="${idx}" data-key="definition" value="${esc(card.definition || "")}" /></div>
        <div class="field"><label>Cách phát âm</label><input data-idx="${idx}" data-key="pronunciation" value="${esc(card.pronunciation || "")}" /></div>
        <div class="field"><label>Loại từ</label><input data-idx="${idx}" data-key="word_type" value="${esc(card.word_type || "")}" /></div>
        <div class="field"><label>Ví dụ</label><input data-idx="${idx}" data-key="example" value="${esc(card.example || "")}" /></div>
        <div class="field"><label>Từ đồng nghĩa</label><input data-idx="${idx}" data-key="synonyms" value="${esc(card.synonyms || "")}" /></div>
      </div>`
          : `
      <div class="card-grid">
        <div class="field" style="grid-column:1/-1;"><label>Câu hỏi <span class="req">*</span></label><input data-idx="${idx}" data-key="term" value="${esc(card.term || "")}" /></div>
        <div class="field" style="grid-column:1/-1;"><label>Đáp án đúng <span class="req">*</span></label><input data-idx="${idx}" data-key="definition" value="${esc(card.definition || "")}" /></div>
        <div class="field"><label>Phương án sai 1 <span class="req">*</span></label><input data-idx="${idx}" data-mcq-slot="0" value="${esc(triple[0] || "")}" /></div>
        <div class="field"><label>Phương án sai 2 <span class="req">*</span></label><input data-idx="${idx}" data-mcq-slot="1" value="${esc(triple[1] || "")}" /></div>
        <div class="field" style="grid-column:1/-1;"><label>Phương án sai 3 <span class="req">*</span></label><input data-idx="${idx}" data-mcq-slot="2" value="${esc(triple[2] || "")}" /></div>
      </div>`
      }
    `;
    wrap.appendChild(block);

    block.querySelector(".remove-draft-btn").onclick = () => {
      state.draftCards.splice(idx, 1);
      renderCardsForm();
    };

    block.querySelectorAll("select[data-key='card_type']").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const i = Number(e.target.dataset.idx);
        state.draftCards[i].card_type = e.target.value;
        if (!Array.isArray(state.draftCards[i].mcq_distractors)) {
          state.draftCards[i].mcq_distractors = ["", "", ""];
        }
        renderCardsForm();
      });
    });

    block.querySelectorAll("input[data-key]").forEach((el) => {
      el.addEventListener("input", (e) => {
        const target = e.target;
        const i = Number(target.dataset.idx);
        state.draftCards[i][target.dataset.key] = target.value;
      });
    });
    block.querySelectorAll("input[data-mcq-slot]").forEach((el) => {
      el.addEventListener("input", (e) => {
        const target = e.target;
        const i = Number(target.dataset.idx);
        const slot = Number(target.dataset.mcqSlot);
        if (!Array.isArray(state.draftCards[i].mcq_distractors)) {
          state.draftCards[i].mcq_distractors = ["", "", ""];
        }
        state.draftCards[i].mcq_distractors[slot] = target.value;
      });
    });
  });
}

async function renderHome() {
  const [stats, dueCards] = await Promise.all([api("/api/dashboard"), api("/api/cards/due")]);
  contentEl.innerHTML = renderHomeTemplate(stats, dueCards);
  document.querySelector("[data-go-create]").onclick = () => goPage("create");
  document.querySelector("[data-go-library]").onclick = () => goPage("library");
  document.querySelectorAll(".due-study-btn").forEach((btn) => {
    btn.onclick = () => {
      state.jumpToDeckStudy = Number(btn.dataset.deckId);
      goPage("library");
    };
  });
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
    state.draftCards = [emptyDraftCard(), emptyDraftCard()];
  }
  contentEl.innerHTML = createPageTemplate();
  renderCardsForm();

  const providerEl = document.getElementById("provider");
  const apiKeyEl = document.getElementById("apiKey");
  const apiLabelEl = document.getElementById("apiLabel");
  const applyProviderLabel = () => {
    const map = {
      Gemini: "Gemini API Key",
      ChatGPT: "OpenAI API Key",
      Groq: "Groq API Key",
      Grok: "xAI API Key",
    };
    apiLabelEl.textContent = map[providerEl.value];
  };
  applyProviderLabel();
  apiKeyEl.value = getApiKeyForProvider(providerEl.value);
  providerEl.addEventListener("change", () => {
    applyProviderLabel();
    apiKeyEl.value = getApiKeyForProvider(providerEl.value);
  });
  apiKeyEl.addEventListener("blur", () => {
    persistApiKey(providerEl.value, apiKeyEl.value);
  });

  document.getElementById("addRowBtn").onclick = () => {
    state.draftCards.push(emptyDraftCard());
    renderCardsForm();
  };

  document.getElementById("saveDeckBtn").onclick = async () => {
    const title = document.getElementById("deckTitle").value.trim();
    const description = document.getElementById("deckDescription").value.trim();
    const category = document.getElementById("deckCategory").value.trim();
    const msg = document.getElementById("deckMsg");
    if (!title) {
      msg.className = "error";
      msg.textContent = "Tiêu đề bộ thẻ là bắt buộc.";
      showToast(msg.textContent, "error");
      return;
    }
    if (!category) {
      msg.className = "error";
      msg.textContent = "Danh mục (môn học) là bắt buộc.";
      showToast(msg.textContent, "error");
      return;
    }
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
      persistApiKey(providerEl.value, apiKeyEl.value);
      const out = await api("/api/ai/generate", {
        method: "POST",
        body: JSON.stringify({
          provider: providerEl.value,
          apiKey: apiKeyEl.value.trim(),
          content,
        }),
      });
      state.draftCards = out.cards.map((c) => ({
        ...emptyDraftCard(),
        term: c.term || "",
        definition: c.definition || "",
        pronunciation: c.pronunciation || "",
        word_type: c.word_type || "",
        example: c.example || "",
        synonyms: c.synonyms || "",
        card_type: "flashcard",
      }));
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
    const deckMsg = document.getElementById("deckMsg");
    syncDraftCardsFromDom();

    const validateDraftRows = () => {
      if (!state.draftCards.length) {
        return "Thêm ít nhất một thẻ trước khi lưu.";
      }
      for (let i = 0; i < state.draftCards.length; i++) {
        const c = state.draftCards[i];
        const t = (c.term || "").trim();
        const d = (c.definition || "").trim();
        if (!t || !d) {
          return `Thẻ ${i + 1}: điền đủ thuật ngữ/câu hỏi và định nghĩa/đáp án đúng.`;
        }
        if (c.card_type === "mcq") {
          const tri = normalizeMcqTriple(c);
          if (!tri[0] || !tri[1] || !tri[2]) {
            return `Thẻ ${i + 1} (trắc nghiệm): cần đủ 3 phương án sai để tạo đủ 4 lựa chọn A–D.`;
          }
        }
      }
      return "";
    };

    const rowErr = validateDraftRows();
    if (rowErr) {
      msg.className = "error";
      msg.textContent = rowErr;
      showToast(rowErr, "error");
      return;
    }

    if (!state.selectedDeckId) {
      const title = document.getElementById("deckTitle").value.trim();
      const category = document.getElementById("deckCategory").value.trim();
      if (!title || !category) {
        msg.className = "error";
        msg.textContent =
          "Bắt buộc có tiêu đề và danh mục (môn học) trước khi lưu thẻ — điền ở ô phía trên hoặc bấm «Lưu bộ thẻ».";
        showToast(msg.textContent, "error");
        return;
      }
      try {
        const description = document.getElementById("deckDescription").value.trim();
        const out = await api("/api/decks", {
          method: "POST",
          body: JSON.stringify({ title, description, category }),
        });
        state.selectedDeckId = out.id;
        deckMsg.className = "ok";
        deckMsg.textContent = `Đã tạo bộ thẻ ID ${out.id}.`;
        await refreshDecks();
      } catch (e) {
        msg.className = "error";
        msg.textContent = e.message;
        showToast(e.message, "error");
        return;
      }
    }

    try {
      const payloadCards = state.draftCards.map((c) => {
        const base = {
          card_type: c.card_type === "mcq" ? "mcq" : "flashcard",
          term: (c.term || "").trim(),
          definition: (c.definition || "").trim(),
          pronunciation: (c.pronunciation || "").trim(),
          word_type: (c.word_type || "").trim(),
          example: (c.example || "").trim(),
          synonyms: (c.synonyms || "").trim(),
        };
        if (base.card_type === "mcq") {
          base.mcq_distractors = normalizeMcqTriple(c);
        }
        return base;
      });
      const out = await api(`/api/decks/${state.selectedDeckId}/cards`, {
        method: "POST",
        body: JSON.stringify({ cards: payloadCards }),
      });
      if (!out.saved) {
        msg.className = "error";
        msg.textContent =
          "Không lưu được thẻ nào: kiểm tra lại thẻ flashcard (thuật ngữ + định nghĩa) hoặc MCQ (đủ 3 phương án sai).";
        showToast(msg.textContent, "error");
        return;
      }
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
          <span>${d.card_count} thẻ</span>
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

  if (state.jumpToDeckStudy != null) {
    const did = state.jumpToDeckStudy;
    state.jumpToDeckStudy = null;
    state.selectedDeckId = did;
    state.studyIndex = 0;
    state.showBack = false;
    state.dueCards = await api(`/api/decks/${did}/due-cards`);
    renderStudy();
    document.getElementById("studyWrap")?.scrollIntoView({ behavior: "smooth", block: "start" });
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
        .map((card, idx) => {
          const ctype = isMcqCard(card) ? "mcq" : "flashcard";
          const triple = normalizeMcqTriple(card);
          return `
      <div class="card-item" data-card-id="${card.id}">
        <div class="card-draft-head">
          <span class="index">${idx + 1} · ID ${card.id}</span>
          <select class="manage-ctype">
            <option value="flashcard" ${ctype === "flashcard" ? "selected" : ""}>Thuật ngữ / định nghĩa</option>
            <option value="mcq" ${ctype === "mcq" ? "selected" : ""}>Trắc nghiệm (ABCD)</option>
          </select>
        </div>
        <div class="manage-flash card-grid" style="display:${ctype === "flashcard" ? "grid" : "none"}">
          <div class="field"><label>Thuật ngữ</label><input data-key="term" value="${esc(card.term || "")}" /></div>
          <div class="field"><label>Định nghĩa</label><input data-key="definition" value="${esc(card.definition || "")}" /></div>
          <div class="field"><label>Phát âm</label><input data-key="pronunciation" value="${esc(card.pronunciation || "")}" /></div>
          <div class="field"><label>Loại từ</label><input data-key="word_type" value="${esc(card.word_type || "")}" /></div>
          <div class="field"><label>Ví dụ</label><input data-key="example" value="${esc(card.example || "")}" /></div>
          <div class="field"><label>Từ đồng nghĩa</label><input data-key="synonyms" value="${esc(card.synonyms || "")}" /></div>
        </div>
        <div class="manage-mcq card-grid" style="display:${ctype === "mcq" ? "grid" : "none"}">
          <div class="field" style="grid-column:1/-1;"><label>Câu hỏi</label><input data-key="term" value="${esc(card.term || "")}" /></div>
          <div class="field" style="grid-column:1/-1;"><label>Đáp án đúng</label><input data-key="definition" value="${esc(card.definition || "")}" /></div>
          <div class="field"><label>Phương án sai 1</label><input data-mcq-slot="0" value="${esc(triple[0] || "")}" /></div>
          <div class="field"><label>Phương án sai 2</label><input data-mcq-slot="1" value="${esc(triple[1] || "")}" /></div>
          <div class="field" style="grid-column:1/-1;"><label>Phương án sai 3</label><input data-mcq-slot="2" value="${esc(triple[2] || "")}" /></div>
        </div>
        <div class="deck-actions" style="margin-top:8px;">
          <button class="secondary-btn action-btn" data-save-card="${card.id}">Lưu sửa</button>
          <button class="danger-btn action-btn" data-delete-card="${card.id}">Xóa thẻ</button>
        </div>
      </div>`;
        })
        .join("")
    : "<p class='muted'>Bộ này chưa có thẻ.</p>";

  document.querySelectorAll(".manage-ctype").forEach((sel) => {
    const block = sel.closest("[data-card-id]");
    if (!block) return;
    const flash = block.querySelector(".manage-flash");
    const mcq = block.querySelector(".manage-mcq");
    const syncVisibility = () => {
      const v = sel.value;
      flash.style.display = v === "flashcard" ? "grid" : "none";
      mcq.style.display = v === "mcq" ? "grid" : "none";
    };
    sel.addEventListener("change", syncVisibility);
    syncVisibility();
  });

  document.querySelectorAll("[data-save-card]").forEach((btn) => {
    btn.onclick = async () => {
      const cardId = Number(btn.dataset.saveCard);
      const block = document.querySelector(`[data-card-id="${cardId}"]`);
      const ctype = block.querySelector(".manage-ctype").value === "mcq" ? "mcq" : "flashcard";
      const scope = ctype === "mcq" ? block.querySelector(".manage-mcq") : block.querySelector(".manage-flash");
      const payload = { card_type: ctype };
      scope.querySelectorAll("input[data-key]").forEach((input) => {
        payload[input.dataset.key] = input.value;
      });
      if (ctype === "mcq") {
        const distractors = ["", "", ""];
        scope.querySelectorAll("input[data-mcq-slot]").forEach((input) => {
          distractors[Number(input.dataset.mcqSlot)] = input.value;
        });
        payload.mcq_distractors = distractors;
      } else {
        payload.mcq_distractors = [];
      }
      try {
        await api(`/api/cards/${cardId}`, { method: "PUT", body: JSON.stringify(payload) });
        await refreshDecks();
        await renderDeckManager();
        showToast("Đã lưu thay đổi thẻ.");
      } catch (e) {
        showToast(e.message, "error");
      }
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
    const stub = { ...emptyDraftCard(), term: "Thuật ngữ mới", definition: "Định nghĩa mới" };
    await api(`/api/decks/${state.managingDeckId}/cards`, {
      method: "POST",
      body: JSON.stringify({ cards: [stub] }),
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
  const mode = getStudyMode();
  const letters = ["A", "B", "C", "D"];
  const wrong = parseMcqDistractors(card);
  const defTrim = String(card.definition || "").trim();
  const useMcq = isMcqCard(card) && wrong.length === 3 && wrong.every(Boolean) && defTrim;

  const sm = sm2Snapshot(card);
  const sm2Html = `<div class="sm2-bar muted">SM-2 · n=<b>${sm.n}</b> · EF=<b>${sm.ef.toFixed(2)}</b> · khoảng <b>${sm.ivl}</b> ngày · ôn tiếp <b>${esc(String(sm.next))}</b> · lượt đánh giá <b>${sm.reviews}</b>${sm.lq != null ? ` · q cuối=<b>${sm.lq}</b>` : ""}</div>`;

  const toolbarHtml = `
    <div class="study-toolbar">
      <div class="study-toolbar-row">
        <label class="muted" for="studyModeSelect">Chế độ</label>
        <select id="studyModeSelect" class="study-mode-select">
          <option value="flashcard">Lật thẻ</option>
          <option value="mcq">Trắc nghiệm ABCD</option>
          <option value="written">Tự luận</option>
        </select>
        <label class="muted" for="ttsVoiceSelect">Giọng đọc</label>
        <select id="ttsVoiceSelect" class="study-mode-select tts-voice-select" title="Web Speech — danh sách do trình duyệt/HĐH cung cấp"></select>
        <button type="button" class="secondary-btn action-btn" id="studySpeakBtn">🔊 Nghe</button>
      </div>
      ${sm2Html}
    </div>`;

  const submitRating = async (ratingVi) => {
    await api(`/api/cards/${card.id}/review`, {
      method: "POST",
      body: JSON.stringify({ rating: ratingVi }),
    });
    state.studyIndex += 1;
    state.showBack = false;
    state.dueCards = await api(`/api/decks/${state.selectedDeckId}/due-cards`);
    renderStudy();
  };

  const bindRating = (container) => {
    container.querySelectorAll("[data-rate]").forEach((btn) => {
      btn.onclick = async () => {
        const map = { Kho: "Khó", "Trung binh": "Trung bình", De: "Dễ" };
        await submitRating(map[btn.dataset.rate]);
      };
    });
  };

  const rerun = () => renderStudy();

  if (mode === "mcq" && useMcq) {
    const choices = shuffleMcqChoices(defTrim, wrong);
    wrap.innerHTML =
      toolbarHtml +
      `
    <div class="panel study-box">
      <div class="muted">Tiến độ ${index + 1}/${state.dueCards.length} · Trắc nghiệm</div>
      <div class="study-term study-mcq-q">${esc(card.term)}</div>
      <div id="mcqOpts" class="mcq-grid"></div>
      <div id="mcqFoot"></div>
    </div>`;
    attachStudyToolbar(card, rerun);
    const optsRoot = document.getElementById("mcqOpts");
    const foot = document.getElementById("mcqFoot");
    choices.forEach((ch, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mcq-opt-btn secondary-btn";
      btn.innerHTML = `<span class="mcq-letter">${letters[i]}</span><span class="mcq-text">${esc(ch.text)}</span>`;
      btn.onclick = () => {
        optsRoot.querySelectorAll("button").forEach((b) => {
          b.disabled = true;
        });
        btn.classList.remove("secondary-btn");
        btn.classList.add(ch.correct ? "mcq-correct" : "mcq-wrong");
        choices.forEach((c2, j) => {
          if (c2.correct) {
            const b = optsRoot.querySelectorAll("button")[j];
            b.classList.remove("secondary-btn");
            b.classList.add("mcq-correct");
          }
        });
        foot.innerHTML = `
          <p class="muted" style="margin-top:12px;">Đáp án đúng: <b>${esc(defTrim)}</b></p>
          <div class="actions" style="margin-top:12px;">
            <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="Kho">Khó</button>
            <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="Trung binh">Trung bình</button>
            <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="De">Dễ</button>
          </div>`;
        bindRating(foot);
      };
      optsRoot.appendChild(btn);
    });
    return;
  }

  if (mode === "written") {
    wrap.innerHTML =
      toolbarHtml +
      `
    <div class="panel study-box">
      <div class="muted">Tiến độ ${index + 1}/${state.dueCards.length} · Tự luận</div>
      <div class="study-term study-mcq-q">${esc(card.term)}</div>
      <div class="actions written-row">
        <input id="writtenInput" class="written-input" type="text" placeholder="Nhập đáp án (ví dụ: nghĩa tiếng Việt, pinyin...)" autocomplete="off" />
      </div>
      <div class="actions">
        <button type="button" class="secondary-btn" style="width:auto;padding:0 16px;" id="writtenRevealBtn">Xem đáp án &amp; đánh giá SM-2</button>
      </div>
      <div id="writtenBack"></div>
    </div>`;
    attachStudyToolbar(card, rerun);
    const inp = document.getElementById("writtenInput");
    document.getElementById("writtenRevealBtn").onclick = () => {
      const guess = (inp.value || "").trim().toLowerCase();
      const target = defTrim.toLowerCase();
      const okGuess = guess && target && (target.includes(guess) || guess.includes(target));
      const back = document.getElementById("writtenBack");
      back.innerHTML = `
        <div class="written-answer-block">
          <p><b>Đáp án:</b> ${esc(card.definition)}</p>
          <p><b>Phát âm:</b> ${esc(card.pronunciation || "—")}</p>
          ${okGuess ? `<p class="ok">Khớp một phần — hãy tự chọn mức độ nhớ bên dưới.</p>` : `<p class="muted">So khớp đơn giản; hãy trung thực chọn Khó / Trung bình / Dễ để SM-2 học đúng.</p>`}
          <div class="actions" style="margin-top:12px;">
            <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="Kho">Khó</button>
            <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="Trung binh">Trung bình</button>
            <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="De">Dễ</button>
          </div>
        </div>`;
      bindRating(back);
    };
    inp.onkeydown = (e) => {
      if (e.key === "Enter") document.getElementById("writtenRevealBtn").click();
    };
    return;
  }

  const flashSubtitle =
    mode === "mcq" && !useMcq ? " · Không đủ dữ liệu MCQ — đang dùng lật thẻ" : "";

  wrap.innerHTML =
    toolbarHtml +
    `
    <div class="panel study-box">
      <div class="muted">Tiến độ ${index + 1}/${state.dueCards.length}${flashSubtitle}</div>
      <div class="study-term">${esc(card.term)}</div>
      <div class="actions">
        <button class="secondary-btn" style="width:auto;padding:0 16px;" id="flipBtn">Lật thẻ</button>
      </div>
      <div id="back"></div>
    </div>
  `;
  attachStudyToolbar(card, rerun);
  document.getElementById("flipBtn").onclick = () => {
    state.showBack = true;
    const back = document.getElementById("back");
    back.innerHTML = `
      <p><b>Định nghĩa:</b> ${esc(card.definition)}</p>
      <p><b>Phát âm:</b> ${esc(card.pronunciation || "-")}</p>
      <p><b>Loại từ:</b> ${esc(card.word_type || "-")}</p>
      <p><b>Ví dụ:</b> ${esc(card.example || "-")}</p>
      <p><b>Từ đồng nghĩa:</b> ${esc(card.synonyms || "-")}</p>
      <div class="actions">
        <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="Kho">Khó</button>
        <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="Trung binh">Trung bình</button>
        <button class="primary-btn" style="width:auto;padding:0 14px;" data-rate="De">Dễ</button>
      </div>
    `;
    bindRating(back);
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
