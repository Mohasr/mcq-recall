/*
 * MCQ Recall — imported answer banks
 * ==================================
 * Shared by the study app and the page importer.
 *
 * Imported sections live in localStorage, separate from the built-in
 * data/answers.js bank. They use the same section shape as the built-in
 * bank, plus metadata showing where they came from.
 */

(function (root) {
  "use strict";

  const STORAGE_KEY = "mcq-recall.custom-banks.v1";
  const STORAGE_VERSION = 1;
  const MAX_NAME_LENGTH = 140;
  const MAX_QUESTION_NUMBER = 9999;
  const LETTERS = new Set(["A", "B", "C", "D", "E"]);

  function makeId(name) {
    const slug = String(name || "section")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "section";

    let randomPart;
    if (root.crypto && typeof root.crypto.getRandomValues === "function") {
      const values = new Uint32Array(1);
      root.crypto.getRandomValues(values);
      randomPart = values[0].toString(36);
    } else {
      randomPart = Math.random().toString(36).slice(2);
    }

    return `custom-${slug}-${randomPart.slice(-7)}`;
  }

  function cleanName(value) {
    const raw = typeof value === "string" ? value : "";
    return raw
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_NAME_LENGTH);
  }

  function sanitizeAnswers(rawAnswers) {
    if (!rawAnswers || typeof rawAnswers !== "object" || Array.isArray(rawAnswers)) {
      return { answers: {}, skipped: 0 };
    }

    const answers = {};
    let skipped = 0;

    Object.entries(rawAnswers).forEach(([key, value]) => {
      const question = Number(key);
      const letter = typeof value === "string" ? value.trim().toUpperCase() : "";
      if (
        !Number.isInteger(question)
        || question < 1
        || question > MAX_QUESTION_NUMBER
        || !LETTERS.has(letter)
      ) {
        skipped += 1;
        return;
      }
      if (Object.prototype.hasOwnProperty.call(answers, question)) {
        skipped += 1;
        return;
      }
      answers[question] = letter;
    });

    return { answers, skipped };
  }

  function sanitizeSection(rawSection, index, usedIds) {
    if (!rawSection || typeof rawSection !== "object") return null;

    const name = cleanName(rawSection.name) || `Imported section ${index + 1}`;
    const { answers, skipped } = sanitizeAnswers(rawSection.answers);
    const numbers = Object.keys(answers).map(Number).sort((a, b) => a - b);
    if (numbers.length === 0) return null;

    let id = typeof rawSection.id === "string" ? rawSection.id.trim() : "";
    if (!/^[a-zA-Z0-9_-]{3,120}$/.test(id)) id = makeId(name);
    if (!id.startsWith("custom-")) id = `custom-${id}`.slice(0, 120);
    let uniqueId = id;
    let suffix = 2;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${id}-${suffix}`.slice(0, 120);
      suffix += 1;
    }
    usedIds.add(uniqueId);

    return {
      id: uniqueId,
      name,
      answers,
      imported: true,
      createdAt: typeof rawSection.createdAt === "string" && rawSection.createdAt
        ? rawSection.createdAt
        : new Date().toISOString(),
      source: typeof rawSection.source === "string" && rawSection.source.trim()
        ? rawSection.source.trim().slice(0, 160)
        : "Imported pages",
      skippedAnswers: skipped,
    };
  }

  function normalizeSections(rawSections) {
    if (!Array.isArray(rawSections)) {
      return { sections: [], skippedAnswers: 0, error: "The stored section list is not valid." };
    }

    const usedIds = new Set();
    const sections = [];
    let skippedAnswers = 0;

    rawSections.forEach((rawSection, index) => {
      const section = sanitizeSection(rawSection, index, usedIds);
      if (section) {
        skippedAnswers += section.skippedAnswers;
        delete section.skippedAnswers;
        sections.push(section);
      }
    });

    return {
      sections,
      skippedAnswers,
      error: skippedAnswers ? `${skippedAnswers} invalid answer entries were ignored.` : "",
    };
  }

  function readRaw() {
    if (!root.localStorage) {
      return { sections: [], skippedAnswers: 0, error: "Local storage is not available in this browser." };
    }

    let parsed = null;
    try {
      const stored = root.localStorage.getItem(STORAGE_KEY);
      if (!stored) return { sections: [], skippedAnswers: 0, error: "" };
      parsed = JSON.parse(stored);
    } catch (error) {
      console.warn("MCQ Recall could not read imported sections.", error);
      return { sections: [], skippedAnswers: 0, error: "The stored imported sections could not be read." };
    }

    const rawSections = Array.isArray(parsed)
      ? parsed
      : parsed && Array.isArray(parsed.sections)
        ? parsed.sections
        : [];

    return normalizeSections(rawSections);
  }

  function write(sections) {
    if (!root.localStorage) {
      return { ok: false, error: "Local storage is not available in this browser." };
    }

    const normalized = normalizeSections(sections);
    if (normalized.error && normalized.sections.length === 0) {
      return { ok: false, error: normalized.error };
    }

    const payload = {
      version: STORAGE_VERSION,
      updatedAt: new Date().toISOString(),
      sections: normalized.sections,
    };

    try {
      root.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return { ok: true, sections: normalized.sections, skippedAnswers: normalized.skippedAnswers };
    } catch (error) {
      console.warn("MCQ Recall could not save imported sections.", error);
      return {
        ok: false,
        error: "Could not save the imported sections. Browser storage may be full or blocked.",
      };
    }
  }

  function uniqueNames(sections, reservedNames) {
    const taken = new Set(
      (reservedNames || [])
        .map((name) => cleanName(name).toLowerCase())
        .filter(Boolean)
    );

    return sections.map((section) => {
      const base = cleanName(section.name) || "Imported section";
      let name = base;
      let counter = 2;
      while (taken.has(name.toLowerCase())) {
        name = `${base} (${counter})`;
        counter += 1;
      }
      taken.add(name.toLowerCase());
      return { ...section, name };
    });
  }

  function add(sections, reservedNames = []) {
    if (!Array.isArray(sections) || sections.length === 0) {
      return { ok: false, error: "No sections were provided." };
    }

    const existing = readRaw();
    const existingNames = existing.sections.map((section) => section.name);
    const named = uniqueNames(sections, [...existingNames, ...reservedNames]);
    const newSections = named.map((section, index) => ({
      ...section,
      id: makeId(section.name || `section-${index + 1}`),
      imported: true,
      createdAt: new Date().toISOString(),
      source: section.source || "Imported pages",
    }));

    const result = write([...existing.sections, ...newSections]);
    if (!result.ok) return result;
    return { ...result, added: result.sections.slice(existing.sections.length) };
  }

  function remove(id) {
    const existing = readRaw();
    const filtered = existing.sections.filter((section) => section.id !== id);
    if (filtered.length === existing.sections.length) {
      return { ok: false, error: "This imported section was not found." };
    }
    return write(filtered);
  }

  function storageAvailable() {
    try {
      const key = "__mcq_recall_import_test__";
      root.localStorage.setItem(key, "1");
      root.localStorage.removeItem(key);
      return true;
    } catch (_) {
      return false;
    }
  }

  root.MCQCustomBanks = {
    STORAGE_KEY,
    read: readRaw,
    write,
    add,
    remove,
    uniqueNames,
    storageAvailable,
    makeId,
  };
})(typeof window !== "undefined" ? window : globalThis);
