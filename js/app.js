(() => {
  "use strict";

  /* ========================================================================
     Constants and app state
     ======================================================================== */

  const STORAGE_KEY = "mcq-recall.progress.v1";
  const THEME_KEY = "mcq-recall.theme";
  const PENDING_SECTION_KEY = "mcq-recall.open-section.v1";
  const STATE_VERSION = 1;
  const MODES = ["normal", "mistakes"];

  let sections = [];
  let sectionById = new Map();
  let state = null;
  let els = {};
  const sectionRefs = new Map();

  const ui = {
    revealed: false,
    lastQuestionKey: "",
    toastTimer: 0,
    announceTimer: 0,
    storageAvailable: true,
    storageNoticeShown: false,
  };

  /* ========================================================================
     Small helpers
     ======================================================================== */

  const byNumber = (a, b) => a - b;

  function sortNumbers(values) {
    return values.slice().sort(byNumber);
  }

  function isInteger(value) {
    return Number.isInteger(value);
  }

  function uniqueSorted(values) {
    return sortNumbers([...new Set(values)]);
  }

  function shuffleNumbers(values) {
    const shuffled = values.slice();
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  function countLabel(count, singular, plural = `${singular}s`) {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  function detectStorage() {
    try {
      const testKey = "__mcq_recall_storage_test__";
      localStorage.setItem(testKey, "1");
      localStorage.removeItem(testKey);
      return true;
    } catch (_) {
      return false;
    }
  }

  /* ========================================================================
     Data loading and validation
     ======================================================================== */

  function buildSections(rawData) {
    const issues = [];

    if (!rawData || typeof rawData !== "object") {
      return { sections: [], issues: ["The answer bank did not load (data/answers.js is missing or broken)."] };
    }

    if (!Array.isArray(rawData.sections)) {
      return { sections: [], issues: ["The answer bank has no valid “sections” array."] };
    }

    const seenIds = new Set();
    const built = [];

    rawData.sections.forEach((rawSection, index) => {
      if (!rawSection || typeof rawSection !== "object") {
        issues.push(`Section ${index + 1} is not a valid object and was skipped.`);
        return;
      }

      let name = typeof rawSection.name === "string" ? rawSection.name.trim() : "";
      if (!name) {
        name = `Untitled section ${index + 1}`;
        issues.push(`Section ${index + 1} has no name.`);
      }

      let id = typeof rawSection.id === "string" ? rawSection.id.trim() : "";
      if (!id) {
        id = `section-${index + 1}`;
        issues.push(`${name}: no stable id; using “${id}”.`);
      }
      if (seenIds.has(id)) {
        let suffix = 2;
        while (seenIds.has(`${id}-${suffix}`)) suffix += 1;
        const originalId = id;
        id = `${id}-${suffix}`;
        issues.push(`${name}: duplicate id “${originalId}” changed to “${id}”.`);
      }
      seenIds.add(id);

      const answers = {};
      if (!rawSection.answers || typeof rawSection.answers !== "object" || Array.isArray(rawSection.answers)) {
        issues.push(`${name}: answers are missing or invalid; section skipped.`);
        return;
      }

      Object.entries(rawSection.answers).forEach(([key, value]) => {
        const question = Number(key);
        if (!isInteger(question) || question < 1) {
          issues.push(`${name}: invalid question number “${key}” skipped.`);
          return;
        }
        if (Object.prototype.hasOwnProperty.call(answers, question)) {
          issues.push(`${name}: duplicate question ${question} skipped.`);
          return;
        }
        const letter = typeof value === "string" ? value.trim().toUpperCase() : "";
        if (!/^[A-E]$/.test(letter)) {
          issues.push(`${name}: Q${question} has an unclear or invalid answer and was skipped.`);
          return;
        }
        answers[question] = letter;
      });

      const numbers = Object.keys(answers).map(Number).sort(byNumber);
      if (numbers.length === 0) {
        issues.push(`${name}: no usable answers; section skipped.`);
        return;
      }

      built.push({
        id,
        name,
        answers,
        numbers,
        total: numbers.length,
        imported: rawSection.imported === true || rawSection.origin === "imported",
        source: typeof rawSection.source === "string" ? rawSection.source : "",
      });
    });

    return { sections: built, issues };
  }

  function collectReviewNotes(meta) {
    if (!meta || !Array.isArray(meta.needsReview)) return [];

    return meta.needsReview
      .filter((entry) => entry && typeof entry === "object")
      .map((entry) => {
        const section = sectionById.get(entry.sectionId);
        const label = section ? section.name : entry.sectionId || "Unknown section";
        const question = entry.question != null ? `Q${entry.question}` : "an unnumbered question";
        const note = typeof entry.note === "string" && entry.note.trim()
          ? entry.note.trim()
          : "needs a second look";
        return `${label} — ${question}: ${note}`;
      });
  }

  function showDataWarning(problems) {
    if (!problems.length) return;

    console.warn("MCQ Recall data check:", problems);
    els.dataWarning.hidden = false;
    const visible = problems.slice(0, 2);
    const extra = problems.length > visible.length
      ? ` (+${problems.length - visible.length} more)`
      : "";
    els.dataWarningText.textContent =
      `Data needs a second look: ${visible.join(" · ")}${extra}. Unclear answers are never guessed.`;
  }

  function showFatalDataError(message) {
    els.sectionTitle.textContent = "Answer data unavailable";
    els.dataWarning.hidden = false;
    els.dataWarningText.textContent = message;
    if (els.card) els.card.hidden = true;
    if (els.controls) els.controls.hidden = true;
    if (els.statsPanel) els.statsPanel.hidden = true;
  }

  /* ========================================================================
     Saved progress
     ======================================================================== */

  function createSectionProgress(section) {
    return {
      current: {
        normal: section.numbers[0] ?? null,
        mistakes: null,
      },
      known: [],
      missed: [],
      reviewed: [],
      order: null,
      randomServed: {
        normal: [],
        mistakes: [],
      },
    };
  }

  function sanitizeNumbers(value, numberSet) {
    if (!Array.isArray(value)) return [];
    const result = new Set();
    value.forEach((item) => {
      const number = Number(item);
      if (isInteger(number) && numberSet.has(number)) result.add(number);
    });
    return sortNumbers([...result]);
  }

  function sanitizeOrder(value, section) {
    if (!Array.isArray(value) || value.length < 2) return null;

    const numberSet = new Set(section.numbers);
    const seen = new Set();
    const result = [];

    value.forEach((item) => {
      const number = Number(item);
      if (isInteger(number) && numberSet.has(number) && !seen.has(number)) {
        seen.add(number);
        result.push(number);
      }
    });

    // If the saved order lost some questions (after an answer-bank edit),
    // append them at the end instead of discarding the custom order.
    section.numbers.forEach((number) => {
      if (!seen.has(number)) result.push(number);
    });

    if (result.length < 2) return null;

    const sameAsNatural = result.every((number, index) => number === section.numbers[index]);
    return sameAsNatural ? null : result;
  }

  function loadProgressState() {
    let raw = null;
    if (ui.storageAvailable) {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) raw = JSON.parse(saved);
      } catch (error) {
        console.warn("MCQ Recall could not read saved progress.", error);
      }
    }

    const normalized = {
      version: STATE_VERSION,
      activeSectionId: sections[0]?.id ?? null,
      activeMode: "normal",
      sections: {},
    };

    if (raw && raw.version === STATE_VERSION) {
      if (sections.some((section) => section.id === raw.activeSectionId)) {
        normalized.activeSectionId = raw.activeSectionId;
      }
      if (MODES.includes(raw.activeMode)) {
        normalized.activeMode = raw.activeMode;
      }
    }

    sections.forEach((section) => {
      const rawSection = raw?.version === STATE_VERSION ? raw.sections?.[section.id] : null;
      const fresh = createSectionProgress(section);
      if (!rawSection || typeof rawSection !== "object") {
        normalized.sections[section.id] = fresh;
        return;
      }

      const numberSet = new Set(section.numbers);
      const known = sanitizeNumbers(rawSection.known, numberSet);
      const knownSet = new Set(known);
      const missed = sanitizeNumbers(rawSection.missed, numberSet).filter((number) => !knownSet.has(number));
      const missedSet = new Set(missed);
      const reviewed = uniqueSorted([
        ...sanitizeNumbers(rawSection.reviewed, numberSet),
        ...known,
        ...missed,
      ]);

      const rawCurrent = rawSection.current && typeof rawSection.current === "object"
        ? rawSection.current
        : {};
      const savedNormal = Number(rawCurrent.normal);
      const savedMistakes = Number(rawCurrent.mistakes);

      fresh.current.normal = numberSet.has(savedNormal) ? savedNormal : section.numbers[0] ?? null;
      fresh.current.mistakes = missedSet.has(savedMistakes) ? savedMistakes : missed[0] ?? null;
      fresh.known = known;
      fresh.missed = missed;
      fresh.reviewed = reviewed;
      fresh.order = sanitizeOrder(rawSection.order, section);
      fresh.randomServed.normal = sanitizeNumbers(rawSection.randomServed?.normal, numberSet);
      fresh.randomServed.mistakes = sanitizeNumbers(rawSection.randomServed?.mistakes, numberSet);

      normalized.sections[section.id] = fresh;
    });

    return normalized;
  }

  function persistProgress() {
    if (!ui.storageAvailable) return;

    const payload = {
      version: STATE_VERSION,
      activeSectionId: state.activeSectionId,
      activeMode: state.activeMode,
      sections: state.sections,
    };

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (error) {
      console.warn("MCQ Recall could not save progress.", error);
      ui.storageAvailable = false;
      markStorageUnavailable();
    }
  }

  function markStorageUnavailable() {
    if (!els.saveChip || !els.saveLabel) return;
    els.saveChip.classList.add("is-warning");
    els.saveLabel.textContent = "Session only";
    els.saveChip.title = "This browser is not allowing local storage, so progress will reset on reload.";
    if (!ui.storageNoticeShown) {
      ui.storageNoticeShown = true;
      showToast("Progress can't be saved in this browser; it will reset on reload.");
    }
  }

  /* ========================================================================
     Derived study data
     ======================================================================== */

  function activeSection() {
    return sectionById.get(state.activeSectionId) || sections[0];
  }

  function activeProgress() {
    return state.sections[activeSection().id];
  }

  function currentList(section, progress, mode = state.activeMode) {
    const order = progress.order && progress.order.length
      ? progress.order
      : section.numbers;

    if (mode === "mistakes") {
      const missed = new Set(progress.missed);
      return order.filter((number) => missed.has(number));
    }

    return order.slice();
  }

  function currentQuestion() {
    const section = activeSection();
    const progress = state.sections[section.id];
    return progress.current[state.activeMode];
  }

  function markReviewed(progress, question) {
    if (!progress.reviewed.includes(question)) {
      progress.reviewed = sortNumbers([...progress.reviewed, question]);
    }
  }

  function ensureCurrentQuestion(progress, list, mode) {
    const current = progress.current[mode];
    if (list.includes(current)) return { current, repaired: false };

    const fallback = list[0] ?? null;
    progress.current[mode] = fallback;
    return { current: fallback, repaired: true };
  }

  /* ========================================================================
     Theme
     ======================================================================== */

  function syncThemeControl() {
    const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const nextTheme = theme === "dark" ? "light" : "dark";
    els.themeBtn.setAttribute("aria-label", `Switch to ${nextTheme} mode`);
    els.themeBtn.title = `Switch to ${nextTheme} mode`;
  }

  function applyTheme(theme, persist = true) {
    const next = theme === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = next;

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", next === "dark" ? "#0c1411" : "#f5f4ee");
    }

    syncThemeControl();

    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch (_) {
        // A theme preference is nice to keep, but not essential.
      }
    }
  }

  function savedTheme() {
    try {
      const value = localStorage.getItem(THEME_KEY);
      return value === "light" || value === "dark" ? value : null;
    } catch (_) {
      return null;
    }
  }

  function initTheme() {
    if (!document.documentElement.dataset.theme) {
      const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      applyTheme(prefersDark ? "dark" : "light", false);
    } else {
      syncThemeControl();
    }

    if (window.matchMedia) {
      const query = window.matchMedia("(prefers-color-scheme: dark)");
      const onChange = (event) => {
        if (!savedTheme()) applyTheme(event.matches ? "dark" : "light", false);
      };
      if (typeof query.addEventListener === "function") {
        query.addEventListener("change", onChange);
      } else if (typeof query.addListener === "function") {
        query.addListener(onChange);
      }
    }
  }

  /* ========================================================================
     UI construction
     ======================================================================== */

  function cacheElements() {
    const byId = (id) => document.getElementById(id);

    els = {
      saveChip: byId("save-chip"),
      saveLabel: byId("save-label"),
      themeBtn: byId("theme-btn"),
      shortcutsBtn: byId("shortcuts-btn"),

      shortcutsDialog: byId("shortcuts-dialog"),
      resetDialog: byId("reset-dialog"),
      resetSectionName: byId("reset-section-name"),
      confirmResetBtn: byId("confirm-reset-btn"),

      sidebar: document.querySelector(".sidebar"),
      sectionList: byId("section-list"),
      sectionSelect: byId("section-select"),

      sectionTitle: byId("section-title"),
      modeButtons: Array.from(document.querySelectorAll(".mode-btn")),
      normalCount: byId("normal-count"),
      mistakesCount: byId("mistakes-count"),

      dataWarning: byId("data-warning"),
      dataWarningText: byId("data-warning-text"),

      statsPanel: document.querySelector(".stats-panel"),
      statReviewed: byId("stat-reviewed"),
      statTotal: byId("stat-total"),
      statKnown: byId("stat-known"),
      statMissed: byId("stat-missed"),
      statMastery: byId("stat-mastery"),
      knownFoot: byId("known-foot"),
      missedFoot: byId("missed-foot"),
      reviewedMeterWrap: byId("reviewed-meter-wrap"),
      reviewedMeter: byId("reviewed-meter"),
      masteryMeterWrap: byId("mastery-meter-wrap"),
      masteryMeter: byId("mastery-meter"),

      card: byId("study-card"),
      cardTop: document.querySelector(".card-top"),
      cardPosition: byId("card-position"),
      tryAgainBtn: byId("try-again-btn"),
      questionView: byId("question-view"),
      qNumber: byId("q-number"),
      qPrompt: byId("q-prompt"),
      answerStage: byId("answer-stage"),
      answerHidden: byId("answer-hidden"),
      answerShown: byId("answer-shown"),
      answerLetter: byId("answer-letter"),
      revealBtn: byId("reveal-btn"),
      revealLabel: byId("reveal-label"),
      markActions: byId("mark-actions"),
      knownBtn: byId("known-btn"),
      missedBtn: byId("missed-btn"),

      emptyState: byId("empty-state"),
      emptyTitle: document.querySelector("#empty-state h2"),
      emptyCopy: document.querySelector("#empty-state p"),
      emptyNormalBtn: byId("empty-normal-btn"),

      controls: document.querySelector(".controls"),
      prevBtn: byId("prev-btn"),
      randomBtn: byId("random-btn"),
      nextBtn: byId("next-btn"),
      shuffleBtn: byId("shuffle-btn"),
      shuffleLabel: byId("shuffle-label"),
      randomDeckText: byId("random-deck-text"),
      resetRandomBtn: byId("reset-random-btn"),
      jumpForm: byId("jump-form"),
      jumpInput: byId("jump-input"),
      jumpGo: document.querySelector("#jump-form .jump-go"),
      resetSectionBtn: byId("reset-section-btn"),

      footerAnswerCount: byId("footer-answer-count"),
      footerSectionCount: byId("footer-section-count"),
      toast: byId("toast"),
      toastMessage: byId("toast-message"),
      liveRegion: byId("live-region"),
    };
  }

  function buildSectionControls() {
    const selectFragment = document.createDocumentFragment();
    const listFragment = document.createDocumentFragment();

    sections.forEach((section, index) => {
      const option = document.createElement("option");
      option.value = section.id;
      option.textContent = section.name;
      selectFragment.append(option);

      const button = document.createElement("button");
      button.type = "button";
      button.className = "section-item";
      button.dataset.sectionId = section.id;
      button.title = section.name;

      const top = document.createElement("span");
      top.className = "section-item-top";

      const itemIndex = document.createElement("span");
      itemIndex.className = "section-index";
      itemIndex.textContent = String(index + 1).padStart(2, "0");

      const name = document.createElement("span");
      name.className = "section-name";
      name.textContent = section.name;

      const score = document.createElement("span");
      score.className = "section-score";
      score.textContent = `0/${section.total}`;

      const scoreLabel = document.createElement("span");
      scoreLabel.className = "sr-only";
      scoreLabel.textContent = " answers known";

      top.append(itemIndex, name, score, scoreLabel);

      const progress = document.createElement("span");
      progress.className = "section-progress";
      progress.setAttribute("aria-hidden", "true");
      const progressFill = document.createElement("span");
      progressFill.style.width = "0%";
      progress.append(progressFill);

      if (section.imported) {
        button.classList.add("is-imported");
        const origin = document.createElement("span");
        origin.className = "section-origin";
        origin.textContent = "Imported";
        button.append(top, origin, progress);
      } else {
        button.append(top, progress);
      }
      listFragment.append(button);

      sectionRefs.set(section.id, { button, score, progressFill });
    });

    els.sectionSelect.replaceChildren(selectFragment);
    els.sectionList.replaceChildren(listFragment);
  }

  function renderSectionNavigation(section) {
    els.sectionSelect.value = section.id;

    sections.forEach((item) => {
      const progress = state.sections[item.id];
      const refs = sectionRefs.get(item.id);
      if (!refs) return;

      const isActive = item.id === section.id;
      const known = progress.known.length;
      const percent = item.total ? Math.round((known / item.total) * 100) : 0;

      refs.button.classList.toggle("is-active", isActive);
      if (isActive) {
        refs.button.setAttribute("aria-current", "true");
      } else {
        refs.button.removeAttribute("aria-current");
      }
      refs.score.textContent = `${known}/${item.total}`;
      refs.progressFill.style.width = `${percent}%`;
    });
  }

  function renderHeading(section) {
    const progress = state.sections[section.id];
    els.sectionTitle.textContent = section.name;
    document.title = `${section.name} · MCQ Recall`;

    els.normalCount.textContent = String(section.total);
    els.mistakesCount.textContent = String(progress.missed.length);

    els.modeButtons.forEach((button) => {
      const isActive = button.dataset.mode === state.activeMode;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-pressed", String(isActive));
      button.title = button.dataset.mode === "mistakes"
        ? `${countLabel(progress.missed.length, "missed question")} to review`
        : `Study all ${countLabel(section.total, "question")}`;
    });
  }

  function renderStats(section) {
    const progress = state.sections[section.id];
    const reviewed = progress.reviewed.length;
    const known = progress.known.length;
    const missed = progress.missed.length;
    const mastery = section.total ? Math.round((known / section.total) * 100) : 0;

    els.statReviewed.textContent = String(reviewed);
    els.statTotal.textContent = `/ ${section.total}`;
    els.statKnown.textContent = String(known);
    els.statMissed.textContent = String(missed);
    els.statMastery.textContent = String(mastery);

    els.knownFoot.textContent = known ? `${mastery}% of this section` : "answers known";
    els.missedFoot.textContent = missed
      ? `${countLabel(missed, "mistake")} to revisit`
      : "nothing to revisit";

    const reviewedPercent = section.total ? Math.round((reviewed / section.total) * 100) : 0;
    els.reviewedMeter.style.width = `${reviewedPercent}%`;
    els.masteryMeter.style.width = `${mastery}%`;

    els.reviewedMeterWrap.setAttribute("aria-valuemax", String(section.total));
    els.reviewedMeterWrap.setAttribute("aria-valuenow", String(reviewed));
    els.masteryMeterWrap.setAttribute("aria-valuenow", String(mastery));
  }

  function setButtonDisabled(button, disabled) {
    if (button) button.disabled = disabled;
  }

  function setEmptyState(mode, section) {
    const isMistakes = mode === "mistakes";

    els.cardTop.hidden = true;
    els.questionView.hidden = true;
    els.emptyState.hidden = false;
    els.tryAgainBtn.hidden = true;
    els.markActions.hidden = true;
    ui.revealed = false;
    ui.lastQuestionKey = "";

    if (isMistakes) {
      els.emptyTitle.textContent = "No mistakes to review";
      els.emptyCopy.innerHTML =
        "Questions you mark <strong>“I Didn&#39;t Know”</strong> appear here, ready for another pass.";
      els.emptyNormalBtn.hidden = false;
      els.emptyNormalBtn.textContent = "Browse all questions";
    } else {
      els.emptyTitle.textContent = "No questions available";
      els.emptyCopy.textContent = `This section has no usable answers yet. Check the data for ${section.name}.`;
      els.emptyNormalBtn.hidden = true;
    }

    els.cardPosition.textContent = "";
    setButtonDisabled(els.prevBtn, true);
    setButtonDisabled(els.nextBtn, true);
    setButtonDisabled(els.randomBtn, true);
    setButtonDisabled(els.shuffleBtn, true);
    setButtonDisabled(els.resetRandomBtn, true);
    setButtonDisabled(els.jumpInput, true);
    setButtonDisabled(els.jumpGo, true);
    els.randomDeckText.textContent = "No random round";
    els.shuffleLabel.textContent = "Shuffle";
    els.shuffleBtn.classList.remove("is-active");
    els.shuffleBtn.setAttribute("aria-pressed", "false");
  }

  function renderQuestionCard(section) {
    const progress = state.sections[section.id];
    const mode = state.activeMode;
    const list = currentList(section, progress, mode);

    if (list.length === 0) {
      setEmptyState(mode, section);
      return false;
    }

    const ensured = ensureCurrentQuestion(progress, list, mode);
    const question = ensured.current;
    const position = list.indexOf(question) + 1;

    els.cardTop.hidden = false;
    els.questionView.hidden = false;
    els.emptyState.hidden = true;

    els.cardPosition.textContent = `${position} of ${list.length}`;
    els.qNumber.textContent = String(question);
    els.qPrompt.textContent = ui.revealed
      ? "Mark your recall to keep the tally honest."
      : "Recall the answer, then reveal it.";

    const answer = section.answers[question];
    els.answerHidden.hidden = ui.revealed;
    els.answerShown.hidden = !ui.revealed;
    els.answerLetter.textContent = ui.revealed ? answer : "";

    els.revealBtn.classList.toggle("is-revealed", ui.revealed);
    els.revealBtn.setAttribute("aria-expanded", String(ui.revealed));
    els.revealLabel.textContent = ui.revealed ? "Hide Answer" : "Reveal Answer";

    els.markActions.hidden = !ui.revealed;
    els.tryAgainBtn.hidden = !ui.revealed;

    const isKnown = progress.known.includes(question);
    const isMissed = progress.missed.includes(question);
    els.knownBtn.classList.toggle("is-active", isKnown);
    els.knownBtn.setAttribute("aria-pressed", String(isKnown));
    els.missedBtn.classList.toggle("is-active", isMissed);
    els.missedBtn.setAttribute("aria-pressed", String(isMissed));

    const canMove = list.length > 1;
    setButtonDisabled(els.prevBtn, !canMove);
    setButtonDisabled(els.nextBtn, !canMove);
    setButtonDisabled(els.randomBtn, !canMove);

    const isShuffled = Boolean(progress.order && progress.order.length > 1);
    els.shuffleBtn.classList.toggle("is-active", isShuffled);
    els.shuffleBtn.setAttribute("aria-pressed", String(isShuffled));
    els.shuffleLabel.textContent = isShuffled ? "Restore order" : "Shuffle";
    els.shuffleBtn.title = isShuffled
      ? "Restore question-number order"
      : "Shuffle the question order";
    els.shuffleBtn.disabled = list.length < 2 && !isShuffled;

    const eligibleSet = new Set(list);
    const served = progress.randomServed[mode].filter((number) => eligibleSet.has(number));
    const remaining = list.length - served.length;
    if (remaining === 0) {
      els.randomDeckText.textContent = "Random round complete";
    } else {
      els.randomDeckText.textContent = `Random round · ${remaining} left`;
    }
    els.resetRandomBtn.disabled = served.length === 0;

    els.jumpInput.disabled = false;
    els.jumpGo.disabled = false;
    const highestQuestion = section.numbers[section.numbers.length - 1];
    els.jumpInput.max = String(highestQuestion);

    const questionKey = `${section.id}:${mode}:${question}`;
    if (questionKey !== ui.lastQuestionKey) {
      els.qNumber.classList.remove("is-entering");
      // Force a reflow so the short entrance animation can run again.
      void els.qNumber.offsetWidth;
      els.qNumber.classList.add("is-entering");
      ui.lastQuestionKey = questionKey;
    }

    return ensured.repaired;
  }

  function render() {
    if (!state) return;
    const section = activeSection();
    if (!section) return;

    renderSectionNavigation(section);
    renderHeading(section);
    renderStats(section);
    const repaired = renderQuestionCard(section);

    if (repaired) persistProgress();
  }

  /* ========================================================================
     Navigation and study actions
     ======================================================================== */

  function announce(message) {
    window.clearTimeout(ui.announceTimer);
    els.liveRegion.textContent = "";
    ui.announceTimer = window.setTimeout(() => {
      els.liveRegion.textContent = message;
    }, 25);
  }

  function showToast(message) {
    window.clearTimeout(ui.toastTimer);
    els.toastMessage.textContent = message;
    els.toast.classList.add("is-visible");
    ui.toastTimer = window.setTimeout(() => {
      els.toast.classList.remove("is-visible");
    }, 2900);
  }

  function isQuestionPresent() {
    return currentList(activeSection(), activeProgress()).length > 0;
  }

  function hideAnswer(shouldRender = true) {
    if (!ui.revealed) return;
    ui.revealed = false;
    if (shouldRender) render();
    announce("Answer hidden.");
  }

  function revealAnswer() {
    if (!isQuestionPresent()) return;

    const section = activeSection();
    const progress = state.sections[section.id];
    const question = currentQuestion();
    if (question == null) return;

    if (ui.revealed) {
      hideAnswer();
      return;
    }

    markReviewed(progress, question);
    ui.revealed = true;
    persistProgress();
    render();
    announce(`Question ${question}. Correct answer: ${section.answers[question]}.`);
  }

  function goToQuestion(question, options = {}) {
    const section = activeSection();
    const progress = state.sections[section.id];
    const mode = state.activeMode;

    progress.current[mode] = question;
    ui.revealed = false;
    persistProgress();
    render();

    if (options.announce !== false) {
      announce(`Question ${question}.`);
    }
  }

  function navigate(direction) {
    const section = activeSection();
    const progress = state.sections[section.id];
    const list = currentList(section, progress);
    if (list.length === 0) return;

    const current = progress.current[state.activeMode];
    let index = list.indexOf(current);
    let target;

    if (index === -1) {
      target = direction > 0 ? list[0] : list[list.length - 1];
    } else {
      index = (index + direction + list.length) % list.length;
      target = list[index];
    }

    if (target === current) return;
    goToQuestion(target);
  }

  function randomQuestion() {
    const section = activeSection();
    const progress = state.sections[section.id];
    const mode = state.activeMode;
    const list = currentList(section, progress, mode);

    if (list.length === 0) {
      showToast(mode === "mistakes" ? "No mistakes to review yet." : "No questions available.");
      return;
    }
    if (list.length === 1) {
      showToast("There is only one question in this mode.");
      return;
    }

    const current = progress.current[mode];
    const eligibleSet = new Set(list);
    let served = new Set(progress.randomServed[mode].filter((number) => eligibleSet.has(number)));
    let candidates = list.filter((number) => !served.has(number));
    let startedNewRound = false;

    if (candidates.length === 0) {
      served = new Set();
      candidates = list.slice();
      startedNewRound = true;
    }

    // If the only unseen card is already on screen, the round is effectively
    // complete. Start a fresh round so pressing Random still moves forward.
    if (candidates.length === 1 && candidates[0] === current) {
      served = new Set();
      candidates = list.filter((number) => number !== current);
      startedNewRound = true;
    }

    // Avoid landing on the card that is already open when there is another option.
    if (candidates.length > 1) {
      const withoutCurrent = candidates.filter((number) => number !== current);
      if (withoutCurrent.length) candidates = withoutCurrent;
    }

    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    served.add(picked);
    progress.randomServed[mode] = sortNumbers([...served].filter((number) => eligibleSet.has(number)));
    progress.current[mode] = picked;
    ui.revealed = false;
    persistProgress();
    render();

    if (startedNewRound) {
      showToast("Random round complete — starting a fresh round.");
    }
    announce(`Question ${picked}.`);
  }

  function markAnswer(kind) {
    if (!ui.revealed) {
      showToast("Reveal the answer first.");
      return;
    }

    const section = activeSection();
    const progress = state.sections[section.id];
    const question = progress.current[state.activeMode];
    if (question == null) return;

    const wasKnown = progress.known.includes(question);
    const wasMissed = progress.missed.includes(question);

    if (kind === "known") {
      if (wasKnown) {
        showToast("Already marked as known.");
        return;
      }

      markReviewed(progress, question);
      progress.known = sortNumbers([...progress.known, question]);
      progress.missed = progress.missed.filter((number) => number !== question);

      if (state.activeMode === "mistakes") {
        const remaining = currentList(section, progress, "mistakes");
        if (remaining.length === 0) {
          progress.current.mistakes = null;
          ui.revealed = false;
          persistProgress();
          render();
          showToast("Mistake cleared — you're all caught up.");
          return;
        }

        const order = progress.order && progress.order.length ? progress.order : section.numbers;
        const currentPosition = order.indexOf(question);
        let next = remaining[0];
        for (let step = 1; step <= order.length; step += 1) {
          const candidate = order[(currentPosition + step) % order.length];
          if (remaining.includes(candidate)) {
            next = candidate;
            break;
          }
        }

        progress.current.mistakes = next;
        ui.revealed = false;
        persistProgress();
        render();
        showToast(`Question ${question} known — moved out of Mistakes.`);
        announce(`Question ${next}.`);
        return;
      }

      persistProgress();
      render();
      showToast(wasMissed ? "Moved to known. Nice correction." : "Marked as known.");
      return;
    }

    if (wasMissed) {
      showToast("Already marked as “I Didn’t Know”.");
      return;
    }

    markReviewed(progress, question);
    progress.missed = sortNumbers([...progress.missed, question]);
    progress.known = progress.known.filter((number) => number !== question);
    persistProgress();
    render();
    showToast(wasKnown ? "Moved from known to Mistakes." : "Added to Mistakes for another pass.");
  }

  function jumpToSubmittedNumber() {
    const raw = els.jumpInput.value.trim();
    if (!raw) {
      showToast("Type a question number first.");
      els.jumpInput.focus();
      return;
    }

    const number = Number(raw);
    const section = activeSection();

    if (!isInteger(number) || !section.answers[number]) {
      showToast(`This section has questions 1–${section.numbers[section.numbers.length - 1]}.`);
      els.jumpInput.select();
      return;
    }

    const list = currentList(section, state.sections[section.id]);
    if (!list.includes(number)) {
      showToast(`Q${number} isn't in Mistakes. Switch to Normal mode to open it.`);
      els.jumpInput.select();
      return;
    }

    els.jumpInput.value = "";
    els.jumpInput.blur();
    goToQuestion(number);
  }

  function toggleShuffle() {
    const section = activeSection();
    const progress = state.sections[section.id];
    const mode = state.activeMode;
    const list = currentList(section, progress, mode);

    const isShuffled = Boolean(progress.order && progress.order.length > 1);

    if (isShuffled) {
      progress.order = null;
      const resetList = currentList(section, progress, mode);
      progress.current[mode] = resetList[0] ?? null;
      ui.revealed = false;
      persistProgress();
      render();
      showToast("Restored question-number order.");
      if (progress.current[mode] != null) announce(`Question ${progress.current[mode]}.`);
      return;
    }

    if (list.length < 2) {
      showToast("There need to be at least two questions to shuffle.");
      return;
    }

    let shuffled = shuffleNumbers(section.numbers);
    if (shuffled.every((number, index) => number === section.numbers[index])) {
      shuffled = [...shuffled.slice(1), shuffled[0]];
    }

    progress.order = shuffled;
    const shuffledList = currentList(section, progress, mode);
    progress.current[mode] = shuffledList[0] ?? null;
    ui.revealed = false;
    persistProgress();
    render();
    showToast("Question order shuffled.");
    if (progress.current[mode] != null) announce(`Question ${progress.current[mode]}.`);
  }

  function resetRandomRound() {
    const section = activeSection();
    const progress = state.sections[section.id];
    const mode = state.activeMode;
    progress.randomServed[mode] = [];
    persistProgress();
    render();
    showToast("Random round reset.");
  }

  function switchSection(sectionId) {
    if (!sectionById.has(sectionId) || state.activeSectionId === sectionId) return;

    state.activeSectionId = sectionId;
    const section = activeSection();
    const progress = state.sections[section.id];
    const list = currentList(section, progress);
    ensureCurrentQuestion(progress, list, state.activeMode);
    ui.revealed = false;
    persistProgress();
    render();
    announce(`${section.name}.${list.length ? ` Question ${progress.current[state.activeMode]}.` : ""}`);
  }

  function setMode(mode) {
    if (!MODES.includes(mode) || state.activeMode === mode) return;

    state.activeMode = mode;
    const section = activeSection();
    const progress = state.sections[section.id];
    const list = currentList(section, progress, mode);
    ensureCurrentQuestion(progress, list, mode);
    ui.revealed = false;
    persistProgress();
    render();

    if (mode === "mistakes" && list.length === 0) {
      showToast("No mistakes yet. Mark a card “I Didn't Know” to add it here.");
    } else if (progress.current[mode] != null) {
      announce(`${mode === "mistakes" ? "Mistakes" : "Normal"} mode. Question ${progress.current[mode]}.`);
    }
  }

  function resetActiveSectionProgress() {
    const section = activeSection();
    state.sections[section.id] = createSectionProgress(section);
    state.activeMode = "normal";
    ui.revealed = false;
    persistProgress();
    render();
    showToast(`Progress reset for ${section.name}.`);
    els.resetDialog.close();
  }

  /* ========================================================================
     Dialog helpers
     ======================================================================== */

  function openDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === "function") {
      dialog.close();
    } else {
      dialog.removeAttribute("open");
    }
  }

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

  /* ========================================================================
     Events
     ======================================================================== */

  function bindEvents() {
    document.getElementById("theme-btn").addEventListener("click", () => {
      const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
      applyTheme(current === "dark" ? "light" : "dark", true);
    });

    els.shortcutsBtn.addEventListener("click", () => openDialog(els.shortcutsDialog));

    document.querySelectorAll("[data-close-dialog]").forEach((button) => {
      button.addEventListener("click", () => closeDialog(button.closest("dialog")));
    });

    [els.shortcutsDialog, els.resetDialog].forEach((dialog) => {
      if (!dialog) return;
      dialog.addEventListener("click", closeDialogFromBackdrop);
    });

    els.resetSectionBtn.addEventListener("click", () => {
      els.resetSectionName.textContent = activeSection().name;
      openDialog(els.resetDialog);
    });

    els.confirmResetBtn.addEventListener("click", resetActiveSectionProgress);

    els.sectionList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-section-id]");
      if (button) switchSection(button.dataset.sectionId);
    });

    els.sectionSelect.addEventListener("change", () => {
      switchSection(els.sectionSelect.value);
    });

    els.modeButtons.forEach((button) => {
      button.addEventListener("click", () => setMode(button.dataset.mode));
    });

    els.revealBtn.addEventListener("click", revealAnswer);
    els.tryAgainBtn.addEventListener("click", () => {
      if (!ui.revealed) return;
      ui.revealed = false;
      render();
      showToast("Answer hidden — give it another try.");
    });

    els.knownBtn.addEventListener("click", () => markAnswer("known"));
    els.missedBtn.addEventListener("click", () => markAnswer("missed"));

    els.prevBtn.addEventListener("click", () => navigate(-1));
    els.nextBtn.addEventListener("click", () => navigate(1));
    els.randomBtn.addEventListener("click", randomQuestion);
    els.shuffleBtn.addEventListener("click", toggleShuffle);
    els.resetRandomBtn.addEventListener("click", resetRandomRound);

    els.jumpForm.addEventListener("submit", (event) => {
      event.preventDefault();
      jumpToSubmittedNumber();
    });

    els.jumpInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        els.jumpInput.value = "";
        els.jumpInput.blur();
      }
    });

    els.emptyNormalBtn.addEventListener("click", () => setMode("normal"));

    document.addEventListener("keydown", (event) => {
      if (event.defaultPrevented) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (document.querySelector("dialog[open]")) return;

      const target = event.target;
      const isTyping = target instanceof Element
        && (target.closest("input, select, textarea, [contenteditable='true']"));
      if (isTyping) return;

      const key = event.key;

      if ((key === " " || key === "Space" || event.code === "Space")) {
        if (event.repeat) return;
        event.preventDefault();
        revealAnswer();
        return;
      }

      if (key === "ArrowRight" || key === "d" || key === "D") {
        event.preventDefault();
        navigate(1);
        return;
      }

      if (key === "ArrowLeft" || key === "a" || key === "A") {
        event.preventDefault();
        navigate(-1);
        return;
      }

      if (key === "r" || key === "R") {
        if (event.repeat) return;
        event.preventDefault();
        randomQuestion();
      }
    });
  }

  /* ========================================================================
     Boot
     ======================================================================== */

  function init() {
    cacheElements();

    ui.storageAvailable = detectStorage();
    initTheme();

    if (!ui.storageAvailable) {
      markStorageUnavailable();
    }

    const rawBuiltInSections = Array.isArray(window.MCQ_DATA?.sections)
      ? window.MCQ_DATA.sections
      : [];
    const importedRead = window.MCQCustomBanks
      ? window.MCQCustomBanks.read()
      : { sections: [], skippedAnswers: 0, error: "" };
    const combinedData = {
      ...(window.MCQ_DATA || {}),
      sections: [...rawBuiltInSections, ...(importedRead.sections || [])],
    };

    const built = buildSections(combinedData);
    sections = built.sections;
    sectionById = new Map(sections.map((section) => [section.id, section]));

    if (sections.length === 0) {
      showFatalDataError(built.issues[0] || "No answer sections were found. Check data/answers.js.");
      return;
    }

    const problems = [
      ...built.issues,
      ...collectReviewNotes(window.MCQ_DATA?.meta),
    ];
    if (importedRead.error) problems.push(importedRead.error);

    showDataWarning(problems);

    state = loadProgressState();

    // A section just imported on the import page can ask the study app to
    // open it on the next visit. The request is one-shot.
    try {
      const pendingSection = localStorage.getItem(PENDING_SECTION_KEY);
      if (pendingSection) {
        localStorage.removeItem(PENDING_SECTION_KEY);
        if (sectionById.has(pendingSection)) {
          state.activeSectionId = pendingSection;
          state.activeMode = "normal";
          persistProgress();
        }
      }
    } catch (_) { /* Ignore storage restrictions. */ }

    buildSectionControls();
    bindEvents();

    const totalAnswers = sections.reduce((sum, section) => sum + section.total, 0);
    els.footerAnswerCount.textContent = String(totalAnswers);
    els.footerSectionCount.textContent = String(sections.length);

    if (!ui.storageAvailable) {
      els.saveChip.classList.add("is-warning");
      els.saveLabel.textContent = "Session only";
      els.saveChip.title = "This browser is not allowing local storage, so progress will reset on reload.";
    }

    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
