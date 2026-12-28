/* Image to Text PWA — UI controller (vanilla ES modules, no build step). */

import * as db from "./db.js";
import {
  DEFAULT_HISTORY_LIMIT,
  DEFAULT_MODEL,
  MAX_HISTORY_LIMIT,
  MODELS,
  OcrError,
  extractText,
  previewText,
} from "./ocr.js";

const SETTINGS_KEY = "imageToText.pwa.settings.v1";
const FIRST_RUN_KEY = "imageToText.pwa.firstRunDone";
const MAX_IMAGE_EDGE = 2400;
const MAX_FILE_BYTES = 30 * 1024 * 1024;
const REQUEST_TIMEOUT_S = 25;
const DEFAULT_SETTINGS = Object.freeze({
  apiKey: "",
  model: DEFAULT_MODEL,
  historyLimit: DEFAULT_HISTORY_LIMIT,
  normalizePersian: true,
});

const $ = (id) => document.getElementById(id);

const el = {
  html: document.documentElement,
  brandTitle: $("brandTitle"),
  brandSubtitle: $("brandSubtitle"),
  countPill: $("countPill"),
  installBtn: $("installBtn"),
  notesBtn: $("notesBtn"),
  newExtractBtn: $("newExtractBtn"),
  settingsBtn: $("settingsBtn"),
  offlineBanner: $("offlineBanner"),
  notesView: $("notesView"),
  extractView: $("extractView"),
  searchInput: $("searchInput"),
  listScroll: $("listScroll"),
  notesList: $("notesList"),
  emptyState: $("emptyState"),
  emptyTitle: document.querySelector("#emptyState h2"),
  emptyText: document.querySelector("#emptyState p"),
  emptyExtractBtn: $("emptyExtractBtn"),
  noResultsState: $("noResultsState"),
  noResultsText: $("noResultsText"),
  clearSearchBtn: $("clearSearchBtn"),
  backBtn: $("backBtn"),
  detailMeta: $("detailMeta"),
  copyStatus: $("copyStatus"),
  copyNoteBtn: $("copyNoteBtn"),
  deleteNoteBtn: $("deleteNoteBtn"),
  noteBody: $("noteBody"),
  detailEmpty: $("detailEmpty"),
  clearAllBtn: $("clearAllBtn"),
  keyCallout: $("keyCallout"),
  calloutSettingsBtn: $("calloutSettingsBtn"),
  dropzone: $("dropzone"),
  dropIdle: $("dropIdle"),
  dropPreview: $("dropPreview"),
  previewImg: $("previewImg"),
  previewFrame: $("previewFrame"),
  previewInfo: $("previewInfo"),
  cropOverlay: $("cropOverlay"),
  cropSelection: $("cropSelection"),
  cropHint: $("cropHint"),
  cropToggleBtn: $("cropToggleBtn"),
  applyCropBtn: $("applyCropBtn"),
  cancelCropBtn: $("cancelCropBtn"),
  restoreImageBtn: $("restoreImageBtn"),
  removeImageBtn: $("removeImageBtn"),
  changeImageBtn: $("changeImageBtn"),
  cameraBtn: $("cameraBtn"),
  galleryBtn: $("galleryBtn"),
  pasteBtn: $("pasteBtn"),
  cameraInput: $("cameraInput"),
  galleryInput: $("galleryInput"),
  extractBar: $("extractBar"),
  extractBtn: $("extractBtn"),
  cancelExtractBtn: $("cancelExtractBtn"),
  extractStatus: $("extractStatus"),
  extractError: $("extractError"),
  extractErrorTitle: $("extractErrorTitle"),
  extractErrorText: $("extractErrorText"),
  retryExtractBtn: $("retryExtractBtn"),
  resultCard: $("resultCard"),
  resultMeta: $("resultMeta"),
  resultText: $("resultText"),
  resultHint: $("resultHint"),
  resultToNotesBtn: $("resultToNotesBtn"),
  copyResultBtn: $("copyResultBtn"),
  newImageBtn: $("newImageBtn"),
  navItems: Array.from(document.querySelectorAll(".nav-item")),
  settingsDialog: $("settingsDialog"),
  settingsForm: $("settingsForm"),
  settingsCloseBtn: $("settingsCloseBtn"),
  settingsCancelBtn: $("settingsCancelBtn"),
  settingsSaveBtn: $("settingsSaveBtn"),
  apiKeyInput: $("apiKeyInput"),
  toggleKeyBtn: $("toggleKeyBtn"),
  testBtn: $("testBtn"),
  testStatus: $("testStatus"),
  modelSelect: $("modelSelect"),
  customModelInput: $("customModelInput"),
  modelNote: $("modelNote"),
  historyLimitInput: $("historyLimitInput"),
  limitPlus: $("limitPlus"),
  limitMinus: $("limitMinus"),
  limitHint: $("limitHint"),
  normalizeToggle: $("normalizeToggle"),
  confirmDialog: $("confirmDialog"),
  confirmTitle: $("confirmTitle"),
  confirmText: $("confirmText"),
  confirmOkBtn: $("confirmOkBtn"),
  confirmCancelBtn: $("confirmCancelBtn"),
  toast: $("toast"),
  toastText: $("toastText"),
  toastIcon: document.querySelector("#toast .toast-icon use"),
  srLive: $("srLive"),
};

const state = {
  settings: loadSettings(),
  notes: [],
  selectedId: null,
  search: "",
  tab: "notes",
  mobileView: "list",
  pendingImage: null,
  originalImage: null,
  isCropped: false,
  cropMode: false,
  cropRect: null,
  cropDragging: false,
  cropStart: null,
  result: null,
  busy: false,
  busyAbort: null,
  busyStatus: "",
  retryTimer: null,
  resultEditTimer: null,
  copyStatusTimer: null,
  toastTimer: null,
  installPrompt: null,
  testAbort: null,
  confirmResolver: null,
  offlineForced: false,
  // crop tool state
  crop: { active: false, startX: 0, startY: 0, width: 0, height: 0, originalSrc: null },
};

/* ==========================================================================
   settings persistence
   ========================================================================== */

function sanitizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_HISTORY_LIMIT;
  return Math.min(MAX_HISTORY_LIMIT, Math.max(0, Math.round(number)));
}

function sanitizeSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    apiKey: typeof source.apiKey === "string" ? source.apiKey.trim() : "",
    model:
      typeof source.model === "string" && source.model.trim()
        ? source.model.trim()
        : DEFAULT_MODEL,
    historyLimit:
      source.historyLimit === undefined || source.historyLimit === null
        ? DEFAULT_HISTORY_LIMIT
        : sanitizeLimit(source.historyLimit),
    normalizePersian: source.normalizePersian !== false,
  };
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return sanitizeSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function persistSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

/* ==========================================================================
   formatting helpers
   ========================================================================== */

const dateFormatter = new Intl.DateTimeFormat("fa-IR", {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatNumber(value) {
  const number = Number(value) || 0;
  try {
    return number.toLocaleString("fa-IR");
  } catch {
    return String(number);
  }
}

function formatDate(timestamp) {
  try {
    return dateFormatter.format(new Date(timestamp));
  } catch {
    return "";
  }
}

function formatSeconds(ms) {
  try {
    return (ms / 1000).toLocaleString("fa-IR", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  } catch {
    return String(Math.round(ms / 100) / 10);
  }
}

function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${formatNumber(size)} بایت`;
  if (size < 1024 * 1024) return `${formatNumber(Math.round(size / 1024))} کیلوبایت`;
  return `${(size / (1024 * 1024)).toLocaleString("fa-IR", { maximumFractionDigits: 1 })} مگابایت`;
}

function foldForSearch(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\u064a\u0649]/g, "\u06cc")
    .replace(/\u0643/g, "\u06a9");
}

function iconSvg(name, extraClass = "") {
  return `<svg class="icon${extraClass ? ` ${extraClass}` : ""}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

/* ==========================================================================
   toast / confirm / clipboard
   ========================================================================== */

function showToast(message, kind = "success") {
  const names = { success: "check", error: "alert", info: "info" };
  el.toastText.textContent = message;
  el.toastIcon.setAttribute("href", `#i-${names[kind] || "check"}`);
  el.toast.classList.toggle("is-error", kind === "error");
  el.toast.classList.toggle("is-info", kind === "info");
  el.toast.hidden = false;
  // Force a frame so the transition plays when re-showing an existing toast.
  requestAnimationFrame(() => el.toast.classList.add("is-visible"));
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.toast.classList.remove("is-visible");
    setTimeout(() => {
      if (!el.toast.classList.contains("is-visible")) el.toast.hidden = true;
    }, 220);
  }, 2800);
}

function announce(message) {
  el.srLive.textContent = "";
  requestAnimationFrame(() => {
    el.srLive.textContent = message;
  });
}

function confirmAction({ title, text, okLabel = "تأیید" }) {
  return new Promise((resolve) => {
    state.confirmResolver = resolve;
    el.confirmTitle.textContent = title;
    el.confirmText.textContent = text;
    el.confirmOkBtn.textContent = okLabel;
    el.confirmDialog.showModal();
    el.confirmCancelBtn.focus();
  });
}

function resolveConfirm(value) {
  if (el.confirmDialog.open) el.confirmDialog.close();
  const resolver = state.confirmResolver;
  state.confirmResolver = null;
  if (resolver) resolver(Boolean(value));
}

async function copyText(text) {
  const value = String(text ?? "");
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const helper = document.createElement("textarea");
    helper.value = value;
    helper.setAttribute("readonly", "");
    helper.style.position = "fixed";
    helper.style.top = "-1000px";
    helper.style.opacity = "0";
    document.body.appendChild(helper);
    helper.focus();
    helper.select();
    helper.setSelectionRange(0, helper.value.length);
    const ok = document.execCommand("copy");
    helper.remove();
    return ok;
  } catch {
    return false;
  }
}

