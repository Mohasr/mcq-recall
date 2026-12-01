/*
 * MCQ RECALL — ANSWER BANK
 * ========================
 * Sources:
 *   • "MODULE 101 MCQS — ANSWERS" (page 110)
 *   • "Histology MCQ" answer table (page 44, Dr. Ahmed Zahra)
 *
 * This file is the single source of truth for the built-in answer data.
 * Each section has a stable `id` (used for saved progress) and an
 * `answers` object mapping question number -> answer letter.
 *
 * Verified transcription:
 *   Pectoral Region ................................ 16 answers
 *   Muscles Connecting Upper Limb with Thoracic Wall  14 answers
 *   Muscles Connecting Upper Limb with Vertebral
 *     Column (Muscles of Back) ..................... 16 answers
 *   Muscles of Shoulder (Scapular) Region ............ 51 answers
 *   Histology MCQ .................................. 275 answers
 *   TOTAL .......................................... 372 answers
 *
 * No answers were inferred. Every value below is readable in its source
 * page. The one unusual printed value — question 5 of the vertebral-column
 * section is "E" (a five-option answer) — is preserved exactly as shown.
 * The Histology table is printed as 25 rows × 11 groups (1–25, 26–50,
 * 51–75, … 251–275); it was transcribed cell by cell and verified as a
 * continuous 1–275 bank.
 *
 * To add a section: copy one section object, give it a new unique id,
 * set its name, and add its answers. The interface and progress tracking
 * are generated automatically. If a printed value is unclear, do NOT guess:
 * add { sectionId, question, note } to meta.needsReview and leave the
 * answer value out until it has been checked.
 */

