(() => {
  "use strict";

  /* ========================================================================
     Constants + state
     ======================================================================== */

  const THEME_KEY = "mcq-recall.theme";
  const PENDING_SECTION_KEY = "mcq-recall.open-section.v1";
  const MAX_FILES = 20;
  const MAX_PAGES = 20;
  const MAX_SOURCE_PREVIEWS = 40;

  const IMAGE_TYPES = new Set([
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "image/bmp",
  ]);

  const OCR_STAGE_LABELS = {
    "loading tesseract core": "Loading local OCR engine",
    "initializing tesseract": "Starting local reader",
    "loading language traineddata": "Loading English model",
    "initializing api": "Preparing the reader",
    "recognizing text": "Reading page",
  };

  const ui = {
    canOcr: location.protocol === "http:" || location.protocol === "https:",
    storageAvailable: true,
    busy: false,
    reviewFrozen: false,
    selectedFiles: [],
    sourcePages: [],
    parseState: null,
    rawOcr: "",
    toastTimer: 0,
    parseTimer: 0,
    announceTimer: 0,
    pendingDelete: null,
    warningSignature: "",
    lastProgressPaint: 0,
    pageTotal: 0,
    pageIndex: 0,
    currentPageLabel: "",
    currentPass: 0,
    tesseractScriptPromise: null,
    pdfjsPromise: null,
  };

  let els = {};

  /* ========================================================================
     Small helpers
     ======================================================================== */

  function byId(id) {
    return document.getElementById(id);
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatDate(value) {
    try {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return "";
      return new Intl.DateTimeFormat(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      }).format(date);
    } catch (_) {
      return "";
    }
  }

  function showToast(message) {
    window.clearTimeout(ui.toastTimer);
    els.toastMessage.textContent = message;
    els.toast.classList.add("is-visible");
    ui.toastTimer = window.setTimeout(() => {
      els.toast.classList.remove("is-visible");
    }, 3200);
  }

  function announce(message) {
    window.clearTimeout(ui.announceTimer);
    els.liveRegion.textContent = "";
    ui.announceTimer = window.setTimeout(() => {
      els.liveRegion.textContent = message;
    }, 30);
  }

  function makeFileKey(file) {
    return `${file.name}:${file.size}:${file.lastModified}`;
  }

  function isPdfFile(file) {
    return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  }

  function isImageFile(file) {
    if (IMAGE_TYPES.has(file.type)) return true;
    if (!file.type && /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) return true;
    return /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)
      && (file.type === "" || file.type.startsWith("image/"));
  }

  function setButtonDisabled(button, disabled) {
    if (button) button.disabled = Boolean(disabled);
  }

  function reservedSectionNames() {
    return Array.isArray(window.MCQ_DATA?.sections)
      ? window.MCQ_DATA.sections.map((section) => section.name)
      : [];
  }

  function currentImportedNames() {
    const read = window.MCQCustomBanks ? window.MCQCustomBanks.read() : { sections: [] };
    return (read.sections || []).map((section) => section.name);
  }

  function allReservedNames() {
    return [...reservedSectionNames(), ...currentImportedNames()];
  }

  function setSaveEnabled(enabled) {
    setButtonDisabled(els.saveSections, !enabled || ui.busy || !ui.storageAvailable || ui.reviewFrozen);
  }

  function beginStudy(sectionId) {
    if (sectionId) {
      try {
        localStorage.setItem(PENDING_SECTION_KEY, sectionId);
      } catch (_) { /* The app falls back to the saved active section. */ }
    }
    window.location.href = "index.html";
  }

  /* ========================================================================
     Theme
     ======================================================================== */

  function savedTheme() {
    try {
      const value = localStorage.getItem(THEME_KEY);
      return value === "light" || value === "dark" ? value : null;
    } catch (_) {
      return null;
    }
  }

  function syncThemeControl() {
    const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const next = theme === "dark" ? "light" : "dark";
    els.themeBtn.setAttribute("aria-label", `Switch to ${next} mode`);
    els.themeBtn.title = `Switch to ${next} mode`;
  }

  function applyTheme(theme, persist = true) {
    const next = theme === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", next === "dark" ? "#0c1411" : "#f5f4ee");
    syncThemeControl();
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch (_) { /* not essential */ }
    }
  }

  function initTheme() {
    if (!document.documentElement.dataset.theme) {
      const dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      applyTheme(dark ? "dark" : "light", false);
    } else {
      syncThemeControl();
    }

    els.themeBtn.addEventListener("click", () => {
      const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
      applyTheme(current === "dark" ? "light" : "dark", true);
    });

    if (window.matchMedia) {
      const query = window.matchMedia("(prefers-color-scheme: dark)");
      const onChange = (event) => {
        if (!savedTheme()) applyTheme(event.matches ? "dark" : "light", false);
      };
      if (typeof query.addEventListener === "function") query.addEventListener("change", onChange);
      else if (typeof query.addListener === "function") query.addListener(onChange);
    }
  }

  /* ========================================================================
     Element cache + protocol gate
     ======================================================================== */

  function cacheElements() {
    els = {
      themeBtn: byId("theme-btn"),
      serverGate: byId("server-gate"),
      workspace: byId("import-workspace"),
      storageNotice: byId("storage-notice"),

      dropzone: byId("dropzone"),
      fileInput: byId("file-input"),
      chooseFiles: byId("choose-files"),
      fileList: byId("file-list"),
      readPages: byId("read-pages"),
      clearFiles: byId("clear-files"),
      ocrProgress: byId("ocr-progress"),
      ocrStatus: byId("ocr-status"),
      ocrPercent: byId("ocr-percent"),
      ocrTrack: byId("ocr-track"),
      ocrBar: byId("ocr-bar"),
      ocrSub: byId("ocr-sub"),

      reviewEmpty: byId("review-empty"),
      startText: byId("start-text"),
      reviewEditor: byId("review-editor"),
      reviewText: byId("review-text"),
      clearReview: byId("clear-review"),
      parseSummary: byId("parse-summary"),
      rawWrap: byId("raw-wrap"),
      rawOcr: byId("raw-ocr"),
      sourcePagesWrap: byId("source-pages-wrap"),
      sourcePages: byId("source-pages"),
      sectionPreview: byId("section-preview"),
      saveBar: document.querySelector(".save-bar"),
      saveNote: byId("save-note"),
      warningConfirmWrap: byId("warning-confirm-wrap"),
      warningConfirm: byId("warning-confirm"),
      saveSections: byId("save-sections"),
      saveSuccess: byId("save-success"),
      saveSuccessTitle: byId("save-success-title"),
      studyNow: byId("study-now"),
      importMore: byId("import-more"),

      libraryEmpty: byId("library-empty"),
      libraryList: byId("library-list"),
      exportBackup: byId("export-backup"),
      restoreBackup: byId("restore-backup"),
      restoreInput: byId("restore-input"),

      deleteDialog: byId("delete-dialog"),
      deleteSectionName: byId("delete-section-name"),
      confirmDelete: byId("confirm-delete"),

      imageDialog: byId("image-dialog"),
      imageDialogImg: byId("image-dialog-img"),

      toast: byId("toast"),
      toastMessage: byId("toast-message"),
      liveRegion: byId("live-region"),
    };
  }

  function initProtocolGate() {
    if (ui.canOcr) {
      els.serverGate.hidden = true;
      els.workspace.hidden = false;
      return true;
    }

    els.serverGate.hidden = false;
    els.workspace.hidden = true;
    return false;
  }

  /* ========================================================================
     File selection
     ======================================================================== */

  function updateUploadControls() {
    const frozen = ui.reviewFrozen;
    const hasFiles = ui.selectedFiles.length > 0;
    setButtonDisabled(els.chooseFiles, ui.busy || frozen);
    setButtonDisabled(els.fileInput, ui.busy || frozen);
    setButtonDisabled(els.readPages, ui.busy || frozen || !hasFiles || !ui.canOcr);
    setButtonDisabled(els.clearFiles, ui.busy || frozen || !hasFiles);
    els.dropzone.classList.toggle("is-disabled", ui.busy || frozen);
    els.fileList.querySelectorAll(".file-remove").forEach((button) => {
      button.disabled = ui.busy || frozen;
    });
  }

  function renderFileList() {
    els.fileList.replaceChildren();
    if (!ui.selectedFiles.length) {
      els.fileList.hidden = true;
      updateUploadControls();
      return;
    }

    els.fileList.hidden = false;
    const fragment = document.createDocumentFragment();

    ui.selectedFiles.forEach((item) => {
      const row = document.createElement("div");
      row.className = "file-item";

      const thumb = document.createElement("div");
      thumb.className = "file-thumb";
      if (item.kind === "image" && item.objectUrl) {
        const img = document.createElement("img");
        img.src = item.objectUrl;
        img.alt = "";
        thumb.append(img);
      } else {
        thumb.textContent = "PDF";
      }

      const meta = document.createElement("div");
      meta.className = "file-meta";
      const name = document.createElement("strong");
      name.textContent = item.file.name;
      const detail = document.createElement("span");
      detail.textContent = item.kind === "pdf"
        ? `PDF · ${formatBytes(item.file.size)}`
        : `${item.file.type.replace("image/", "").toUpperCase() || "IMAGE"} · ${formatBytes(item.file.size)}`;
      meta.append(name, detail);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "file-remove";
      remove.setAttribute("aria-label", `Remove ${item.file.name}`);
      remove.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        </svg>`;
      remove.addEventListener("click", () => removeFile(item.id));

      row.append(thumb, meta, remove);
      fragment.append(row);
    });

    els.fileList.append(fragment);
    updateUploadControls();
  }

  function revokeItemUrl(item) {
    if (item.objectUrl) {
      URL.revokeObjectURL(item.objectUrl);
      item.objectUrl = "";
    }
  }

  function addFiles(files) {
    if (ui.busy || ui.reviewFrozen) return;

    const incoming = Array.from(files || []);
    if (!incoming.length) return;

    const existingKeys = new Set(ui.selectedFiles.map((item) => item.fileKey));
    const skipped = [];
    let added = 0;
    let hitLimit = false;

    incoming.forEach((file) => {
      if (!isPdfFile(file) && !isImageFile(file)) {
        skipped.push(file.name);
        return;
      }
      if (ui.selectedFiles.length >= MAX_FILES) {
        hitLimit = true;
        return;
      }

      const key = makeFileKey(file);
      if (existingKeys.has(key)) return;

      const item = {
        id: `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        fileKey: key,
        kind: isPdfFile(file) ? "pdf" : "image",
        objectUrl: "",
      };
      if (item.kind === "image") item.objectUrl = URL.createObjectURL(file);
      ui.selectedFiles.push(item);
      existingKeys.add(key);
      added += 1;
    });

    els.ocrProgress.hidden = true;
    renderFileList();

    if (hitLimit) showToast(`Only ${MAX_FILES} files can be added at once.`);
    else if (skipped.length) showToast(`Skipped ${skipped.length} unsupported file${skipped.length === 1 ? "" : "s"}. Use PNG, JPG, WEBP, GIF, BMP, or PDF.`);
    else if (added) announce(`${added} ${added === 1 ? "file" : "files"} added.`);
  }

  function removeFile(id) {
    if (ui.busy) return;
    const item = ui.selectedFiles.find((entry) => entry.id === id);
    if (!item) return;
    revokeItemUrl(item);
    ui.selectedFiles = ui.selectedFiles.filter((entry) => entry.id !== id);
    renderFileList();
  }

  function clearSelectedFiles(silent = false) {
    ui.selectedFiles.forEach(revokeItemUrl);
    ui.selectedFiles = [];
    els.fileInput.value = "";
    renderFileList();
    if (!silent) announce("Selected files cleared.");
  }

  /* ========================================================================
     OCR engine + PDF loading
     ======================================================================== */

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Could not load ${src}`));
      document.head.append(script);
    });
  }

  async function ensureTesseract() {
    if (window.Tesseract) return window.Tesseract;
    if (!ui.tesseractScriptPromise) {
      ui.tesseractScriptPromise = loadScript("vendor/tesseract/tesseract.min.js")
        .then(() => {
          if (!window.Tesseract) throw new Error("The local OCR engine did not start.");
          return window.Tesseract;
        })
        .catch((error) => {
          ui.tesseractScriptPromise = null;
          throw error;
        });
    }
    return ui.tesseractScriptPromise;
  }

  async function ensurePdfJs() {
    if (ui.pdfjsPromise) return ui.pdfjsPromise;
    const moduleUrl = new URL("vendor/pdfjs/pdf.min.mjs", document.baseURI).href;
    ui.pdfjsPromise = import(moduleUrl)
      .then((pdfjs) => {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "vendor/pdfjs/pdf.worker.min.mjs",
          document.baseURI
        ).href;
        return pdfjs;
      })
      .catch((error) => {
        ui.pdfjsPromise = null;
        throw error;
      });
    return ui.pdfjsPromise;
  }

  function clampPercent(value) {
    return Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  }

  function withTimeout(promise, timeoutMs, message) {
    let timer = 0;
    const timeout = new Promise((_, reject) => {
      timer = window.setTimeout(() => reject(new Error(message)), timeoutMs);
    });
    return Promise.race([
      Promise.resolve(promise).finally(() => window.clearTimeout(timer)),
      timeout,
    ]);
  }

  function updateProgress({ status, percent, sub, indeterminate } = {}) {
    if (els.ocrProgress.hidden) {
      els.ocrProgress.hidden = false;
    }
    if (status !== undefined) els.ocrStatus.textContent = status;
    if (sub !== undefined) els.ocrSub.textContent = sub;

    const isIndeterminate = Boolean(indeterminate);
    els.ocrTrack.classList.toggle("is-indeterminate", isIndeterminate);

    if (isIndeterminate) {
      els.ocrPercent.textContent = "";
      els.ocrBar.style.width = "35%";
      els.ocrTrack.removeAttribute("aria-valuenow");
      return;
    }

    const value = clampPercent(percent);
    els.ocrPercent.textContent = `${Math.round(value)}%`;
    els.ocrBar.style.width = `${value}%`;
    els.ocrTrack.setAttribute("aria-valuenow", String(Math.round(value)));
  }

  function showOcrError(message) {
    updateProgress({
      status: "Reading failed",
      sub: message,
      percent: 0,
      indeterminate: false,
    });
    announce("Reading failed. " + message);
    showToast(message);
  }

  function mapStage(status) {
    return OCR_STAGE_LABELS[status] || "Preparing the reader";
  }

  async function buildPlan(files) {
    const jobs = [];
    const docs = [];
    let truncated = false;

    for (const item of files) {
      if (jobs.length >= MAX_PAGES) {
        truncated = true;
        break;
      }

      if (item.kind === "image") {
        jobs.push({
          kind: "image",
          file: item.file,
          label: item.file.name,
        });
        continue;
      }

      updateProgress({
        status: "Opening PDF",
        sub: item.file.name,
        indeterminate: true,
      });

      const pdfjs = await ensurePdfJs();
      const bytes = new Uint8Array(await item.file.arrayBuffer());
      let doc;
      try {
        doc = await withTimeout(
          pdfjs.getDocument({ data: bytes }).promise,
          20000,
          `“${item.file.name}” took too long to open.`
        );
      } catch (error) {
        throw new Error(`Could not open “${item.file.name}”. The PDF may be damaged or password-protected.`);
      }
      docs.push(doc);

      const room = MAX_PAGES - jobs.length;
      const count = Math.min(doc.numPages, room);
      if (doc.numPages > count) truncated = true;

      for (let pageNumber = 1; pageNumber <= count; pageNumber += 1) {
        jobs.push({
          kind: "pdf",
          pdf: doc,
          pageNumber,
          label: `${item.file.name} · page ${pageNumber}`,
        });
      }
    }

    return { jobs, docs, truncated };
  }

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("This image could not be read by the browser."));
      };
      image.src = url;
    });
  }

  function makePreview(canvas, maxWidth = 900) {
    const scale = Math.min(1, maxWidth / Math.max(1, canvas.width));
    const preview = document.createElement("canvas");
    preview.width = Math.max(1, Math.round(canvas.width * scale));
    preview.height = Math.max(1, Math.round(canvas.height * scale));
    const ctx = preview.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, preview.width, preview.height);
    ctx.drawImage(canvas, 0, 0, preview.width, preview.height);
    return preview.toDataURL("image/jpeg", 0.82);
  }

  function scaledCanvas(sourceWidth, sourceHeight, maxPixels = 12000000) {
    let scale = 1;
    if (sourceWidth < 1500) scale = Math.min(2.2, 1500 / sourceWidth);
    else if (sourceWidth > 2600) scale = 2600 / sourceWidth;

    let width = Math.max(1, Math.round(sourceWidth * scale));
    let height = Math.max(1, Math.round(sourceHeight * scale));
    const pixels = width * height;
    if (pixels > maxPixels) {
      const factor = Math.sqrt(maxPixels / pixels);
      width = Math.max(1, Math.round(width * factor));
      height = Math.max(1, Math.round(height * factor));
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    return { canvas, ctx };
  }

  async function prepareImageJob(job) {
    let bitmap = null;
    let image = null;
    try {
      if (typeof createImageBitmap === "function") {
        try {
          bitmap = await createImageBitmap(job.file, { imageOrientation: "from-image" });
        } catch (_) {
          bitmap = null;
        }
      }
      if (!bitmap) {
        image = await loadImageFromFile(job.file);
      }

      const sourceWidth = bitmap ? bitmap.width : image.naturalWidth;
      const sourceHeight = bitmap ? bitmap.height : image.naturalHeight;
      if (!sourceWidth || !sourceHeight) throw new Error("The image has no readable dimensions.");

      const { canvas, ctx } = scaledCanvas(sourceWidth, sourceHeight);
      if (bitmap) ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      else ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

      return {
        canvas,
        preview: makePreview(canvas),
        label: job.label,
      };
    } finally {
      if (bitmap && typeof bitmap.close === "function") bitmap.close();
    }
  }

  async function preparePdfJob(job) {
    const page = await job.pdf.getPage(job.pageNumber);
    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(4, Math.max(1, 1800 / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await withTimeout(
        page.render({ canvasContext: ctx, viewport, intent: "print" }).promise,
        30000,
        "Rendering this PDF page took too long."
      );
      return {
        canvas,
        preview: makePreview(canvas),
        label: job.label,
      };
    } finally {
      if (typeof page.cleanup === "function") page.cleanup();
    }
  }

  function appendSourcePages(previews) {
    previews.forEach((preview) => {
      ui.sourcePages.push({
        id: `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        label: preview.label,
        dataUrl: preview.preview,
      });
    });
    if (ui.sourcePages.length > MAX_SOURCE_PREVIEWS) {
      ui.sourcePages = ui.sourcePages.slice(-MAX_SOURCE_PREVIEWS);
    }
    renderSourcePages();
  }

  function renderSourcePages() {
    els.sourcePages.replaceChildren();
    const hasPages = ui.sourcePages.length > 0;
    els.sourcePagesWrap.hidden = !hasPages;
    if (!hasPages) return;

    const fragment = document.createDocumentFragment();
    ui.sourcePages.forEach((page, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "source-page";
      button.title = page.label;
      button.setAttribute("aria-label", `Open preview of ${page.label}`);
      const img = document.createElement("img");
      img.src = page.dataUrl;
      img.alt = "";
      button.append(img);
      button.addEventListener("click", () => openImagePreview(page));
      fragment.append(button);
    });
    els.sourcePages.append(fragment);
  }

  function openImagePreview(page) {
    els.imageDialogImg.src = page.dataUrl;
    els.imageDialogImg.alt = `Preview of ${page.label}`;
    if (typeof els.imageDialog.showModal === "function") {
      if (!els.imageDialog.open) els.imageDialog.showModal();
    } else {
      els.imageDialog.setAttribute("open", "");
    }
  }

  /* ========================================================================
     Reading pages
     ======================================================================== */

  function setBusy(value) {
    ui.busy = Boolean(value);
    els.readPages.textContent = ui.busy ? "Reading…" : "Read answers";
    els.reviewText.readOnly = ui.busy || ui.reviewFrozen;
    setButtonDisabled(els.clearReview, ui.busy || ui.reviewFrozen);
    setButtonDisabled(els.restoreBackup, ui.busy);
    setButtonDisabled(els.exportBackup, ui.busy || !librarySections().length);
    updateUploadControls();
    updateSaveState();
  }

  function handleWorkerLog(message) {
    if (!message || !message.status) return;
    const stage = message.status;
    const progress = Number.isFinite(message.progress) ? message.progress : 0;

    if (stage === "recognizing text" && ui.pageTotal > 0) {
      const passProgress = Math.max(0, Math.min(1, progress));
      const overall = ((ui.pageIndex + (ui.currentPass + passProgress) / 2) / ui.pageTotal) * 100;
      const phase = ui.currentPass === 0 ? "Finding section headings" : "Reading answers";
      const now = performance.now();
      if (now - ui.lastProgressPaint > 80 || progress >= 1) {
        ui.lastProgressPaint = now;
        updateProgress({
          status: `${phase} · page ${ui.pageIndex + 1} of ${ui.pageTotal}`,
          sub: ui.currentPageLabel,
          percent: overall,
          indeterminate: false,
        });
      }
      return;
    }

    updateProgress({
      status: mapStage(stage),
      sub: ui.currentPageLabel || "This can take a moment the first time.",
      indeterminate: true,
    });
  }

  async function readPages() {
    if (ui.busy || ui.reviewFrozen) return;
    if (!ui.canOcr) {
      showToast("Open the app with Start MCQ Recall.bat to read images.");
      return;
    }
    if (!ui.selectedFiles.length) {
      showToast("Add at least one page first.");
      return;
    }

    setBusy(true);
    updateProgress({
      status: "Preparing pages",
      sub: "",
      indeterminate: true,
    });
    announce("Preparing pages for local reading.");

    let worker = null;
    let plan = null;

    try {
      plan = await buildPlan(ui.selectedFiles);
      if (!plan.jobs.length) {
        throw new Error("No readable pages were found.");
      }

      ui.pageTotal = plan.jobs.length;
      ui.pageIndex = 0;
      ui.currentPageLabel = "";
      els.ocrProgress.hidden = false;

      const Tesseract = await ensureTesseract();
      updateProgress({
        status: "Loading local OCR engine",
        sub: "The reader is bundled with the app.",
        indeterminate: true,
      });

      worker = await Tesseract.createWorker("eng", 1, {
        workerPath: "vendor/tesseract/worker.min.js",
        corePath: "vendor/tesseract/core",
        langPath: "vendor/tesseract",
        logger: handleWorkerLog,
        errorHandler: (error) => console.error("MCQ Recall OCR:", error),
      });

      await worker.setParameters({
        preserve_interword_spaces: "1",
      });

      const pages = [];

      for (let index = 0; index < plan.jobs.length; index += 1) {
        const job = plan.jobs[index];
        ui.pageIndex = index;
        ui.currentPageLabel = job.label;
        ui.currentPass = 0;
        ui.lastProgressPaint = 0;
        updateProgress({
          status: `Scanning headings · page ${index + 1} of ${plan.jobs.length}`,
          sub: job.label,
          percent: (index / plan.jobs.length) * 100,
          indeterminate: false,
        });
        announce(`Reading page ${index + 1} of ${plan.jobs.length}.`);

        const prepared = job.kind === "image"
          ? await prepareImageJob(job)
          : await preparePdfJob(job);

        // Pass 1: normal page layout. This is the best pass for headings.
        await worker.setParameters({
          tessedit_pageseg_mode: "3",
          preserve_interword_spaces: "1",
        });
        const headingResult = await worker.recognize(prepared.canvas);
        const headingText = typeof headingResult.data.text === "string"
          ? headingResult.data.text
          : "";

        // Pass 2: sparse text. This is much better at keeping every table
        // cell, because it does not try to interpret the table layout.
        ui.currentPass = 1;
        ui.lastProgressPaint = 0;
        updateProgress({
          status: `Reading answers · page ${index + 1} of ${plan.jobs.length}`,
          sub: job.label,
          percent: ((index + 0.5) / plan.jobs.length) * 100,
          indeterminate: false,
        });
        await worker.setParameters({
          tessedit_pageseg_mode: "11",
          preserve_interword_spaces: "1",
        });
        const answerResult = await worker.recognize(prepared.canvas);
        const answerText = typeof answerResult.data.text === "string"
          ? answerResult.data.text
          : "";

        pages.push({
          label: prepared.label,
          headingText,
          answerText,
          preview: prepared.preview,
        });

        updateProgress({
          status: `Read page ${index + 1} of ${plan.jobs.length}`,
          sub: job.label,
          percent: ((index + 1) / plan.jobs.length) * 100,
          indeterminate: false,
        });

        prepared.canvas.width = 0;
        prepared.canvas.height = 0;
      }

      updateProgress({
        status: "Reading complete",
        sub: plan.truncated
          ? `Read ${plan.jobs.length} pages. Only the first ${MAX_PAGES} pages of this batch were processed.`
          : `Read ${plan.jobs.length} page${plan.jobs.length === 1 ? "" : "s"}. Review the extracted text before saving.`,
        percent: 100,
        indeterminate: false,
      });

      handleExtractedPages(pages);

      if (plan.truncated) {
        showToast(`Only the first ${MAX_PAGES} pages were read. Add the rest in another batch.`);
      }
    } catch (error) {
      console.error("MCQ Recall page import failed:", error);
      showOcrError(
        error && error.message
          ? error.message
          : "Could not read these pages. Try clearer images or a smaller PDF."
      );
    } finally {
      if (worker) {
        try { await worker.terminate(); } catch (_) { /* ignore */ }
      }
      if (plan && plan.docs.length) {
        plan.docs.forEach((doc) => {
          try { doc.destroy(); } catch (_) { /* ignore */ }
        });
      }
      setBusy(false);
    }
  }

  function mergeHeadingNames(answerParsed, headingParsed) {
    if (!answerParsed.sections.length || !headingParsed.sections.length) return answerParsed;
    if (headingParsed.sections.length !== answerParsed.sections.length) return answerParsed;

    const usedNames = new Set();
    const sections = answerParsed.sections.map((section, index) => {
      let name = headingParsed.sections[index]?.name || section.name;
      if (/^imported section \d+$/i.test(name)) name = section.name;
      name = name
        .replace(/^(sample|example|specimen)\s+(answer\s+)?(table|sheet)\s+/i, "")
        .trim() || section.name;

      let unique = name;
      let counter = 2;
      while (usedNames.has(unique.toLowerCase())) {
        unique = `${name} (${counter})`;
        counter += 1;
      }
      usedNames.add(unique.toLowerCase());
      return { ...section, name: unique };
    });

    return { ...answerParsed, sections };
  }

  function handleExtractedPages(pages) {
    if (!pages || !pages.length) {
      showOcrError("No pages were read. Try again with a clearer image.");
      return;
    }

    const answersRaw = pages.map((page) => page.answerText).join("\n\n").trim();
    const headingsRaw = pages.map((page) => page.headingText).join("\n\n").trim();
    const displayRaw = pages.map((page) => (
      `--- ${page.label} · headings ---\n${page.headingText.trim()}\n\n`
      + `--- ${page.label} · answers ---\n${page.answerText.trim()}`
    )).join("\n\n");

    if (!answersRaw && !headingsRaw) {
      showOcrError("No text was found on those pages. Try a clearer scan or type the answers into the review editor.");
      return;
    }

    ui.rawOcr = displayRaw;
    els.rawOcr.textContent = displayRaw;
    els.rawWrap.hidden = false;
    appendSourcePages(pages);

    const answerParsed = window.MCQImportParser.parse(answersRaw);
    const headingParsed = window.MCQImportParser.parse(headingsRaw);

    let baseParsed = answerParsed;
    let baseRaw = answersRaw;
    if (!answerParsed.sections.length && headingParsed.sections.length) {
      baseParsed = headingParsed;
      baseRaw = headingsRaw;
    }

    const merged = mergeHeadingNames(baseParsed, headingParsed);
    let addition = "";

    if (merged.sections.length > 0 && merged.errors.length === 0) {
      addition = window.MCQImportParser.formatSections(merged.sections);
    } else {
      // Preserve every token if there were duplicates or no headings:
      // the review editor can still be corrected by hand.
      addition = baseRaw || answersRaw || headingsRaw;
    }

    const existing = els.reviewText.value.trim();
    els.reviewText.value = existing ? `${existing}\n\n${addition}` : addition;
    els.reviewEmpty.hidden = true;
    els.reviewEditor.hidden = false;
    els.reviewText.readOnly = false;
    ui.reviewFrozen = false;
    clearSelectedFiles(true);

    updateParseNow();
    const parsedCount = ui.parseState ? ui.parseState.stats.sectionCount : 0;
    if (!merged.sections.length) {
      showToast("Pages read, but no answer pattern was detected. Edit the text or use the original OCR below.");
    } else if (merged.errors.length) {
      showToast("Pages read. Some answers need your review before saving.");
    } else {
      showToast(`Read ${pages.length} page${pages.length === 1 ? "" : "s"}. Review the detected sections.`);
      announce(`${parsedCount} section${parsedCount === 1 ? "" : "s"} detected.`);
    }

    if (window.matchMedia("(max-width: 1040px)").matches) {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      els.reviewEditor.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    }
  }

  /* ========================================================================
     Review editor + parser preview
     ======================================================================== */

  function showEditor(empty = false) {
    els.reviewEmpty.hidden = true;
    els.reviewEditor.hidden = false;
    els.reviewText.readOnly = false;
    if (empty) els.reviewText.value = "";
    updateParseNow();
    els.reviewText.focus();
  }

  function clearReview({ keepFiles = false } = {}) {
    if (ui.busy) return;
    els.reviewText.value = "";
    els.reviewEmpty.hidden = false;
    els.reviewEditor.hidden = true;
    els.parseSummary.replaceChildren();
    els.sectionPreview.replaceChildren();
    els.rawWrap.hidden = true;
    els.rawOcr.textContent = "";
    ui.rawOcr = "";
    ui.sourcePages = [];
    renderSourcePages();
    ui.reviewFrozen = false;
    ui.parseState = null;
    els.reviewText.readOnly = false;
    els.saveSuccess.hidden = true;
    if (els.saveBar) els.saveBar.hidden = false;
    els.ocrProgress.hidden = true;
    if (!keepFiles) clearSelectedFiles(true);
    updateSaveState();
    updateUploadControls();
  }

  function currentReviewText() {
    return els.reviewText.value;
  }

  function scheduleParse() {
    window.clearTimeout(ui.parseTimer);
    ui.parseTimer = window.setTimeout(() => {
      updateParseNow();
    }, 180);
  }

  function updateSaveState() {
    if (!els.saveSections) return;

    const warnings = ui.parseState && ui.parseState.errors.length === 0
      ? ui.parseState.warnings
      : [];
    const hasSections = Boolean(ui.parseState && ui.parseState.sections.length);
    const needsWarningAck = Boolean(
      hasSections
      && warnings.length > 0
      && ui.parseState.errors.length === 0
      && !ui.reviewFrozen
    );

    if (needsWarningAck) {
      const signature = warnings.join("||");
      if (signature !== ui.warningSignature) {
        ui.warningSignature = signature;
        els.warningConfirm.checked = false;
      }
      els.warningConfirmWrap.hidden = false;
    } else {
      ui.warningSignature = "";
      els.warningConfirm.checked = false;
      els.warningConfirmWrap.hidden = true;
    }

    const needsAck = needsWarningAck && !els.warningConfirm.checked;
    const canSave = Boolean(
      ui.parseState
      && hasSections
      && ui.parseState.errors.length === 0
      && ui.storageAvailable
      && !ui.busy
      && !ui.reviewFrozen
      && !needsAck
    );

    setSaveEnabled(canSave);
    if (ui.reviewFrozen) {
      els.saveNote.textContent = "Saved to your library.";
      return;
    }
    if (!ui.storageAvailable) {
      els.saveNote.textContent = "Local storage is unavailable, so saving is disabled.";
      return;
    }
    if (!ui.parseState || !currentReviewText().trim()) {
      els.saveNote.textContent = "Add or paste answers to begin.";
      return;
    }
    if (ui.parseState.errors.length) {
      els.saveNote.textContent = "Fix the errors above before saving.";
      return;
    }
    if (!ui.parseState.sections.length) {
      els.saveNote.textContent = "No sections are ready yet.";
      return;
    }
    const sectionCount = ui.parseState.stats.sectionCount;
    const answerCount = ui.parseState.stats.answerCount;
    const warningCount = ui.parseState.warnings.length;
    if (warningCount) {
      els.saveNote.textContent = needsAck
        ? `${sectionCount} section${sectionCount === 1 ? "" : "s"} · ${answerCount} answers · check the numbering box below.`
        : `${sectionCount} section${sectionCount === 1 ? "" : "s"} · ${answerCount} answers · warnings checked.`;
    } else {
      els.saveNote.textContent = `${sectionCount} section${sectionCount === 1 ? "" : "s"} · ${answerCount} answers · ready to save.`;
    }
  }

  function renderParseSummary(parsed) {
    els.parseSummary.replaceChildren();
    if (!parsed || !currentReviewText().trim()) {
      updateSaveState();
      return;
    }

    const chips = document.createElement("div");
    chips.className = "parse-chips";
    const sectionChip = document.createElement("span");
    sectionChip.className = "summary-chip is-accent";
    sectionChip.textContent = `${parsed.stats.sectionCount} section${parsed.stats.sectionCount === 1 ? "" : "s"}`;
    const answerChip = document.createElement("span");
    answerChip.className = "summary-chip";
    answerChip.textContent = `${parsed.stats.answerCount} answer${parsed.stats.answerCount === 1 ? "" : "s"}`;
    chips.append(sectionChip, answerChip);

    if (parsed.warnings.length) {
      const warningChip = document.createElement("span");
      warningChip.className = "summary-chip is-warning";
      warningChip.textContent = `${parsed.warnings.length} warning${parsed.warnings.length === 1 ? "" : "s"}`;
      chips.append(warningChip);
    }
    if (parsed.errors.length) {
      const errorChip = document.createElement("span");
      errorChip.className = "summary-chip is-error";
      errorChip.textContent = `${parsed.errors.length} error${parsed.errors.length === 1 ? "" : "s"}`;
      chips.append(errorChip);
    }
    els.parseSummary.append(chips);

    parsed.errors.forEach((error) => {
      const alert = document.createElement("div");
      alert.className = "parse-alert error";
      alert.textContent = error;
      els.parseSummary.append(alert);
    });

    if (parsed.warnings.length) {
      const alert = document.createElement("div");
      alert.className = "parse-alert";
      parsed.warnings.slice(0, 5).forEach((warning) => {
        const line = document.createElement("div");
        line.textContent = warning;
        alert.append(line);
      });
      if (parsed.warnings.length > 5) {
        const more = document.createElement("div");
        more.textContent = `+${parsed.warnings.length - 5} more warning${parsed.warnings.length - 5 === 1 ? "" : "s"}.`;
        alert.append(more);
      }
      els.parseSummary.append(alert);
    }

    updateSaveState();
  }

  function renderSectionPreview(parsed) {
    els.sectionPreview.replaceChildren();
    if (!parsed || !parsed.sections.length) return;

    const fragment = document.createDocumentFragment();

    parsed.sections.forEach((section) => {
      const card = document.createElement("article");
      card.className = "preview-section";

      const head = document.createElement("div");
      head.className = "preview-section-head";
      const name = document.createElement("span");
      name.className = "preview-section-name";
      name.textContent = section.name;
      const count = document.createElement("span");
      count.className = "preview-section-count";
      count.textContent = `${section.numbers.length} answer${section.numbers.length === 1 ? "" : "s"}`;
      head.append(name, count);

      const answers = document.createElement("div");
      answers.className = "preview-answers";
      section.numbers.forEach((number) => {
        const chip = document.createElement("span");
        chip.className = "answer-chip";
        const q = document.createElement("span");
        q.textContent = `Q${number}`;
        const a = document.createElement("strong");
        a.textContent = section.answers[number];
        chip.append(q, a);
        answers.append(chip);
      });

      card.append(head, answers);
      fragment.append(card);
    });

    els.sectionPreview.append(fragment);
  }

  function updateParseNow() {
    const text = currentReviewText();
    if (!els.reviewEditor.hidden && text.trim()) {
      ui.parseState = window.MCQImportParser.parse(text);
    } else {
      ui.parseState = null;
    }

    if (ui.parseState) {
      renderParseSummary(ui.parseState);
      renderSectionPreview(ui.parseState);
    } else {
      els.parseSummary.replaceChildren();
      els.sectionPreview.replaceChildren();
      updateSaveState();
    }
  }

  /* ========================================================================
     Saving imported sections
     ======================================================================== */

  function saveSections() {
    if (ui.busy || ui.reviewFrozen) return;
    updateParseNow();

    if (!ui.storageAvailable) {
      showToast("Local storage is unavailable. Imported sections cannot be saved.");
      return;
    }
    if (!ui.parseState || !ui.parseState.sections.length) {
      showToast("There are no sections to save yet.");
      return;
    }
    if (ui.parseState.errors.length) {
      showToast("Fix the errors in the review text before saving.");
      return;
    }
    if (ui.parseState.warnings.length && !els.warningConfirm.checked) {
      showToast("Check the numbering warnings before saving.");
      return;
    }

    const result = window.MCQCustomBanks.add(
      ui.parseState.sections,
      allReservedNames()
    );

    if (!result.ok) {
      showToast(result.error || "Could not save the imported sections.");
      return;
    }
    if (!result.added || result.added.length === 0) {
      showToast("No valid sections were added.");
      return;
    }

    ui.reviewFrozen = true;
    els.reviewText.readOnly = true;
    els.clearReview.disabled = true;
    els.saveSuccess.hidden = false;
    if (els.saveBar) els.saveBar.hidden = true;
    ui.parseState = null;
    els.saveSuccessTitle.textContent =
      `Added ${result.added.length} section${result.added.length === 1 ? "" : "s"} to your library.`;

    const first = result.added[0];
    if (first) {
      try {
        localStorage.setItem(PENDING_SECTION_KEY, first.id);
      } catch (_) { /* optional */ }
    }

    renderLibrary();
    updateUploadControls();
    updateSaveState();
    showToast(`Saved ${result.added.length} section${result.added.length === 1 ? "" : "s"} to your library.`);
    announce(`${result.added.length} section${result.added.length === 1 ? "" : "s"} saved.`);
    if (window.matchMedia("(max-width: 1040px)").matches) {
      els.saveSuccess.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function resetAfterSave() {
    clearReview({ keepFiles: true });
    clearSelectedFiles(true);
    els.ocrProgress.hidden = true;
    els.reviewEmpty.hidden = false;
    els.reviewEditor.hidden = true;
    els.saveSuccess.hidden = true;
    if (els.saveBar) els.saveBar.hidden = false;
    ui.reviewFrozen = false;
    updateUploadControls();
    updateSaveState();
    window.scrollTo({ top: 0, behavior: "smooth" });
    els.chooseFiles.focus({ preventScroll: true });
  }

  /* ========================================================================
     Imported library
     ======================================================================== */

  function librarySections() {
    if (!ui.storageAvailable) return [];
    return window.MCQCustomBanks.read().sections || [];
  }

  function renderLibrary() {
    const sections = librarySections();
    els.libraryList.replaceChildren();
    els.libraryEmpty.hidden = sections.length > 0;
    setButtonDisabled(els.exportBackup, sections.length === 0 || ui.busy);

    if (!sections.length) return;

    const fragment = document.createDocumentFragment();
    sections.forEach((section) => {
      const item = document.createElement("div");
      item.className = "library-item";

      const copy = document.createElement("div");
      copy.className = "library-item-copy";
      const name = document.createElement("strong");
      name.textContent = section.name;
      const meta = document.createElement("small");
      const count = Object.keys(section.answers).length;
      const date = formatDate(section.createdAt);
      meta.textContent = `${count} answer${count === 1 ? "" : "s"}${date ? ` · added ${date}` : ""}`;
      copy.append(name, meta);

      const actions = document.createElement("div");
      actions.className = "library-item-actions";

      const study = document.createElement("button");
      study.type = "button";
      study.className = "library-study";
      study.textContent = "Study";
      study.addEventListener("click", () => beginStudy(section.id));

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "library-delete";
      remove.setAttribute("aria-label", `Remove ${section.name}`);
      remove.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 7h16M9 7V4.5h6V7M6.5 7l.9 12h9.2l.9-12M10 11v5M14 11v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>`;
      remove.addEventListener("click", () => openDeleteDialog(section));

      actions.append(study, remove);
      item.append(copy, actions);
      fragment.append(item);
    });

    els.libraryList.append(fragment);
  }

  function openDeleteDialog(section) {
    ui.pendingDelete = section;
    els.deleteSectionName.textContent = section.name;
    if (typeof els.deleteDialog.showModal === "function") {
      if (!els.deleteDialog.open) els.deleteDialog.showModal();
    } else {
      els.deleteDialog.setAttribute("open", "");
    }
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  function confirmDelete() {
    if (!ui.pendingDelete) return;
    const result = window.MCQCustomBanks.remove(ui.pendingDelete.id);
    if (!result.ok) {
      showToast(result.error || "Could not remove that section.");
      return;
    }
    const name = ui.pendingDelete.name;
    ui.pendingDelete = null;
    closeDialog(els.deleteDialog);
    renderLibrary();
    showToast(`Removed “${name}” from your imported sections.`);
  }

  function exportBackup() {
    const sections = librarySections();
    if (!sections.length) return;
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      sections,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "mcq-recall-imported-sections.json";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Backup downloaded.");
  }

  function restoreBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        const sections = Array.isArray(parsed) ? parsed : parsed.sections;
        if (!Array.isArray(sections) || !sections.length) {
          showToast("That backup does not contain any sections.");
          return;
        }
        const result = window.MCQCustomBanks.add(sections, allReservedNames());
        if (!result.ok) {
          showToast(result.error || "Could not restore this backup.");
          return;
        }
        if (!result.added || !result.added.length) {
          showToast("No valid sections were found in the backup.");
          return;
        }
        renderLibrary();
        showToast(`Restored ${result.added.length} section${result.added.length === 1 ? "" : "s"}.`);
      } catch (error) {
        console.error(error);
        showToast("That file is not a valid MCQ Recall backup.");
      }
    };
    reader.onerror = () => showToast("Could not read that backup file.");
    reader.readAsText(file);
  }

  /* ========================================================================
     Events
     ======================================================================== */

  function closeDialogFromBackdrop(event) {
    const dialog = event.currentTarget;
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const outside = event.clientX < rect.left
      || event.clientX > rect.right
      || event.clientY < rect.top
      || event.clientY > rect.bottom;
    if (outside) closeDialog(dialog);
  }

  function bindEvents() {
    els.chooseFiles.addEventListener("click", () => els.fileInput.click());
    els.fileInput.addEventListener("change", () => {
      addFiles(els.fileInput.files);
      els.fileInput.value = "";
    });

    els.dropzone.addEventListener("dragenter", (event) => {
      event.preventDefault();
      if (!ui.busy && !ui.reviewFrozen) els.dropzone.classList.add("is-dragging");
    });
    els.dropzone.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (!ui.busy && !ui.reviewFrozen) els.dropzone.classList.add("is-dragging");
    });
    els.dropzone.addEventListener("dragleave", () => {
      els.dropzone.classList.remove("is-dragging");
    });
    els.dropzone.addEventListener("drop", (event) => {
      event.preventDefault();
      els.dropzone.classList.remove("is-dragging");
      addFiles(event.dataTransfer.files);
    });

    els.clearFiles.addEventListener("click", () => clearSelectedFiles());
    els.readPages.addEventListener("click", readPages);

    els.startText.addEventListener("click", () => {
      els.reviewEmpty.hidden = true;
      els.reviewEditor.hidden = false;
      els.reviewText.value = "";
      els.reviewText.readOnly = false;
      ui.reviewFrozen = false;
      if (els.saveBar) els.saveBar.hidden = false;
      els.saveSuccess.hidden = true;
      els.ocrProgress.hidden = true;
      updateParseNow();
      els.reviewText.focus();
      if (window.matchMedia("(max-width: 1040px)").matches) {
        els.reviewEditor.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });

    els.reviewText.addEventListener("input", () => {
      if (ui.reviewFrozen) return;
      scheduleParse();
    });

    els.clearReview.addEventListener("click", () => {
      if (!currentReviewText().trim()) {
        clearReview();
        return;
      }
      if (window.confirm("Clear the review text? Unsaved changes will be lost.")) {
        clearReview();
      }
    });

    els.saveSections.addEventListener("click", saveSections);
    els.warningConfirm.addEventListener("change", updateSaveState);
    els.studyNow.addEventListener("click", () => beginStudy());
    els.importMore.addEventListener("click", resetAfterSave);

    els.exportBackup.addEventListener("click", exportBackup);
    els.restoreBackup.addEventListener("click", () => els.restoreInput.click());
    els.restoreInput.addEventListener("change", () => {
      const file = els.restoreInput.files && els.restoreInput.files[0];
      els.restoreInput.value = "";
      restoreBackup(file);
    });

    els.confirmDelete.addEventListener("click", confirmDelete);
    document.querySelectorAll("[data-close-delete]").forEach((button) => {
      button.addEventListener("click", () => closeDialog(els.deleteDialog));
    });
    document.querySelectorAll("[data-close-image]").forEach((button) => {
      button.addEventListener("click", () => closeDialog(els.imageDialog));
    });

    [els.deleteDialog, els.imageDialog].forEach((dialog) => {
      if (dialog) dialog.addEventListener("click", closeDialogFromBackdrop);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (els.deleteDialog.open) closeDialog(els.deleteDialog);
      else if (els.imageDialog.open) closeDialog(els.imageDialog);
    });
  }

  /* ========================================================================
     Boot
     ======================================================================== */

  function init() {
    cacheElements();
    initTheme();

    if (!initProtocolGate()) {
      return;
    }

    ui.storageAvailable = window.MCQCustomBanks.storageAvailable();
    if (!ui.storageAvailable) {
      els.storageNotice.hidden = false;
      ui.reviewText.readOnly = true;
    }

    bindEvents();
    renderLibrary();
    updateUploadControls();
    updateSaveState();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.addEventListener("beforeunload", (event) => {
    if (!ui.busy) return;
    event.preventDefault();
    event.returnValue = "";
  });
})();