/* ==========================================================================
   notes list + detail
   ========================================================================== */

function visibleNotes() {
  const query = foldForSearch(state.search.trim());
  if (!query) return state.notes;
  return state.notes.filter((note) => foldForSearch(note.text).includes(query));
}

function selectedNote() {
  return state.notes.find((note) => note.id === state.selectedId) || null;
}

function countNonEmptyLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .filter((line) => line.trim()).length;
}

function updateCountBadge(visible) {
  const limit = state.settings.historyLimit;
  el.countPill.classList.toggle("is-disabled", limit <= 0);
  const query = state.search.trim();
  if (limit <= 0) {
    const total = state.notes.length ? ` (${formatNumber(state.notes.length)} یادداشت قدیمی)` : "";
    el.countPill.textContent = `تاریخچه غیرفعال${total}`;
    el.countPill.title = "برای فعال‌کردن، سقف تاریخچه را در تنظیمات بیشتر از صفر کنید.";
    return;
  }
  const all = state.notes.length;
  const shown = visible.length;
  el.countPill.textContent = query
    ? `${formatNumber(shown)} از ${formatNumber(all)} یادداشت`
    : `${formatNumber(all)} از ${formatNumber(limit)} یادداشت`;
  el.countPill.title = query
    ? `${formatNumber(shown)} نتیجه از ${formatNumber(all)} یادداشت`
    : `${formatNumber(all)} یادداشت از حداکثر ${formatNumber(limit)} یادداشت`;
}

function renderList(visible) {
  const query = state.search.trim();
  const fragment = document.createDocumentFragment();

  for (const note of visible) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "note-item";
    button.dataset.id = String(note.id);
    button.setAttribute("role", "option");
    const selected = note.id === state.selectedId;
    button.setAttribute("aria-selected", selected ? "true" : "false");
    if (selected) button.classList.add("is-selected");
    button.title = previewText(note.text, 160);

    const lines = note.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const title = document.createElement("span");
    title.className = "note-title";
    title.dir = "auto";
    title.textContent = lines[0] || note.text;

    button.appendChild(title);

    const rest = lines.slice(1).join(" ").trim();
    if (rest) {
      const snippet = document.createElement("span");
      snippet.className = "note-snippet";
      snippet.dir = "auto";
      snippet.textContent = rest;
      button.appendChild(snippet);
    }

    const meta = document.createElement("span");
    meta.className = "note-meta";
    meta.textContent = `${formatDate(note.createdAt)} · ${formatNumber(note.text.length)} کاراکتر`;
    button.appendChild(meta);
    fragment.appendChild(button);
  }

  el.notesList.replaceChildren(fragment);

  const hasAny = state.notes.length > 0;
  const hasVisible = visible.length > 0;
  el.notesList.hidden = !hasVisible;
  el.emptyState.hidden = hasVisible || (hasAny && Boolean(query));
  el.noResultsState.hidden = hasVisible || !hasAny || !query;

  if (el.emptyState.hidden === false) {
    if (state.settings.historyLimit <= 0) {
      el.emptyTitle.textContent = "تاریخچه غیرفعال است";
      el.emptyText.textContent =
        "با افزایش سقف تاریخچه در تنظیمات، متن‌های استخراج‌شده اینجا ذخیره می‌شوند. استخراج و کپی متن همچنان کار می‌کند.";
    } else {
      el.emptyTitle.textContent = "هنوز یادداشتی ثبت نشده است";
      el.emptyText.textContent =
        "ناحیه‌ای از صفحه را انتخاب کنید تا متن آن همین‌جا به‌صورت یادداشت ذخیره شود. روی گوشی هم می‌توانید از دوربین یا گالری عکس بگیرید.";
    }
  }

  if (el.noResultsState.hidden === false) {
    el.noResultsText.textContent = `هیچ یادداشتی شامل «${query}» پیدا نشد. عبارت دیگری را جستجو کنید یا فیلتر جستجو را پاک کنید.`;
  }
}

function renderDetail() {
  const note = selectedNote();
  const hasNote = Boolean(note);

  el.noteBody.hidden = !hasNote;
  el.detailEmpty.hidden = hasNote;
  el.copyNoteBtn.disabled = !hasNote;
  el.deleteNoteBtn.disabled = !hasNote;
  el.clearAllBtn.disabled = state.notes.length === 0;

  if (note) {
    if (el.noteBody.textContent !== note.text) el.noteBody.textContent = note.text;
    el.noteBody.dir = "auto";
    el.noteBody.scrollTop = 0;
    const chars = formatNumber(note.text.length);
    const lines = formatNumber(countNonEmptyLines(note.text));
    el.detailMeta.textContent = `${formatDate(note.createdAt)} · ${chars} کاراکتر · ${lines} خط`;
  } else {
    el.noteBody.textContent = "";
    el.detailMeta.textContent = "";
  }
}

function refreshNotes({ selectId } = {}) {
  if (selectId !== undefined) state.selectedId = selectId;
  const visible = visibleNotes();
  if (
    state.selectedId === null ||
    !state.notes.some((note) => note.id === state.selectedId)
  ) {
    state.selectedId = visible.length ? visible[0].id : null;
  } else if (visible.length && !visible.some((note) => note.id === state.selectedId)) {
    // The selected note is filtered out by the current search; show the first match.
    state.selectedId = visible[0].id;
  } else if (!visible.length && state.search.trim()) {
    // Keep the detail panel stable while a search has no matches.
    if (!state.notes.some((note) => note.id === state.selectedId)) state.selectedId = null;
  }
  renderList(visible);
  renderDetail();
  updateCountBadge(visible);
}

async function reloadNotes(options = {}) {
  try {
    state.notes = await db.getAllNotes();
  } catch (error) {
    console.warn("Could not read notes:", error?.message || error);
    state.notes = [];
    showToast("خواندن یادداشت‌های ذخیره‌شده ناموفق بود.", "error");
  }
  refreshNotes(options);
}

function clearCopyStatus() {
  clearTimeout(state.copyStatusTimer);
  el.copyStatus.textContent = "";
  el.copyStatus.className = "status-inline";
}

function flashCopyStatus(message, kind = "ok") {
  clearTimeout(state.copyStatusTimer);
  el.copyStatus.textContent = message;
  el.copyStatus.className = `status-inline is-${kind}`;
  state.copyStatusTimer = setTimeout(() => {
    el.copyStatus.textContent = "";
    el.copyStatus.className = "status-inline";
  }, 2600);
}

function setMobileView(view) {
  state.mobileView = view;
  el.notesView.dataset.mobile = view;
}

function selectNote(id) {
  if (!state.notes.some((note) => note.id === id)) return;
  state.selectedId = id;
  clearCopyStatus();
  if (window.matchMedia("(max-width: 899px)").matches) setMobileView("detail");
  refreshNotes();
  window.scrollTo({ top: 0, behavior: "auto" });
}

function backToList() {
  setMobileView("list");
  window.scrollTo({ top: 0, behavior: "auto" });
}