window.MCQ_DATA = {
  meta: {
    title: "MCQ Recall answer banks",
    subtitle: "Module 101 + Histology",
    source: "Photographs of Module 101 MCQs (p. 110) and Histology MCQ (p. 44)",
    extractedOn: "2026-12-01",
    needsReview: [],
  },

  sections: [
    {
      id: "pectoral-region",
      name: "Pectoral Region",
      answers: {
        "1": "C", "2": "C", "3": "C", "4": "D", "5": "A", "6": "A", "7": "A",
        "8": "A", "9": "A", "10": "A", "11": "A", "12": "C", "13": "B", "14": "D",
        "15": "A", "16": "C",
      },
    },
    {
      id: "thoracic-wall",
      name: "Muscles Connecting Upper Limb with Thoracic Wall",
      answers: {
        "1": "B", "2": "C", "3": "C", "4": "B", "5": "A", "6": "B", "7": "A",
        "8": "D", "9": "B", "10": "C", "11": "B", "12": "C", "13": "A", "14": "B",
      },
    },
    {
      id: "vertebral-column-back",
      name: "Muscles Connecting Upper Limb with Vertebral Column (Muscles of Back)",
      answers: {
        "1": "B", "2": "A", "3": "C", "4": "B", "5": "E", "6": "C", "7": "B",
        "8": "C", "9": "D", "10": "A", "11": "C", "12": "D", "13": "A", "14": "B",
        "15": "B", "16": "B",
      },
    },
    {
      id: "shoulder-scapular-region",
      name: "Muscles of Shoulder (Scapular) Region",
      answers: {
        "1": "D", "2": "C", "3": "A", "4": "A", "5": "D", "6": "B", "7": "A",
        "8": "B", "9": "C", "10": "D", "11": "B", "12": "B", "13": "D", "14": "B",
        "15": "B", "16": "B", "17": "C", "18": "B", "19": "B", "20": "C", "21": "A",
        "22": "C", "23": "B", "24": "C", "25": "B", "26": "A", "27": "B", "28": "D",
        "29": "D", "30": "B", "31": "B", "32": "C", "33": "C", "34": "C", "35": "A",
        "36": "B", "37": "B", "38": "D", "39": "C", "40": "A", "41": "B", "42": "B",
        "43": "A", "44": "B", "45": "B", "46": "A", "47": "B", "48": "C", "49": "D",
        "50": "B", "51": "D",
      },
    },
    {
      id: "histology-mcq",
      name: "Histology MCQ",
      answers: {
        // Row 1 of the printed table: Q1–25, 26–50, 51–75, … 251–275.
        "1": "B", "2": "A", "3": "B", "4": "C", "5": "A", "6": "D", "7": "B", "8": "B", "9": "C", "10": "B",
        "11": "A", "12": "C", "13": "B", "14": "B", "15": "D", "16": "B", "17": "A", "18": "C", "19": "C", "20": "B",
        "21": "A", "22": "B", "23": "A", "24": "D", "25": "C", "26": "B", "27": "D", "28": "A", "29": "C", "30": "A",
        "31": "D", "32": "D", "33": "D", "34": "A", "35": "A", "36": "D", "37": "D", "38": "C", "39": "A", "40": "D",
        "41": "A", "42": "D", "43": "A", "44": "A", "45": "C", "46": "A", "47": "D", "48": "C", "49": "B", "50": "C",
        "51": "C", "52": "D", "53": "D", "54": "B", "55": "B", "56": "C", "57": "C", "58": "B", "59": "A", "60": "C",
        "61": "A", "62": "C", "63": "A", "64": "D", "65": "B", "66": "C", "67": "D", "68": "A", "69": "B", "70": "A",
        "71": "B", "72": "D", "73": "C", "74": "C", "75": "D", "76": "B", "77": "A", "78": "B", "79": "C", "80": "A",
        "81": "D", "82": "A", "83": "C", "84": "B", "85": "B", "86": "A", "87": "B", "88": "A", "89": "C", "90": "A",
        "91": "D", "92": "B", "93": "D", "94": "C", "95": "C", "96": "B", "97": "D", "98": "D", "99": "C", "100": "D",
        "101": "A", "102": "A", "103": "D", "104": "D", "105": "A", "106": "B", "107": "C", "108": "D", "109": "A", "110": "C",
        "111": "C", "112": "B", "113": "A", "114": "A", "115": "D", "116": "C", "117": "C", "118": "D", "119": "C", "120": "A",
        "121": "A", "122": "B", "123": "B", "124": "C", "125": "A", "126": "A", "127": "C", "128": "B", "129": "C", "130": "B",
        "131": "B", "132": "D", "133": "C", "134": "B", "135": "A", "136": "A", "137": "C", "138": "B", "139": "A", "140": "A",
        "141": "C", "142": "B", "143": "A", "144": "C", "145": "B", "146": "A", "147": "A", "148": "B", "149": "C", "150": "A",
        "151": "D", "152": "C", "153": "C", "154": "B", "155": "D", "156": "C", "157": "B", "158": "D", "159": "C", "160": "D",
        "161": "A", "162": "B", "163": "B", "164": "D", "165": "B", "166": "D", "167": "A", "168": "A", "169": "C", "170": "B",
        "171": "C", "172": "A", "173": "B", "174": "C", "175": "B", "176": "D", "177": "C", "178": "B", "179": "B", "180": "B",
        "181": "D", "182": "D", "183": "D", "184": "D", "185": "D", "186": "C", "187": "A", "188": "D", "189": "D", "190": "B",
        "191": "D", "192": "D", "193": "A", "194": "D", "195": "C", "196": "D", "197": "B", "198": "B", "199": "A", "200": "B",
        "201": "A", "202": "A", "203": "B", "204": "B", "205": "B", "206": "B", "207": "B", "208": "C", "209": "C", "210": "D",
        "211": "D", "212": "C", "213": "A", "214": "D", "215": "D", "216": "D", "217": "A", "218": "C", "219": "A", "220": "C",
        "221": "B", "222": "A", "223": "D", "224": "C", "225": "D", "226": "B", "227": "D", "228": "B", "229": "C", "230": "B",
        "231": "C", "232": "D", "233": "A", "234": "B", "235": "D", "236": "B", "237": "A", "238": "A", "239": "C", "240": "B",
        "241": "B", "242": "C", "243": "C", "244": "C", "245": "A", "246": "B", "247": "C", "248": "A", "249": "C", "250": "C",
        "251": "A", "252": "A", "253": "D", "254": "D", "255": "C", "256": "A", "257": "A", "258": "C", "259": "D", "260": "B",
        "261": "D", "262": "A", "263": "B", "264": "C", "265": "C", "266": "D", "267": "B", "268": "A", "269": "B", "270": "A",
        "271": "B", "272": "D", "273": "C", "274": "B", "275": "D",
      },
    },
  ],
};
