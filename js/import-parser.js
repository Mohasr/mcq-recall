/*
 * MCQ Recall — answer-page text parser
 * ====================================
 * Converts text extracted from an answer page into sections:
 *
 *   # Pectoral Region
 *   1-c  2-c  3-c  4-d
 *
 * It also detects headings from OCR output automatically and supports
 * plain answer rows with or without headings. Every parsed result is shown
 * in a review screen before anything is saved — OCR is never trusted blindly.
 */

(function (root) {
  "use strict";

  const ANSWER_TOKEN_RE = /(?<![A-Za-z0-9])(?:Q(?:uestion)?\s*)?(\d{1,3})\s*[-–—.:)=_/]?\s*([A-Ea-e])(?![A-Za-z0-9])/g;
  const ANSWER_ROWS = 7;
  const MAX_HEADER_LINES = 3;
  const MAX_SECTION_NAME = 140;

  function cleanLine(line) {
    return String(line || "")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[|•·]+|[|•·]+$/g, "")
      .trim();
  }

  function cleanSectionName(value) {
    return String(value || "")
      .replace(/^#+\s*/, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[-–—:;,.]+|[-–—:;,.]+$/g, "")
      .trim()
      .slice(0, MAX_SECTION_NAME);
  }

  function isPageFurniture(line) {
    const text = cleanLine(line);
    const lower = text.toLowerCase();
    if (!text) return true;
    if (!/[A-Za-z]/.test(text)) return true;
    if (/^(page|pg\.?|p\.?)\s*\d+(\s*(of|\/)\s*\d+)?$/i.test(text)) return true;
    if (/^(module\s*)?\d+\s*(mcqs?|questions?|answers?)$/i.test(text)) return true;
    if (/^module\s+\d+.*\b(mcqs?|answers?)\b/i.test(text)) return true;
    if (/^answers?(\s+key)?$/i.test(text)) return true;
    if (/^answer\s+key$/i.test(text)) return true;
    if (/^(answer\s*)?(table|sheet)$/i.test(text)) return true;
    if (/^(sample|example|specimen)\b.*\b(answer|question|table|sheet|page|document)\b/i.test(text)) return true;
    if (/^mcqs?$/i.test(text)) return true;
    if (/^(ag|vip|www\..*)$/i.test(text)) return true;
    if (/^[ivxlcdm\d\s]+$/i.test(text)) return true;
    if (/^[©®™\s]+$/i.test(text)) return true;
    if (text.length > 160) return true;
    return false;
  }

  function isHeaderCandidate(line) {
    const text = cleanLine(line);
    if (!text || isPageFurniture(text)) return false;
    if (/^#/.test(line.trim())) return true;
    if (!/[A-Za-z]{2,}/.test(text)) return false;
    if (text.length > 150) return false;

    const words = text.split(/\s+/).filter((word) => /[A-Za-z]/.test(word));
    if (words.length === 0 || words.length > 15) return false;
    if (words.length > 7 && /[.!?;:]$/.test(text)) return false;

    const letters = text.replace(/[^A-Za-z]/g, "");
    const upperLetters = text.replace(/[^A-Z]/g, "").length;
    const upperRatio = upperLetters / Math.max(1, letters.length);
    const titledWords = words.filter((word) => /^[A-Z]/.test(word)).length;
    const titleRatio = titledWords / words.length;
    const chapterHint = /\b(region|muscles?|limb|column|wall|back|shoulder|scapular|thorax|thoracic|pectoral|neck|head|abdomen|pelvis|upper|lower|nerve|vessel|joint|bone|anatomy|embryology|histology|physiology|pharmacology|pathology|module|chapter|section|part)\b/i.test(text);

    if (words.length >= 2 && upperRatio >= 0.55) return true;
    if (words.length >= 2 && titleRatio >= 0.7) return true;
    if (words.length >= 2 && chapterHint) return true;
    if (words.length === 1 && upperRatio >= 0.8 && letters.length >= 5) return true;
    return false;
  }

  function addToken(section, question, letter) {
    let duplicate = false;
    if (Object.prototype.hasOwnProperty.call(section.answers, question)) {
      duplicate = true;
    }
    section.answers[question] = letter;
    return duplicate;
  }

  function gapsForNumbers(numbers) {
    if (numbers.length === 0) return [];
    const min = numbers[0];
    const max = numbers[numbers.length - 1];
    const present = new Set(numbers);
    const missing = [];
    for (let number = min; number <= max; number += 1) {
      if (!present.has(number)) missing.push(number);
    }
    return missing;
  }

  function parse(input) {
    const text = String(input || "").replace(/\r\n?/g, "\n");
    const lines = text.split("\n");
    const sections = [];
    const errors = [];
    const warnings = [];
    let current = null;
    let pendingHeader = [];
    let pendingLength = 0;
    let duplicateCount = 0;
    let inferredSplits = 0;

    function createSection(name) {
      const fallback = `Imported section ${sections.length + 1}`;
      const section = {
        name: cleanSectionName(name) || fallback,
        answers: {},
        numbers: [],
        missing: [],
        duplicateNumbers: [],
      };
      sections.push(section);
      current = section;
      pendingHeader = [];
      pendingLength = 0;
      return section;
    }

    function commitPendingHeader() {
      if (!pendingHeader.length) return;
      const name = cleanSectionName(pendingHeader.join(" "));
      if (name) createSection(name);
      pendingHeader = [];
      pendingLength = 0;
    }

    for (const rawLine of lines) {
      const line = cleanLine(rawLine);
      if (!line) continue;

      const explicitHeader = /^#{1,3}\s*(.+)$/.exec(line);
      if (explicitHeader) {
        createSection(explicitHeader[1]);
        continue;
      }

      const matches = [...line.matchAll(ANSWER_TOKEN_RE)];
      if (matches.length) {
        if (pendingHeader.length) commitPendingHeader();

        // Answer tables restart at Q1 for every section. If OCR missed a
        // heading, the restart is a strong signal that a new section began.
        const firstQuestion = Number(matches[0][1]);
        const currentAnswerCount = current ? Object.keys(current.answers).length : 0;
        if (!pendingHeader.length && current && currentAnswerCount >= 3 && firstQuestion === 1) {
          createSection("");
          inferredSplits += 1;
        }

        if (!current) createSection("");

        matches.forEach((match) => {
          const question = Number(match[1]);
          const letter = match[2].toUpperCase();
          if (!Number.isInteger(question) || question < 1) return;
          const duplicate = addToken(current, question, letter);
          if (duplicate) {
            duplicateCount += 1;
            if (!current.duplicateNumbers.includes(question)) {
              current.duplicateNumbers.push(question);
            }
          }
        });
        continue;
      }

      if (isPageFurniture(line)) {
        continue;
      }

      if (isHeaderCandidate(line)) {
        if (pendingHeader.length >= MAX_HEADER_LINES || pendingLength + line.length > 220) {
          pendingHeader = [];
          pendingLength = 0;
        }
        pendingHeader.push(line);
        pendingLength += line.length + 1;
        continue;
      }

      // A normal paragraph between headings is not useful for an answer
      // bank. Discard any pending heading rather than turning it into a
      // section name accidentally.
      pendingHeader = [];
      pendingLength = 0;
    }

    const usedNames = new Set();
    const cleanedSections = [];

    sections.forEach((section) => {
      const numbers = Object.keys(section.answers).map(Number).sort((a, b) => a - b);
      if (numbers.length === 0) return;

      let name = cleanSectionName(section.name) || `Imported section ${cleanedSections.length + 1}`;
      const baseName = name;
      let counter = 2;
      while (usedNames.has(name.toLowerCase())) {
        name = `${baseName} (${counter})`;
        counter += 1;
      }
      usedNames.add(name.toLowerCase());

      if (section.duplicateNumbers.length) {
        errors.push(
          `${name}: question ${section.duplicateNumbers.join(", ")} appears more than once. `
          + "Only the last value is kept until you fix the review text."
        );
      }

      const missing = gapsForNumbers(numbers);
      if (missing.length) {
        warnings.push(
          `${name}: numbering has ${missing.length === 1 ? "a gap" : "gaps"} at `
          + `${missing.slice(0, 8).join(", ")}${missing.length > 8 ? "…" : ""}.`
        );
      }
      if (numbers[0] > 1) {
        warnings.push(`${name}: starts at Q${numbers[0]} rather than Q1.`);
      }

      cleanedSections.push({
        name,
        answers: section.answers,
        numbers,
        missing,
        duplicateNumbers: section.duplicateNumbers,
      });
    });

    if (cleanedSections.length === 0) {
      errors.push(
        "No answers were found. Use tokens such as 1-c, 2-c, or Q3: B, and add a # heading before each new section."
      );
    } else if (duplicateCount) {
      warnings.push("Duplicate question numbers are kept as errors until corrected.");
    }

    if (inferredSplits > 0) {
      warnings.push(
        `${inferredSplits === 1 ? "A new section was" : `${inferredSplits} new sections were`} `
        + "inferred when numbering restarted at Q1. Rename them in the review text if needed."
      );
    }

    return {
      sections: cleanedSections,
      errors,
      warnings,
      stats: {
        sectionCount: cleanedSections.length,
        answerCount: cleanedSections.reduce((sum, section) => sum + section.numbers.length, 0),
        duplicateCount,
      },
    };
  }

  function formatSections(sections) {
    return sections
      .map((section) => {
        const name = cleanSectionName(section.name) || "Imported section";
        const numbers = Object.keys(section.answers || {})
          .map(Number)
          .filter((number) => Number.isInteger(number) && number > 0)
          .sort((a, b) => a - b);
        const rows = [];
        for (let index = 0; index < numbers.length; index += ANSWER_ROWS) {
          const row = numbers
            .slice(index, index + ANSWER_ROWS)
            .map((number) => `${number}-${String(section.answers[number]).toUpperCase()}`)
            .join("  ");
          rows.push(row);
        }
        return `# ${name}\n${rows.join("\n")}`;
      })
      .join("\n\n");
  }

  root.MCQImportParser = {
    parse,
    formatSections,
    isHeaderCandidate,
    ANSWER_TOKEN_SOURCE: ANSWER_TOKEN_RE.source,
  };
})(typeof window !== "undefined" ? window : globalThis);