async function copySelectedNote() {
  const note = selectedNote();
  if (!note) return;
  const ok = await copyText(note.text);
  if (ok) {
    flashCopyStatus("در کلیپ‌بورد کپی شد ✓", "ok");
    showToast("متن یادداشت کپی شد.");
    announce("متن یادداشت در کلیپ‌بورد کپی شد.");
  } else {
    flashCopyStatus("کپی خودکار ممکن نشد؛ متن را دستی انتخاب و کپی کنید.", "error");
    showToast("کپی ممکن نشد؛ متن را دستی انتخاب و کپی کنید.", "error");
  }
}

async function deleteSelectedNote() {
  const note = selectedNote();
  if (!note) return;
  const visible = visibleNotes();
  const index = visible.findIndex((item) => item.id === note.id);
  const neighbour =
    visible.length > 1
      ? visible[index + 1]?.id ?? visible[index - 1]?.id ?? null
      : null;
  try {
    await db.deleteNote(note.id);
  } catch (error) {
    console.warn("Could not delete note:", error?.message || error);
    showToast("حذف یادداشت ناموفق بود.", "error");
    return;
  }
  clearCopyStatus();
  state.notes = state.notes.filter((item) => item.id !== note.id);
  state.selectedId = neighbour;
  refreshNotes({ selectId: neighbour });
  if (neighbour === null && window.matchMedia("(max-width: 899px)").matches) backToList();
  showToast("یادداشت حذف شد.", "info");
  announce("یادداشت حذف شد.");
}

async function clearAllNotes({ skipConfirm = false } = {}) {
  if (!state.notes.length) return false;
  if (!skipConfirm) {
    const ok = await confirmAction({
      title: "پاک‌کردن همهٔ یادداشت‌ها",
      text: "همهٔ یادداشت‌های تاریخچه حذف شوند؟ این کار قابل بازگشت نیست.",
      okLabel: "پاک‌کردن همه",
    });
    if (!ok) return false;
  }
  try {
    await db.clearNotes();
  } catch (error) {
    console.warn("Could not clear notes:", error?.message || error);
    showToast("پاک‌کردن یادداشت‌ها ناموفق بود.", "error");
    return false;
  }
  state.notes = [];
  state.selectedId = null;
  clearCopyStatus();
  refreshNotes();
  if (window.matchMedia("(max-width: 899px)").matches) backToList();
  showToast("همهٔ یادداشت‌ها پاک شد.", "info");
  announce("همهٔ یادداشت‌ها پاک شد.");
  return true;
}

/* ==========================================================================
   tabs + key callout
   ========================================================================== */

const TAB_COPY = {
  notes: {
    title: "تاریخچه متن‌ها",
    subtitle: "متن‌های استخراج‌شده از تصویر — سریع، مرتب و همیشه در دسترس",
    documentTitle: "تاریخچه متن‌ها — Image to Text",
  },
  extract: {
    title: "استخراج متن از تصویر",
    subtitle: "عکس بگیرید، متن را کپی کنید — بدون سرور، فقط برای شما",
    documentTitle: "استخراج متن از تصویر — Image to Text",
  },
};

function switchTab(tab, { resetNotesView = false } = {}) {
  const name = tab === "extract" ? "extract" : "notes";
  tab = name;
  state.tab = tab;
  document.body.dataset.tab = tab;
  el.notesView.hidden = tab !== "notes";
  el.extractView.hidden = tab !== "extract";
  // Desktop has no bottom navigation, so offer a way back to the notes list.
  el.notesBtn.hidden = tab !== "extract";
  el.newExtractBtn.hidden = tab === "extract";
  const copy = TAB_COPY[tab];
  if (el.brandTitle.textContent !== copy.title) el.brandTitle.textContent = copy.title;
  if (el.brandSubtitle.textContent !== copy.subtitle) el.brandSubtitle.textContent = copy.subtitle;
  document.title = copy.documentTitle;
  if (tab === "notes" && resetNotesView) setMobileView("list");
  for (const item of el.navItems) {
    const active = item.dataset.tabTarget === tab;
    item.classList.toggle("is-active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  window.scrollTo({ top: 0, behavior: "auto" });
}

function updateKeyCallout() {
  el.keyCallout.hidden = Boolean(state.settings.apiKey);
}

/* ==========================================================================
   settings dialog
   ========================================================================== */

function buildModelOptions() {
  const fragment = document.createDocumentFragment();
  for (const model of MODELS) {
    const option = document.createElement("option");
    option.value = model.id;
    option.textContent = model.label;
    fragment.appendChild(option);
  }
  const custom = document.createElement("option");
  custom.value = "__custom__";
  custom.textContent = "مدل سفارشی…";
  fragment.appendChild(custom);
  el.modelSelect.replaceChildren(fragment);
}

const TEST_IDLE_TEXT = "برای بررسی کلید و مدل، «تست اتصال» را بزنید.";

function setTestStatus(message, stateName = "idle") {
  const colors = {
    idle: "var(--muted)",
    ok: "var(--success)",
    error: "var(--danger)",
    busy: "var(--accent)",
  };
  el.testStatus.textContent = message;
  el.testStatus.className = `status-inline${stateName === "idle" ? "" : ` is-${stateName}`}`;
  el.testStatus.style.color = colors[stateName] || colors.idle;
}

function setTestBusy(busy) {
  el.testBtn.disabled = busy;
  const label = el.testBtn.querySelector("span");
  if (label) label.textContent = busy ? "در حال تست…" : "تست اتصال";
}

function selectedModelFromForm() {
  const choice = el.modelSelect.value;
  if (choice === "__custom__") return el.customModelInput.value.trim();
  return choice;
}

function updateModelNote() {
  const model = selectedModelFromForm();
  const known = MODELS.find((item) => item.id === model);
  el.modelNote.textContent = known
    ? known.short
    : "مدل سفارشی — مطمئن شوید این شناسه در حساب Gemini شما در دسترس است.";
}

function syncCustomModelVisibility() {
  const custom = el.modelSelect.value === "__custom__";
  el.customModelInput.hidden = !custom;
  updateModelNote();
}

function getLimitFromForm() {
  const raw = el.historyLimitInput.value.trim();
  const number = raw === "" ? NaN : Number(raw);
  if (!Number.isFinite(number)) return DEFAULT_HISTORY_LIMIT;
  return Math.min(MAX_HISTORY_LIMIT, Math.max(0, Math.round(number)));
}

function setLimitInForm(value) {
  const limit = Math.min(MAX_HISTORY_LIMIT, Math.max(0, Math.round(Number(value) || 0)));
  el.historyLimitInput.value = String(limit);
  el.limitHint.classList.toggle("is-warning", limit === 0);
  if (limit === 0) {
    el.limitHint.textContent =
      "تاریخچه غیرفعال است؛ هیچ متنی ذخیره نمی‌شود" +
      (state.notes.length ? " و با ذخیره، همهٔ یادداشت‌های موجود حذف می‌شوند." : ".");
  } else {
    el.limitHint.textContent = `حداکثر ${formatNumber(limit)} یادداشت نگه داشته می‌شود؛ قدیمی‌ترها خودکار حذف می‌شوند.`;
  }
}

function openSettings({ focusKey = false } = {}) {
  const settings = state.settings;
  // API key: never echo the saved key back into the page.
  el.apiKeyInput.value = "";
  el.apiKeyInput.type = "password";
  el.apiKeyInput.placeholder = settings.apiKey
    ? "ذخیره‌شده — برای تغییر، کلید جدید را وارد کنید"
    : "کلید API را وارد کنید";
  el.toggleKeyBtn.setAttribute("aria-label", "نمایش کلید");
  el.toggleKeyBtn.title = "نمایش کلید";
  el.toggleKeyBtn.innerHTML = iconSvg("eye");

  const known = MODELS.some((item) => item.id === settings.model);
  el.modelSelect.value = known ? settings.model : "__custom__";
  el.customModelInput.value = known ? "" : settings.model;
  syncCustomModelVisibility();

  setLimitInForm(settings.historyLimit);
  el.normalizeToggle.checked = settings.normalizePersian;
  setTestBusy(false);
  setTestStatus(TEST_IDLE_TEXT, "idle");

  try {
    localStorage.setItem(FIRST_RUN_KEY, "1");
  } catch {
    /* storage may be unavailable in private mode */
  }

  el.settingsDialog.showModal();
  el.html.classList.add("modal-open");
  el.settingsDialog.scrollTop = 0;
  if (focusKey) {
    setTimeout(() => el.apiKeyInput.focus(), 80);
  } else {
    el.settingsCloseBtn.focus();
  }
}

function closeSettings() {
  if (el.settingsDialog.open) el.settingsDialog.close();
}

function onSettingsClosed() {
  el.html.classList.remove("modal-open");
  if (state.testAbort) {
    state.testAbort.abort();
    state.testAbort = null;
  }
  setTestBusy(false);
  el.apiKeyInput.value = "";
  el.apiKeyInput.type = "password";
}

function focusSettingsProblem(message, input) {
  setTestStatus(message, "error");
  if (input) input.focus();
}

async function saveSettingsFromDialog(event) {
  event.preventDefault();
  const typedKey = el.apiKeyInput.value.trim();
  const apiKey = typedKey || state.settings.apiKey;
  if (!apiKey) {
    focusSettingsProblem("برای ذخیره، کلید API را وارد کنید.", el.apiKeyInput);
    return;
  }
  const model = selectedModelFromForm();
  if (!model) {
    focusSettingsProblem("شناسهٔ مدل را وارد کنید یا یکی از مدل‌های فهرست را انتخاب کنید.", el.customModelInput.hidden ? el.modelSelect : el.customModelInput);
    return;
  }
  const historyLimit = getLimitFromForm();
  const newSettings = {
    apiKey,
    model,
    historyLimit,
    normalizePersian: el.normalizeToggle.checked,
  };

  const oldLimit = state.settings.historyLimit;
  if (historyLimit === 0 && state.notes.length > 0) {
    const ok = await confirmAction({
      title: "غیرفعال‌کردن تاریخچه",
      text: "با گذاشتن سقف روی ۰، همهٔ یادداشت‌های موجود برای همیشه حذف می‌شوند و هیچ متن جدیدی ذخیره نمی‌شود. ادامه می‌دهید؟",
      okLabel: "حذف و غیرفعال‌کردن",
    });
    if (!ok) {
      el.historyLimitInput.focus();
      return;
    }
  }

  try {
    persistSettings(newSettings);
  } catch (error) {
    console.warn("Could not save settings:", error?.message || error);
    setTestStatus("ذخیرهٔ تنظیمات در این مرورگر ممکن نشد (حافظهٔ محلی در دسترس نیست).", "error");
    return;
  }
  state.settings = newSettings;

  let removed = 0;
  try {
    if (historyLimit === 0) {
      removed = state.notes.length;
      await db.clearNotes();
    } else if (historyLimit < state.notes.length) {
      removed = await db.trimNotes(historyLimit);
    }
  } catch (error) {
    console.warn("Could not apply the history limit:", error?.message || error);
  }

  await reloadNotes();
  if (!selectedNote() && window.matchMedia("(max-width: 899px)").matches) backToList();

  updateKeyCallout();
  el.settingsDialog.close();
  if (removed > 0) {
    showToast(`تنظیمات ذخیره شد؛ ${formatNumber(removed)} یادداشت قدیمی حذف شد.`);
  } else {
    showToast("تنظیمات ذخیره شد.");
  }
  announce("تنظیمات ذخیره شد.");
  // Reflect the new limit in the open extract screen.
  updateExtractStatus();
  if (oldLimit === 0 && historyLimit > 0) refreshNotes();
}

function makeSamplePngBase64() {
  const canvas = document.createElement("canvas");
  canvas.width = 360;
  canvas.height = 120;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 32px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("OCR TEST 123", canvas.width / 2, canvas.height / 2);
  return canvas.toDataURL("image/png").split(",")[1];
}

async function runConnectionTest() {
  if (state.testAbort) return;
  const apiKey = el.apiKeyInput.value.trim() || state.settings.apiKey;
  if (!apiKey) {
    setTestStatus("ابتدا کلید API را وارد کنید.", "error");
    el.apiKeyInput.focus();
    return;
  }
  const model = selectedModelFromForm();
  if (!model) {
    setTestStatus("ابتدا مدل را مشخص کنید.", "error");
    return;
  }

  const controller = new AbortController();
  state.testAbort = controller;
  setTestBusy(true);
  setTestStatus("در حال تست اتصال… (ممکن است چند ثانیه طول بکشد)", "busy");
  try {
    const sample = makeSamplePngBase64();
    await extractText({
      apiKey,
      model,
      base64: sample,
      mimeType: "image/png",
      timeoutS: 20,
      normalizePersian: false,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    setTestStatus("اتصال برقرار است؛ کلید و مدل درست کار می‌کنند. ✓", "ok");
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error instanceof OcrError && error.kind === "no_text") {
      setTestStatus("اتصال برقرار است، اما پاسخی از مدل دریافت نشد؛ کلید و مدل را بررسی کنید.", "error");
    } else if (error instanceof OcrError) {
      setTestStatus(`${error.title}: ${error.userMessage}`, "error");
    } else {
      setTestStatus("تست اتصال ناموفق بود. دوباره تلاش کنید.", "error");
    }
  } finally {
    if (state.testAbort === controller) {
      state.testAbort = null;
      setTestBusy(false);
    }
  }
}

/* ==========================================================================
   image preparation
   ========================================================================== */

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image-decode"));
    image.decoding = "async";
    image.src = src;
  });
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("canvas-encode"))),
      mimeType,
      quality
    );
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("read-failed"));
    reader.readAsDataURL(blob);
  });
}

