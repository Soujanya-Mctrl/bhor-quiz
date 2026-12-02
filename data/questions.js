/**
 * Official 15 KGEC Quiz Questions & Answers extracted from KGEC_15_Questions_and_Answers-v4.pdf.
 *
 * IMPORTANT: `answer` and `accepted` are NEVER sent to participant or stage clients.
 * Only the authenticated Quiz Master console receives them.
 */
const QUESTIONS = [
  {
    id: 1,
    question:
      'Highway is one of the most famous Bengali bands based in Bangladesh. In 2024, they performed in India for the first time. Which Indian institute did they first perform in?',
    answer: 'KGEC (Kalyani Government Engineering College)',
    accepted: [
      'kgec',
      'kalyani government engineering college',
      'kalyani govt engineering college',
      'kalyani govt engg college',
      'kgec kalyani government engineering college',
      'kalyani government engineering college kgec',
      'kalyani engineering college',
    ],
  },
  {
    id: 2,
    question:
      'When KGEC launched in 1995, which three B.Tech branches were established first as its foundational lineup?',
    answer:
      'Computer Science and Engineering (CSE), Mechanical Engineering (ME), and Electrical Engineering (EE)',
    multiParts: [
      ['cse', 'computer science', 'computer science and engineering', 'cs'],
      ['me', 'mechanical', 'mechanical engineering'],
      ['ee', 'electrical', 'electrical engineering'],
    ],
  },
  {
    id: 3,
    question: 'What is the official theme of ESPEKTRO 2026?',
    answer: 'Aitijhya Avartanam',
    accepted: ['aitijhya avartanam', 'aitijya avartanam', 'oitijhyo abartanam'],
  },
  {
    id: 4,
    question:
      'After which renowned Indian scientist is the KGEC building housing the Central Library named?',
    answer: 'Meghnad Saha',
    accepted: ['meghnad saha', 'dr meghnad saha', 'prof meghnad saha', 'saha', 'meghnath saha'],
  },
  {
    id: 5,
    question:
      "Which artist (also known as Farmer Osama) performed or attended for last year's Bhor magazine release at KGEC?",
    answer: 'Rohan Das (Farmer Osama)',
    accepted: ['rohan das', 'farmer osama', 'rohan das farmer osama'],
  },
  {
    id: 6,
    question: "What is the name of KGEC's inter-college state-level annual sports festival?",
    answer: 'Al-Hambra',
    accepted: ['al hambra', 'al-hambra', 'alhambra'],
  },
  {
    id: 7,
    question: "What is the name of KGEC's annual software hackathon?",
    answer: 'Binary',
    accepted: ['binary', 'binary kgec', 'kgec binary'],
  },
  {
    id: 8,
    question:
      'What is the Sanskrit motto of KGEC, which translates to "To know oneself"?',
    answer: 'Atmanam Viddhi',
    accepted: ['atmanam viddhi', 'atmanam vidhi', 'aatmanam viddhi'],
  },
  {
    id: 9,
    question:
      "What is the name of the culinary event/fest held as part of KGEC's annual cultural festival, Espektro?",
    answer: 'Quixine',
    accepted: ['quixine', 'quixene'],
  },
  {
    id: 10,
    question: 'What was the tagline of BHOR 2025?',
    answer: 'The dawn of stories and art',
    accepted: ['the dawn of stories and art', 'dawn of stories and art'],
  },
  {
    id: 11,
    question:
      'Which batch/year finished as runner-up in the most recent inter-year football tournament at KGEC?',
    answer: '2nd Year (Batch of 2025–2029)',
    accepted: [
      '2nd year',
      '2nd yr',
      'second year',
      '2nd',
      '2025 2029',
      '2025-2029',
      'batch of 2025 2029',
      '2nd year batch of 2025 2029',
      '2nd year 2025 2029',
    ],
  },
  {
    id: 12,
    question:
      'Which academic building at KGEC houses the CSE, ECE, and Mechanical Engineering departments?',
    answer: 'SNB (Satyendra Nath Bose Bhavan)',
    accepted: [
      'snb',
      'snb bhavan',
      'satyendra nath bose',
      'satyendra nath bose bhavan',
      'satyendranath bose bhavan',
      'satyendranath bose',
      's n bose bhavan',
      'snb satyendra nath bose bhavan',
    ],
  },
  {
    id: 13,
    question:
      'How many official student clubs operate at Kalyani Government Engineering College (KGEC)?',
    answer: '14',
    accepted: ['14', 'fourteen', '14 clubs'],
    exactNumeric: '14',
  },
  {
    id: 14,
    question:
      'What is the name of the annual research journal published by KGEC since 1999 (allotted ISSN 2277-1654 in 2011)?',
    answer: 'Reason — A Technical Journal',
    accepted: [
      'reason',
      'reason a technical journal',
      'reason technical journal',
    ],
  },
  {
    id: 15,
    question: 'In which year was the very first edition of Bhor released?',
    answer: '2008',
    accepted: ['2008'],
    exactNumeric: '2008',
  },
];

module.exports = { QUESTIONS };