async function prepareImage(file) {
  if (!file) throw new Error("empty-file");
  const typeLooksLikeImage =
    (file.type && file.type.startsWith("image/")) ||
    /\.(jpe?g|png|webp|bmp|gif|heic|heif|avif)$/i.test(file.name || "");
  if (!typeLooksLikeImage) throw new Error("not-image");
  if (file.size > MAX_FILE_BYTES) throw new Error("too-large");

  const url = URL.createObjectURL(file);
  let image;
  try {
    image = await loadImageElement(url);
  } catch {
    throw new Error("image-decode");
  } finally {
    URL.revokeObjectURL(url);
  }

  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  if (!naturalWidth || !naturalHeight) throw new Error("image-decode");

  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  // White paper background: keeps transparent PNGs readable for OCR and avoids
  // black boxes when a transparent screenshot is re-encoded as JPEG.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);

  let mimeType = file.type === "image/png" ? "image/png" : "image/jpeg";
  let blob = await canvasToBlob(canvas, mimeType, 0.92);
  // Screenshots stay lossless PNG when small; larger images use compact JPEG.
  if (mimeType === "image/png" && blob.size > 1.5 * 1024 * 1024) {
    mimeType = "image/jpeg";
    blob = await canvasToBlob(canvas, mimeType, 0.88);
  }
  if (mimeType === "image/jpeg" && blob.size > 4.5 * 1024 * 1024) {
    blob = await canvasToBlob(canvas, mimeType, 0.78);
  }
  const base64 = await blobToBase64(blob);
  return {
    base64,
    mimeType,
    dataUrl: `data:${mimeType};base64,${base64}`,
    width,
    height,
    bytes: blob.size,
    name: file.name || "image",
  };
}

function imageErrorMessage(error) {
  switch (error?.message) {
    case "not-image":
      return "فایل انتخاب‌شده تصویر نیست. یک عکس یا اسکرین‌شات انتخاب کنید.";
    case "too-large":
      return "حجم تصویر بیشتر از ۳۰ مگابایت است. تصویر کوچک‌تری انتخاب کنید.";
    case "image-decode":
      return "این تصویر در مرورگر قابل خواندن نیست. لطفاً از JPEG یا PNG استفاده کنید (برای عکس‌های HEIC، اسکرین‌شات بگیرید).";
    default:
      return "آماده‌سازی تصویر ناموفق بود. تصویر دیگری انتخاب کنید.";
  }
}

/* ==========================================================================
   extract flow
   ========================================================================== */

function setPreviewVisible(visible) {
  el.dropIdle.hidden = visible;
  el.dropPreview.hidden = !visible;
  el.dropzone.classList.toggle("has-image", visible);
  el.dropzone.setAttribute("aria-label", visible ? "پیش‌نمایش تصویر انتخاب‌شده" : "انتخاب یا رها کردن تصویر");
}

function clearExtractError() {
  el.extractError.hidden = true;
  el.extractErrorTitle.textContent = "";
  el.extractErrorText.textContent = "";
}

function updateExtractStatus() {
  if (state.busy) {
    el.extractStatus.textContent = state.busyStatus || "در حال خواندن تصویر…";
    return;
  }
  if (!state.pendingImage) {
    el.extractStatus.textContent = "";
  } else if (!state.settings.apiKey) {
    el.extractStatus.textContent = "برای شروع، کلید API را در تنظیمات وارد کنید.";
  } else {
    el.extractStatus.textContent = "آمادهٔ استخراج — تصویر فقط در حافظهٔ دستگاه است.";
  }
}

function setBusyUI(busy) {
  el.extractBtn.disabled = busy || !state.pendingImage;
  el.cancelExtractBtn.hidden = !busy;
  el.cancelExtractBtn.disabled = false;
  el.extractBtn.innerHTML = busy
    ? `${iconSvg("sparkles")}<span>در حال استخراج…</span>`
    : `${iconSvg("sparkles")}<span>استخراج متن</span>`;
  // Spinner replaces the sparkle icon while a request is in flight.
  if (busy) {
    const svg = el.extractBtn.querySelector("svg");
    if (svg) {
      const spinner = document.createElement("span");
      spinner.className = "spinner";
      svg.replaceWith(spinner);
    }
  }
  el.removeImageBtn.disabled = busy;
  el.changeImageBtn.disabled = busy;
  el.cropToggleBtn.disabled = busy || !state.pendingImage;
  el.applyCropBtn.disabled = busy || !state.cropRect;
  el.cancelCropBtn.disabled = busy;
  el.restoreImageBtn.disabled = busy;
  if (busy && state.cropMode) exitCropMode();
  el.dropzone.style.pointerEvents = busy ? "none" : "";
  updateExtractStatus();
}

function resetResultCard() {
  if (state.resultEditTimer) {
    clearTimeout(state.resultEditTimer);
    state.resultEditTimer = null;
  }
  state.result = null;
  el.resultCard.hidden = true;
  el.resultText.value = "";
  el.resultMeta.textContent = "";
  el.resultHint.textContent = "";
  el.resultToNotesBtn.hidden = true;
}

async function flushResultEdit() {
  if (state.resultEditTimer) {
    clearTimeout(state.resultEditTimer);
    state.resultEditTimer = null;
  }
  const result = state.result;
  if (!result || result.noteId == null) return;
  const text = el.resultText.value;
  if (!text.trim()) {
    el.resultHint.textContent = "متن خالی ذخیره نمی‌شود؛ برای حذف یادداشت از دکمهٔ «حذف» در یادداشت‌ها استفاده کنید.";
    return;
  }
  if (text === result.savedText) return;
  try {
    await db.updateNote(result.noteId, text);
    result.savedText = text;
    result.text = text;
    state.notes = await db.getAllNotes();
    state.selectedId = result.noteId;
    refreshNotes({ selectId: result.noteId });
    el.resultHint.textContent = "تغییرات در یادداشت ذخیره شد.";
  } catch (error) {
    console.warn("Could not update note:", error?.message || error);
    el.resultHint.textContent = "ذخیرهٔ تغییرات ناموفق بود؛ دوباره تلاش کنید.";
  }
}

function scheduleResultEdit() {
  const result = state.result;
  if (!result) return;
  result.text = el.resultText.value;
  if (state.resultEditTimer) clearTimeout(state.resultEditTimer);
  if (result.noteId == null) {
    el.resultHint.textContent =
      state.settings.historyLimit <= 0
        ? "تاریخچه غیرفعال است؛ متن ویرایش‌شده فقط کپی می‌شود."
        : "این متن در تاریخچه ذخیره نشد؛ فقط کپی می‌شود.";
    return;
  }
  if (!result.text.trim()) {
    el.resultHint.textContent = "متن خالی ذخیره نمی‌شود؛ برای حذف یادداشت از دکمهٔ «حذف» در یادداشت‌ها استفاده کنید.";
    return;
  }
  el.resultHint.textContent = "در حال ذخیرهٔ تغییرات…";
  state.resultEditTimer = setTimeout(() => {
    state.resultEditTimer = null;
    flushResultEdit();
  }, 500);
}

/* ==========================================================================
   crop tool (drag-to-select region on preview, handles object-fit: contain)
   ========================================================================== */

const MIN_CROP_PX = 24;

function getRenderedImageBounds() {
  const frameRect = el.previewFrame.getBoundingClientRect();
  const imgRect = el.previewImg.getBoundingClientRect();
  const nw = el.previewImg.naturalWidth || 0;
  const nh = el.previewImg.naturalHeight || 0;
  if (!nw || !nh || !imgRect.width || !imgRect.height) return null;
  const scale = Math.min(imgRect.width / nw, imgRect.height / nh);
  const width = nw * scale;
  const height = nh * scale;
  const left = imgRect.left - frameRect.left + (imgRect.width - width) / 2;
  const top = imgRect.top - frameRect.top + (imgRect.height - height) / 2;
  return {
    frameRect,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    scale,
    naturalWidth: nw,
    naturalHeight: nh,
  };
}

function updateCropToolbar() {
  const hasImage = Boolean(state.pendingImage);
  el.cropToggleBtn.hidden = !hasImage || state.cropMode;
  el.applyCropBtn.hidden = !state.cropMode;
  el.applyCropBtn.disabled = !state.cropRect || state.busy;
  el.cancelCropBtn.hidden = !state.cropMode;
  el.cropHint.hidden = !state.cropMode;
  el.restoreImageBtn.hidden = !hasImage || !state.isCropped;
  el.cropOverlay.hidden = !state.cropMode;
  el.removeImageBtn.hidden = state.cropMode;
}

function renderCropSelection() {
  const rect = state.cropRect;
  if (!rect || rect.width < 2 || rect.height < 2) {
    el.cropSelection.hidden = true;
    el.applyCropBtn.disabled = true;
    return;
  }
  el.cropSelection.hidden = false;
  el.cropSelection.style.left = `${rect.left}px`;
  el.cropSelection.style.top = `${rect.top}px`;
  el.cropSelection.style.width = `${rect.width}px`;
  el.cropSelection.style.height = `${rect.height}px`;
  el.applyCropBtn.disabled = rect.width < MIN_CROP_PX || rect.height < MIN_CROP_PX || state.busy;
}

function enterCropMode() {
  if (state.busy || !state.pendingImage) return;
  if (state.originalImage && state.isCropped) {
    el.previewImg.src = state.originalImage.dataUrl;
  }
  state.cropMode = true;
  state.cropRect = null;
  state.cropDragging = false;
  state.cropStart = null;
  updateCropToolbar();
  renderCropSelection();
}

function exitCropMode({ restorePreview = true } = {}) {
  state.cropMode = false;
  state.cropRect = null;
  state.cropDragging = false;
  state.cropStart = null;
  el.cropSelection.hidden = true;
  if (restorePreview && state.pendingImage && el.previewImg.src !== state.pendingImage.dataUrl) {
    el.previewImg.src = state.pendingImage.dataUrl;
  }
  updateCropToolbar();
}

async function applyCropSelection() {
  if (state.busy || !state.cropRect) return;
  const sourceData = state.originalImage || state.pendingImage;
  if (!sourceData) return;
  const bounds = getRenderedImageBounds();
  if (!bounds) return;

  const r = state.cropRect;
  if (r.width < MIN_CROP_PX || r.height < MIN_CROP_PX) {
    showToast("ناحیهٔ انتخاب‌شده خیلی کوچک است؛ دوباره کادر بکشید.", "info");
    return;
  }

  const sx = Math.max(0, Math.round((r.left - bounds.left) / bounds.scale));
  const sy = Math.max(0, Math.round((r.top - bounds.top) / bounds.scale));
  const sw = Math.max(1, Math.min(bounds.naturalWidth - sx, Math.round(r.width / bounds.scale)));
  const sh = Math.max(1, Math.min(bounds.naturalHeight - sy, Math.round(r.height / bounds.scale)));

  try {
    const img = await loadImageElement(sourceData.dataUrl);
    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, sw, sh);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    let mimeType = sourceData.mimeType === "image/png" ? "image/png" : "image/jpeg";
    let blob = await canvasToBlob(canvas, mimeType, 0.92);
    if (mimeType === "image/png" && blob.size > 1.5 * 1024 * 1024) {
      mimeType = "image/jpeg";
      blob = await canvasToBlob(canvas, mimeType, 0.88);
    }
    const base64 = await blobToBase64(blob);
    const cropped = {
      base64,
      mimeType,
      dataUrl: `data:${mimeType};base64,${base64}`,
      width: sw,
      height: sh,
      bytes: blob.size,
      name: sourceData.name || "cropped",
    };

    state.pendingImage = cropped;
    state.isCropped = true;
    el.previewImg.src = cropped.dataUrl;
    el.previewInfo.textContent = `${previewInfoText(cropped)} · برش‌خورده`;
    resetExtractErrorAndResult();
    exitCropMode({ restorePreview: false });
    showToast("ناحیهٔ انتخاب‌شده برش خورد؛ آمادهٔ استخراج متن.");
  } catch {
    showToast("برش تصویر ناموفق بود. دوباره تلاش کنید.", "error");
  }
}

function restoreFullImage() {
  if (state.busy || !state.originalImage) return;
  state.pendingImage = state.originalImage;
  state.isCropped = false;
  el.previewImg.src = state.originalImage.dataUrl;
  el.previewInfo.textContent = previewInfoText(state.originalImage);
  resetExtractErrorAndResult();
  exitCropMode({ restorePreview: false });
  showToast("تصویر کامل بازگردانی شد.", "info");
}

async function resetExtraction() {
  if (state.busy) return;
  await flushResultEdit();
  exitCropMode();
  state.pendingImage = null;
  state.originalImage = null;
  state.isCropped = false;
  updateCropToolbar();
  el.previewImg.removeAttribute("src");
  setPreviewVisible(false);
  el.extractBar.hidden = true;
  el.cameraInput.value = "";
  el.galleryInput.value = "";
  clearExtractError();
  resetResultCard();
  state.busyStatus = "";
  setBusyUI(false);
  updateKeyCallout();
}

function resetExtractErrorAndResult() {
  clearExtractError();
  resetResultCard();
}

function previewInfoText(prepared) {
  const kind = prepared.mimeType === "image/png" ? "PNG" : "JPEG";
  return `${formatNumber(prepared.width)} × ${formatNumber(prepared.height)} پیکسل · ${formatBytes(prepared.bytes)} · ${kind}`;
}

async function applyImageFile(file) {
  if (state.busy || !file) return;
  const previous = state.pendingImage;
  el.previewInfo.textContent = "در حال آماده‌سازی تصویر…";
  setPreviewVisible(true);
  if (!previous) el.previewImg.removeAttribute("src");
  try {
    const prepared = await prepareImage(file);
    await flushResultEdit();
    exitCropMode();
    state.pendingImage = prepared;
    state.originalImage = prepared;
    state.isCropped = false;
    el.previewImg.src = prepared.dataUrl;
    el.previewImg.alt = `پیش‌نمایش تصویر ${prepared.name}`;
    el.previewInfo.textContent = previewInfoText(prepared);
    updateCropToolbar();
    setPreviewVisible(true);
    el.extractBar.hidden = false;
    resetExtractErrorAndResult();
    updateKeyCallout();
    setBusyUI(false);
    clearTimeout(state.copyStatusTimer);
    if (window.matchMedia("(max-width: 899px)").matches) {
      el.extractBar.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  } catch (error) {
    if (state.pendingImage) {
      // Keep the previously selected image intact and show its info again.
      el.previewImg.src = state.pendingImage.dataUrl;
      el.previewInfo.textContent = previewInfoText(state.pendingImage);
      setPreviewVisible(true);
    } else {
      setPreviewVisible(false);
    }
    showToast(imageErrorMessage(error), "error");
  }
}

function showExtractionError(error) {
  const ocrError =
    error instanceof OcrError ? error : new OcrError("unknown", String(error?.message || error));
  if (state.retryTimer) {
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }
  resetResultCard();
  el.extractErrorTitle.textContent = ocrError.title;
  el.extractErrorText.textContent = ocrError.userMessage;
  el.extractError.hidden = false;
  if (ocrError.kind === "network") {
    // The browser may still believe it is online (flaky Wi-Fi, captive portal).
    state.offlineForced = true;
    updateOnlineState();
  }
  announce(`${ocrError.title}: ${ocrError.userMessage}`);
  if (ocrError.kind === "auth") {
    setTimeout(() => {
      if (!state.busy) openSettings({ focusKey: true });
    }, 450);
  }
}

async function startExtraction() {
  if (state.busy) return;
  if (!state.settings.apiKey) {
    openSettings({ focusKey: true });
    return;
  }
  if (!state.pendingImage) {
    showToast("ابتدا یک تصویر انتخاب کنید.", "info");
    return;
  }

  await flushResultEdit();
  clearExtractError();
  resetResultCard();
  state.busy = true;
  state.busyStatus = "در حال خواندن تصویر…";
  const controller = new AbortController();
  state.busyAbort = controller;
  setBusyUI(true);
  if (window.matchMedia("(max-width: 899px)").matches) {
    el.extractBar.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  try {
    const result = await extractText({
      apiKey: state.settings.apiKey,
      model: state.settings.model,
      base64: state.pendingImage.base64,
      mimeType: state.pendingImage.mimeType,
      timeoutS: REQUEST_TIMEOUT_S,
      normalizePersian: state.settings.normalizePersian,
      signal: controller.signal,
      onRetry: ({ attempt }) => {
        if (state.busyAbort !== controller) return;
        state.busyStatus = `پاسخ آماده نشد؛ تلاش دوبارهٔ ${formatNumber(attempt)}…`;
        el.extractStatus.textContent = state.busyStatus;
      },
    });
    if (controller.signal.aborted) return;
    await handleExtractionSuccess(result);
  } catch (error) {
    if (controller.signal.aborted || (error instanceof OcrError && error.kind === "cancelled")) {
      showToast("پردازش لغو شد.", "info");
      announce("پردازش لغو شد.");
    } else {
      showExtractionError(error);
    }
  } finally {
    if (state.busyAbort === controller) {
      state.busyAbort = null;
      state.busy = false;
      state.busyStatus = "";
      setBusyUI(false);
    }
  }
}

async function handleExtractionSuccess({ text, elapsedMs, attempts }) {
  let noteId = null;
  let saved = false;
  let removed = 0;
  state.offlineForced = false;
  updateOnlineState();

  if (state.settings.historyLimit > 0) {
    try {
      const note = await db.addNote(text);
      if (note) {
        noteId = note.id;
        saved = true;
        removed = await db.trimNotes(state.settings.historyLimit);
        state.notes = await db.getAllNotes();
        state.selectedId = note.id;
        refreshNotes({ selectId: note.id });
      }
    } catch (error) {
      console.warn("Could not save note:", error?.message || error);
      saved = false;
      noteId = null;
    }
  }

  const copied = await copyText(text);
  state.result = {
    text,
    savedText: text,
    noteId,
    saved,
    elapsedMs,
    attempts,
    copied,
  };

  el.resultText.value = text;
  el.resultText.dir = "auto";
  const parts = [
    `${formatNumber(text.length)} کاراکتر`,
    `${formatSeconds(elapsedMs)} ثانیه`,
  ];
  if (attempts > 1) parts.push(`${formatNumber(attempts)} تلاش`);
  if (removed > 0) parts.push(`${formatNumber(removed)} یادداشت قدیمی حذف شد`);
  el.resultMeta.textContent = parts.join(" · ");

  if (saved) {
    el.resultHint.textContent = copied
      ? "در کلیپ‌بورد کپی شد و به‌صورت یادداشت ذخیره شد؛ می‌توانید متن را همین‌جا ویرایش کنید."
      : "به‌صورت یادداشت ذخیره شد؛ کپی خودکار ممکن نشد، دکمهٔ «کپی متن» را بزنید. متن را می‌توانید ویرایش کنید.";
  } else if (state.settings.historyLimit <= 0) {
    el.resultHint.textContent = copied
      ? "تاریخچه غیرفعال است؛ متن کپی شد ولی ذخیره نمی‌شود. برای ذخیره، سقف تاریخچه را در تنظیمات افزایش دهید."
      : "تاریخچه غیرفعال است و کپی خودکار ممکن نشد؛ دکمهٔ «کپی متن» را بزنید.";
  } else {
    el.resultHint.textContent = copied
      ? "متن کپی شد، اما ذخیره در تاریخچه ناموفق بود (حافظهٔ مرورگر در دسترس نیست)."
      : "ذخیره در تاریخچه و کپی خودکار ناموفق بود؛ متن را دستی انتخاب و کپی کنید.";
  }
  el.resultToNotesBtn.hidden = !saved;
  el.resultCard.hidden = false;
  clearExtractError();

  if (copied && saved) {
    showToast(removed > 0 ? "متن استخراج و کپی شد؛ قدیمی‌ترین یادداشت‌ها حذف شدند." : "متن استخراج و کپی شد و در یادداشت‌ها ذخیره شد.");
  } else if (copied) {
    showToast("متن استخراج و کپی شد.");
  } else if (saved) {
    showToast("متن استخراج و ذخیره شد؛ برای کپی دکمهٔ «کپی متن» را بزنید.", "info");
  } else {
    showToast("متن استخراج شد.", "info");
  }
  announce("متن با موفقیت استخراج شد.");

  setTimeout(() => {
    el.resultCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, 60);
}

function cancelExtraction() {
  if (!state.busy || !state.busyAbort) return;
  state.busyStatus = "در حال لغو…";
  el.extractStatus.textContent = state.busyStatus;
  el.cancelExtractBtn.disabled = true;
  state.busyAbort.abort();
}

async function copyResult() {
  const text = el.resultText.value;
  if (!text.trim()) {
    showToast("متنی برای کپی وجود ندارد.", "info");
    return;
  }
  if (state.result) state.result.text = text;
  const ok = await copyText(text);
  if (ok) {
    if (state.result) state.result.copied = true;
    showToast("متن در کلیپ‌بورد کپی شد.");
    announce("متن در کلیپ‌بورد کپی شد.");
  } else {
    showToast("کپی ممکن نشد؛ متن را دستی انتخاب و کپی کنید.", "error");
  }
}

async function openResultInNotes() {
  await flushResultEdit();
  if (!state.result || state.result.noteId == null) return;
  const noteId = state.result.noteId;
  state.selectedId = noteId;
  refreshNotes({ selectId: noteId });
  if (window.matchMedia("(max-width: 899px)").matches) setMobileView("detail");
  switchTab("notes");
  window.scrollTo({ top: 0, behavior: "auto" });
}

async function pasteFromClipboard() {
  if (state.busy) return;
  if (!navigator.clipboard || typeof navigator.clipboard.read !== "function") {
    showToast("مرورگر شما اجازهٔ خواندن تصویر از کلیپ‌بورد را نمی‌دهد؛ از گالری استفاده کنید.", "info");
    return;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.find((type) => type.startsWith("image/"));
      if (imageType) {
        const blob = await item.getType(imageType);
        const extension = imageType.split("/")[1] || "png";
        await applyImageFile(new File([blob], `clipboard.${extension}`, { type: imageType }));
        return;
      }
    }
    showToast("تصویری در کلیپ‌بورد پیدا نشد.", "info");
  } catch (error) {
    if (error?.name === "AbortError") return;
    showToast("دسترسی به کلیپ‌بورد داده نشد؛ تصویر را کپی کنید و Ctrl+V بزنید.", "info");
  }
}

/* ==========================================================================
   events
   ========================================================================== */

function bindEvents() {
  // ---- top bar / navigation ----
  el.newExtractBtn.addEventListener("click", () => switchTab("extract"));
  el.notesBtn.addEventListener("click", () => switchTab("notes", { resetNotesView: true }));
  el.emptyExtractBtn.addEventListener("click", () => switchTab("extract"));
  el.settingsBtn.addEventListener("click", () => openSettings());
  el.calloutSettingsBtn.addEventListener("click", () => openSettings({ focusKey: true }));
  for (const item of el.navItems) {
    item.addEventListener("click", () => {
      const tab = item.dataset.tabTarget;
      switchTab(tab, { resetNotesView: tab === "notes" });
    });
  }

  // ---- notes list + search ----
  el.notesList.addEventListener("click", (event) => {
    const button = event.target.closest(".note-item");
    if (button) selectNote(Number(button.dataset.id));
  });
  el.searchInput.addEventListener("input", () => {
    state.search = el.searchInput.value;
    refreshNotes();
  });
  el.searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && el.searchInput.value) {
      event.preventDefault();
      el.searchInput.value = "";
      state.search = "";
      refreshNotes();
    }
  });
  el.clearSearchBtn.addEventListener("click", () => {
    el.searchInput.value = "";
    state.search = "";
    refreshNotes();
    el.searchInput.focus();
  });
  el.backBtn.addEventListener("click", backToList);
  el.copyNoteBtn.addEventListener("click", copySelectedNote);
  el.deleteNoteBtn.addEventListener("click", deleteSelectedNote);
  el.clearAllBtn.addEventListener("click", () => clearAllNotes());

  // ---- extract buttons ----
  el.cameraBtn.addEventListener("click", () => el.cameraInput.click());
  el.galleryBtn.addEventListener("click", () => el.galleryInput.click());
  el.changeImageBtn.addEventListener("click", () => el.galleryInput.click());
  el.pasteBtn.addEventListener("click", pasteFromClipboard);
  el.removeImageBtn.addEventListener("click", resetExtraction);
  el.extractBtn.addEventListener("click", startExtraction);
  el.cancelExtractBtn.addEventListener("click", cancelExtraction);
  el.retryExtractBtn.addEventListener("click", startExtraction);
  el.newImageBtn.addEventListener("click", resetExtraction);
  el.copyResultBtn.addEventListener("click", copyResult);
  el.resultToNotesBtn.addEventListener("click", openResultInNotes);

  const onFilePicked = (input) => {
    const file = input.files && input.files[0];
    input.value = "";
    if (file) applyImageFile(file);
  };
  el.cameraInput.addEventListener("change", () => onFilePicked(el.cameraInput));
  el.galleryInput.addEventListener("change", () => onFilePicked(el.galleryInput));

  el.dropzone.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    if (!state.pendingImage && !state.busy) el.galleryInput.click();
  });
  el.dropzone.addEventListener("keydown", (event) => {
    if (event.target !== el.dropzone) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!state.pendingImage && !state.busy) el.galleryInput.click();
    }
  });
  el.dropzone.addEventListener("dragenter", (event) => {
    if (state.busy) return;
    event.preventDefault();
    el.dropzone.classList.add("is-dragover");
  });
  el.dropzone.addEventListener("dragover", (event) => {
    if (state.busy) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    el.dropzone.classList.add("is-dragover");
  });
  el.dropzone.addEventListener("dragleave", (event) => {
    if (event.relatedTarget && el.dropzone.contains(event.relatedTarget)) return;
    el.dropzone.classList.remove("is-dragover");
  });
  el.dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    event.stopPropagation();
    el.dropzone.classList.remove("is-dragover");
    if (state.busy) return;
    const file = event.dataTransfer?.files?.[0];
    if (file) applyImageFile(file);
  });
  window.addEventListener("dragover", (event) => {
    if (Array.from(event.dataTransfer?.types || []).includes("Files")) event.preventDefault();
  });
  window.addEventListener("drop", (event) => {
    if (Array.from(event.dataTransfer?.types || []).includes("Files")) event.preventDefault();
  });

  // Ctrl+V anywhere outside form fields pastes an image when the extract tab is open.
  document.addEventListener("paste", (event) => {
    if (state.tab !== "extract" || state.busy || el.settingsDialog.open) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.matches("input, textarea") || target.isContentEditable)) return;
    const items = Array.from(event.clipboardData?.items || []);
    const imageItem = items.find((item) => item.kind === "file" && item.type.startsWith("image/"));
    if (!imageItem) return;
    const file = imageItem.getAsFile();
    if (file) {
      event.preventDefault();
      applyImageFile(file);
    }
  });

  // ---- crop tool event bindings ----
  el.cropToggleBtn.addEventListener("click", enterCropMode);
  el.cancelCropBtn.addEventListener("click", () => exitCropMode({ restorePreview: true }));
  el.applyCropBtn.addEventListener("click", applyCropSelection);
  el.restoreImageBtn.addEventListener("click", restoreFullImage);

  el.cropOverlay.addEventListener("pointerdown", (event) => {
    if (!state.cropMode || state.busy) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const bounds = getRenderedImageBounds();
    if (!bounds) return;
    event.preventDefault();
    event.stopPropagation();
    const x = Math.min(bounds.right, Math.max(bounds.left, event.clientX - bounds.frameRect.left));
    const y = Math.min(bounds.bottom, Math.max(bounds.top, event.clientY - bounds.frameRect.top));
    state.cropDragging = true;
    state.cropStart = { x, y };
    state.cropRect = { left: x, top: y, width: 0, height: 0 };
    el.cropOverlay.setPointerCapture?.(event.pointerId);
    renderCropSelection();
  });

  el.cropOverlay.addEventListener("pointermove", (event) => {
    if (!state.cropDragging || !state.cropStart) return;
    const bounds = getRenderedImageBounds();
    if (!bounds) return;
    event.preventDefault();
    const x = Math.min(bounds.right, Math.max(bounds.left, event.clientX - bounds.frameRect.left));
    const y = Math.min(bounds.bottom, Math.max(bounds.top, event.clientY - bounds.frameRect.top));
    state.cropRect = {
      left: Math.min(state.cropStart.x, x),
      top: Math.min(state.cropStart.y, y),
      width: Math.abs(x - state.cropStart.x),
      height: Math.abs(y - state.cropStart.y),
    };
    renderCropSelection();
  });

  const endCropDrag = (event) => {
    if (!state.cropDragging) return;
    state.cropDragging = false;
    state.cropStart = null;
    if (event?.pointerId != null) {
      try {
        el.cropOverlay.releasePointerCapture?.(event.pointerId);
      } catch {
        /* ignore */
      }
    }
    if (state.cropRect && (state.cropRect.width < MIN_CROP_PX || state.cropRect.height < MIN_CROP_PX)) {
      state.cropRect = null;
    }
    renderCropSelection();
  };

  el.cropOverlay.addEventListener("pointerup", endCropDrag);
  el.cropOverlay.addEventListener("pointercancel", endCropDrag);

  // ---- editable result ----
  el.resultText.addEventListener("input", scheduleResultEdit);
  el.resultText.addEventListener("blur", () => {
    if (state.resultEditTimer) flushResultEdit();
  });

  // ---- settings dialog ----
  el.settingsDialog.addEventListener("close", onSettingsClosed);
  el.settingsDialog.addEventListener("click", (event) => {
    if (event.target === el.settingsDialog) closeSettings();
  });
  el.settingsCloseBtn.addEventListener("click", closeSettings);
  el.settingsCancelBtn.addEventListener("click", closeSettings);
  el.settingsForm.addEventListener("submit", saveSettingsFromDialog);
  el.toggleKeyBtn.addEventListener("click", () => {
    const show = el.apiKeyInput.type === "password";
    el.apiKeyInput.type = show ? "text" : "password";
    el.toggleKeyBtn.innerHTML = iconSvg(show ? "eye-off" : "eye");
    el.toggleKeyBtn.setAttribute("aria-label", show ? "پنهان‌کردن کلید" : "نمایش کلید");
    el.toggleKeyBtn.title = show ? "پنهان‌کردن کلید" : "نمایش کلید";
    el.apiKeyInput.focus();
  });
  el.testBtn.addEventListener("click", runConnectionTest);
  el.modelSelect.addEventListener("change", syncCustomModelVisibility);
  el.customModelInput.addEventListener("input", updateModelNote);
  el.limitPlus.addEventListener("click", () => setLimitInForm(getLimitFromForm() + 10));
  el.limitMinus.addEventListener("click", () => setLimitInForm(getLimitFromForm() - 10));
  el.historyLimitInput.addEventListener("input", () => {
    // Live hint without rewriting the field while the user is typing.
    const value = getLimitFromForm();
    el.limitHint.classList.toggle("is-warning", value === 0);
    el.limitHint.textContent =
      value === 0
        ? "تاریخچه غیرفعال است؛ هیچ متنی ذخیره نمی‌شود" +
          (state.notes.length ? " و با ذخیره، همهٔ یادداشت‌های موجود حذف می‌شوند." : ".")
        : `حداکثر ${formatNumber(value)} یادداشت نگه داشته می‌شود؛ قدیمی‌ترها خودکار حذف می‌شوند.`;
  });
  el.historyLimitInput.addEventListener("blur", () => setLimitInForm(getLimitFromForm()));
  el.historyLimitInput.addEventListener("keydown", (event) => {
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setLimitInForm(getLimitFromForm() + 10);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setLimitInForm(getLimitFromForm() - 10);
    }
  });

  // ---- confirm dialog ----
  el.confirmOkBtn.addEventListener("click", () => resolveConfirm(true));
  el.confirmCancelBtn.addEventListener("click", () => resolveConfirm(false));
  el.confirmDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    resolveConfirm(false);
  });
  el.confirmDialog.addEventListener("click", (event) => {
    if (event.target === el.confirmDialog) resolveConfirm(false);
  });

  // ---- keyboard shortcuts ----
  document.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "f" && !el.settingsDialog.open && !el.confirmDialog.open) {
      event.preventDefault();
      if (state.tab !== "notes") switchTab("notes");
      if (window.matchMedia("(max-width: 899px)").matches) setMobileView("list");
      el.searchInput.focus();
      el.searchInput.select();
    }
  });

  // ---- online / offline ----
  window.addEventListener("online", () => {
    state.offlineForced = false;
    updateOnlineState();
  });
  window.addEventListener("offline", () => {
    state.offlineForced = true;
    updateOnlineState();
  });
}

function updateOnlineState() {
  // navigator.onLine is optimistic: a failed request also raises the banner.
  const offline = navigator.onLine === false || state.offlineForced;
  el.offlineBanner.hidden = !offline;
}

/* ==========================================================================
   PWA install + service worker
   ========================================================================== */

function setupInstallPrompt() {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if (standalone) {
    el.installBtn.hidden = true;
    return;
  }
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.installPrompt = event;
    el.installBtn.hidden = false;
  });
  window.addEventListener("appinstalled", () => {
    state.installPrompt = null;
    el.installBtn.hidden = true;
    showToast("برنامه روی دستگاه نصب شد.");
  });
  el.installBtn.addEventListener("click", async () => {
    if (!state.installPrompt) return;
    const promptEvent = state.installPrompt;
    state.installPrompt = null;
    el.installBtn.hidden = true;
    promptEvent.prompt();
    try {
      const choice = await promptEvent.userChoice;
      if (choice && choice.outcome !== "accepted") {
        // Keep the button available if the user dismissed the browser prompt.
        // (beforeinstallprompt will not fire again in this page load, so hide it.)
        el.installBtn.hidden = true;
      }
    } catch {
      /* ignore */
    }
  });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  const secure =
    location.protocol === "https:" ||
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.hostname === "[::1]";
  if (!secure) {
    console.info("Service worker needs HTTPS or localhost; installability is disabled on plain HTTP.");
    return;
  }

  // Auto-refresh installed PWA when a new service worker version takes control.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .then((registration) => {
        registration.update().catch(() => {});
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") {
            registration.update().catch(() => {});
          }
        });
      })
      .catch((error) => {
        console.warn("Service worker registration failed:", error?.message || error);
      });
  });
}

/* ==========================================================================
   boot
   ========================================================================== */

async function init() {
  buildModelOptions();
  bindEvents();
  updateOnlineState();
  setupInstallPrompt();
  registerServiceWorker();

  if (navigator.clipboard && typeof navigator.clipboard.read === "function") {
    el.pasteBtn.hidden = false;
  }

  await reloadNotes();

  // Reflect settings in the interface.
  for (const button of document.querySelectorAll(".nav-item")) {
    button.setAttribute("aria-current", button.dataset.tabTarget === "notes" ? "page" : "false");
    if (button.dataset.tabTarget !== "notes") button.removeAttribute("aria-current");
  }
  updateKeyCallout();
  setBusyUI(false);

  const params = new URLSearchParams(location.search);
  if (params.get("action") === "extract") {
    switchTab("extract");
  } else {
    switchTab("notes");
  }

  // First visit without a key: open settings once, like the desktop first run.
  let firstRunDone = false;
  try {
    firstRunDone = localStorage.getItem(FIRST_RUN_KEY) === "1";
  } catch {
    firstRunDone = true;
  }
  if (!state.settings.apiKey && !firstRunDone) {
    setTimeout(() => openSettings({ focusKey: true }), 400);
  }
  // Handle share-target redirect: read cached shared image, immediately delete it, then load.
  const shareParams = new URLSearchParams(location.search);
  if (shareParams.get("shared") === "1" && "caches" in window) {
    try {
      const cache = await caches.open("i2t-share-temp");
      const cachedResponse = await cache.match("./__shared_image__");
      if (cachedResponse) {
        const blob = await cachedResponse.blob();
        const encodedName = cachedResponse.headers.get("X-File-Name") || "shared.png";
        let fileName = "shared.png";
        try {
          fileName = decodeURIComponent(encodedName);
        } catch {
          fileName = "shared.png";
        }
        const fileType = blob.type || cachedResponse.headers.get("Content-Type") || "image/png";
        await cache.delete("./__shared_image__");
        const file = new File([blob], fileName, { type: fileType });
        switchTab("extract");
        await applyImageFile(file);
      } else {
        await cache.delete("./__shared_image__");
      }
    } catch (error) {
      console.warn("Failed to process shared image:", error);
    } finally {
      history.replaceState({}, document.title, "./?action=extract");
    }
  }
  if (window.matchMedia("(display-mode: standalone)").matches) {
    document.body.classList.add("is-standalone");
  }
}

init().catch((error) => {
  console.error("Failed to start the app:", error);
  showToast("بارگذاری برنامه ناموفق بود. صفحه را دوباره باز کنید.", "error");
});
