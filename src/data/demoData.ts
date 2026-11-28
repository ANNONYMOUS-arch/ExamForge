import type {
  ActivityEntry,
  DocumentRecord,
  QuestionSet,
  UserProfile,
} from '../types/domain';

export const DEMO_STUDENT_PROFILE: UserProfile = {
  id: 'demo-student-01',
  fullName: 'Amina Bello',
  universityEmail: 'amina.bello@university.edu',
  universityName: 'Westbridge State University',
  faculty: 'Faculty of Computing & Sciences',
  department: 'Computer Science',
  level: '300 Level',
  isDemoAccount: true,
};

export const DEMO_DOCUMENTS: DocumentRecord[] = [
  {
    id: 'doc-csc301',
    ownerId: 'demo-student-01',
    name: 'Operating Systems — Process Scheduling & Deadlocks',
    fileName: 'CSC301_Module4_Scheduling_Deadlocks.pdf',
    courseCode: 'CSC 301',
    courseName: 'Operating Systems',
    department: 'Computer Science',
    pageCount: 28,
    fileSizeBytes: 1_840_000,
    uploadDate: '2026-11-24',
    status: 'ready',
    isDemonstrationData: true,
  },
  {
    id: 'doc-ecn204',
    ownerId: 'demo-student-01',
    name: 'Macroeconomic Policy & Monetary Transmission',
    fileName: 'ECN204_Monetary_Transmission_Notes.pdf',
    courseCode: 'ECN 204',
    courseName: 'Macroeconomic Theory II',
    department: 'Economics',
    pageCount: 19,
    fileSizeBytes: 1_120_000,
    uploadDate: '2026-11-21',
    status: 'ready',
    isDemonstrationData: true,
  },
  {
    id: 'doc-law302',
    ownerId: 'demo-student-01',
    name: 'Constitutional Law — Separation of Powers',
    fileName: 'LAW302_Separation_of_Powers_Handout.pdf',
    courseCode: 'LAW 302',
    courseName: 'Constitutional Law II',
    department: 'Public Law',
    pageCount: 34,
    fileSizeBytes: 2_310_000,
    uploadDate: '2026-11-18',
    status: 'ready',
    isDemonstrationData: true,
  },
  {
    id: 'doc-bch201',
    ownerId: 'demo-student-01',
    name: 'Enzyme Kinetics & Allosteric Regulation',
    fileName: 'BCH201_Enzyme_Kinetics_Lecture_07.pdf',
    courseCode: 'BCH 201',
    courseName: 'General Biochemistry',
    department: 'Biochemistry',
    pageCount: 22,
    fileSizeBytes: 1_490_000,
    uploadDate: '2026-11-14',
    status: 'preview_only',
    isDemonstrationData: true,
  },
];

export const DEMO_QUESTION_SETS: QuestionSet[] = [
  {
    id: 'qs-csc301-midterm',
    name: 'CSC 301 Midterm Practice Set',
    documentId: 'doc-csc301',
    sourceDocumentName: 'Operating Systems — Process Scheduling & Deadlocks',
    courseCode: 'CSC 301',
    courseName: 'Operating Systems',
    objCount: 4,
    theoryCount: 2,
    dateGenerated: '2026-11-24',
    isDemonstrationData: true,
    persistenceStatus: 'demonstration',
    objectiveQuestions: [
      {
        id: 'csc-obj-1',
        topic: 'CPU Scheduling',
        difficulty: 'Medium',
        sourceDocumentId: 'doc-csc301',
        sourceDocumentName: 'Operating Systems — Process Scheduling & Deadlocks',
        sourcePageNumber: 4,
        sourceExcerpt:
          'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst, provably minimizing average waiting time.',
        prompt:
          'Which CPU scheduling algorithm minimizes average waiting time across a known set of processes with varying burst times, assuming no preemption?',
        options: [
          { key: 'A', text: 'First-Come, First-Served (FCFS)' },
          { key: 'B', text: 'Shortest Job First (SJF)' },
          { key: 'C', text: 'Round Robin (RR)' },
          { key: 'D', text: 'Multilevel Queue without feedback' },
        ],
        correctAnswer: 'B',
        explanation:
          'Shortest Job First (SJF) is provably optimal for minimizing average waiting time because moving a shorter process ahead of a longer one reduces the waiting time of the shorter job more than it increases the longer job.',
      },
      {
        id: 'csc-obj-2',
        topic: 'Deadlock Conditions',
        difficulty: 'Easy',
        sourceDocumentId: 'doc-csc301',
        sourceDocumentName: 'Operating Systems — Process Scheduling & Deadlocks',
        sourcePageNumber: 12,
        sourceExcerpt:
          'Coffman et al. showed that four conditions must hold simultaneously for deadlock: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
        prompt:
          'Which of the following is NOT one of the four Coffman necessary conditions for deadlock?',
        options: [
          { key: 'A', text: 'Mutual Exclusion' },
          { key: 'B', text: 'Hold and Wait' },
          { key: 'C', text: 'Preemptive Priority Inversion' },
          { key: 'D', text: 'Circular Wait' },
        ],
        correctAnswer: 'C',
        explanation:
          'The four Coffman conditions are Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait. Preemptive priority inversion is a scheduling issue rather than a Coffman deadlock condition.',
      },
      {
        id: 'csc-obj-3',
        topic: 'Round Robin Scheduling',
        difficulty: 'Medium',
        sourceDocumentId: 'doc-csc301',
        sourceDocumentName: 'Operating Systems — Process Scheduling & Deadlocks',
        sourcePageNumber: 7,
        sourceExcerpt:
          'As the time quantum q becomes very large relative to CPU bursts, Round Robin degrades to First-Come, First-Served ordering.',
        prompt:
          'In Round Robin scheduling, if the time quantum becomes arbitrarily large compared to process burst times, the algorithm behaves identically to:',
        options: [
          { key: 'A', text: 'Shortest Remaining Time First' },
          { key: 'B', text: 'First-Come, First-Served' },
          { key: 'C', text: 'Priority Scheduling' },
          { key: 'D', text: 'Rate Monotonic Scheduling' },
        ],
        correctAnswer: 'B',
        explanation:
          'When the time quantum exceeds the longest CPU burst, every process finishes within a single quantum in arrival order, reducing Round Robin to First-Come, First-Served.',
      },
      {
        id: 'csc-obj-4',
        topic: 'Deadlock Avoidance',
        difficulty: 'Hard',
        sourceDocumentId: 'doc-csc301',
        sourceDocumentName: 'Operating Systems — Process Scheduling & Deadlocks',
        sourcePageNumber: 19,
        sourceExcerpt:
          'Banker’s Algorithm tests each allocation request by checking whether a safe execution sequence exists across all remaining process claims.',
        prompt:
          'Banker’s Algorithm prevents unsafe resource allocation states by verifying whether:',
        options: [
          { key: 'A', text: 'At least one safe execution sequence remains after granting a request' },
          { key: 'B', text: 'All processes hold zero resources simultaneously' },
          { key: 'C', text: 'The CPU scheduler disables interrupts during system calls' },
          { key: 'D', text: 'Each process declares an infinite maximum resource need' },
        ],
        correctAnswer: 'A',
        explanation:
          'Before allocating requested resources, Banker’s Algorithm simulates the grant and checks that every process can still finish in at least one safe sequence.',
      },
    ],
    theoryQuestions: [
      {
        id: 'csc-th-1',
        questionType: 'structured',
        difficulty: 'Medium',
        topic: 'Deadlock Prevention & Recovery',
        marks: 15,
        prompt:
          'Analyze deadlock handling strategies in modern operating systems by addressing both parts below.',
        subsections: [
          {
            label: 'a',
            prompt:
              'Distinguish clearly between deadlock prevention and deadlock avoidance with reference to the Coffman conditions and safe-state checks.',
            marks: 8,
            keyPoints: [
              'Deadlock prevention invalidates at least one of the four Coffman conditions structurally.',
              'Deadlock avoidance evaluates dynamic resource requests using advance maximum-claim information.',
            ],
            modelAnswer:
              'Deadlock prevention guarantees that deadlock cannot occur by structurally invalidating at least one of the four necessary Coffman conditions (mutual exclusion, hold and wait, no preemption, or circular wait). Deadlock avoidance, by contrast, allows those conditions to exist in principle but dynamically inspects every resource request using advance maximum-claim declarations (such as in Banker’s Algorithm) to ensure the system remains in a safe state.',
          },
          {
            label: 'b',
            prompt:
              'Demonstrate how imposing a total ordering on resource types breaks the Circular Wait condition in practice.',
            marks: 7,
            keyPoints: [
              'Assign unique integer ranks to all resource types or locks.',
              'Require acquisition strictly in increasing rank order so cycles cannot form.',
            ],
            modelAnswer:
              'To break Circular Wait in practice, the operating system assigns a unique integer rank to every resource type (such as mutexes, files, or I/O devices) and enforces that a process may only request resources in strictly increasing rank order. Because any cycle in a wait-for graph would require at least one process holding a higher-ranked resource while waiting for a lower-ranked one, circular wait chains are mathematically impossible.',
          },
        ],
        keyPoints: [
          'Deadlock prevention invalidates at least one of the four Coffman conditions structurally.',
          'Deadlock avoidance uses a priori resource-need declarations to keep the system in a safe state.',
          'Total ordering of resource types prevents circular wait cycles.',
        ],
        markingGuide: [
          { criterion: 'Part (a): Structural distinction between prevention and avoidance', marks: 4 },
          { criterion: 'Part (a): Accurate explanation of Coffman conditions & safe states', marks: 4 },
          { criterion: 'Part (b): Total ordering protocol and cycle-impossibility proof', marks: 7 },
        ],
        modelAnswer:
          'Deadlock prevention guarantees that deadlock cannot occur by structurally invalidating at least one of the four necessary Coffman conditions (mutual exclusion, hold and wait, no preemption, or circular wait). Deadlock avoidance, by contrast, allows those conditions to exist but dynamically examines every resource request using advance maximum-claim information (such as in Banker’s Algorithm) to ensure the system never enters an unsafe state.\n\nTo break Circular Wait in practice, the operating system imposes a strict total ordering on all resource types (for example, assigning a unique integer rank to locks or I/O devices) and requires processes to request resources only in strictly increasing rank order. Because a cycle in the resource-allocation graph would require at least one process holding a higher-ranked resource while waiting for a lower-ranked one, no circular wait cycle can form.',
        sourceDocumentId: 'doc-csc301',
        sourceDocumentName: 'Operating Systems — Process Scheduling & Deadlocks',
        sourcePageNumbers: [15, 19],
        sourceExcerpt:
          'Deadlock prevention invalidates one of the four Coffman conditions, whereas avoidance tests safe execution sequences before allocation.',
        supportStatus: 'fully_supported',
      },
      {
        id: 'csc-th-2',
        questionType: 'short_answer',
        difficulty: 'Medium',
        topic: 'Scheduling Trade-offs',
        marks: 10,
        prompt:
          'Discuss the effect of choosing a very small versus very large time quantum in Round Robin scheduling on turnaround time, response time, and context-switch overhead.',
        keyPoints: [
          'Small quantum improves interactive response time.',
          'Excessively small quantum increases context-switch overhead.',
          'Large quantum lowers context-switch cost but degrades interactivity toward FCFS.',
        ],
        markingGuide: [
          { criterion: 'Impact of very small quantum on response time & overhead', marks: 5 },
          { criterion: 'Impact of very large quantum & degradation toward FCFS', marks: 5 },
        ],
        modelAnswer:
          'A very small time quantum gives interactive processes rapid CPU access, resulting in low response time and fair sharing across ready tasks. However, if the quantum approaches the duration of a context switch, a high proportion of CPU cycles is spent saving and restoring process control blocks rather than executing user instructions, hurting throughput and turnaround time.\n\nConversely, a very large time quantum minimizes context-switch overhead, but long CPU-bound jobs monopolize the processor for extended intervals, degrading interactive response time and causing the scheduler to behave like First-Come, First-Served. In practice, systems select a quantum slightly longer than the typical interactive burst (often 10–100 ms) so most context switches occur voluntarily on I/O.',
        sourceDocumentId: 'doc-csc301',
        sourceDocumentName: 'Operating Systems — Process Scheduling & Deadlocks',
        sourcePageNumbers: [7, 8],
        sourceExcerpt:
          'Selecting the Round Robin time quantum balances interactive response time against context-switch overhead and FCFS degradation.',
        supportStatus: 'fully_supported',
      },
    ],
  },
  {
    id: 'qs-ecn204-seminar',
    name: 'ECN 204 Monetary Transmission Review',
    documentId: 'doc-ecn204',
    sourceDocumentName: 'Macroeconomic Policy & Monetary Transmission',
    courseCode: 'ECN 204',
    courseName: 'Macroeconomic Theory II',
    objCount: 3,
    theoryCount: 1,
    dateGenerated: '2026-11-21',
    isDemonstrationData: true,
    persistenceStatus: 'demonstration',
    objectiveQuestions: [
      {
        id: 'ecn-obj-1',
        topic: 'IS-LM Framework',
        difficulty: 'Easy',
        sourceDocumentId: 'doc-ecn204',
        sourceDocumentName: 'Macroeconomic Policy & Monetary Transmission',
        sourcePageNumber: 3,
        sourceExcerpt:
          'Open-market bond purchases expand money supply, shifting LM right and lowering equilibrium r while expanding output Y.',
        prompt:
          'Under an expansionary open-market purchase by the central bank in a standard IS-LM model with fixed prices, what happens to the equilibrium interest rate and output?',
        options: [
          { key: 'A', text: 'Interest rate rises and output falls' },
          { key: 'B', text: 'Interest rate falls and output rises' },
          { key: 'C', text: 'Both interest rate and output fall' },
          { key: 'D', text: 'Interest rate remains unchanged while output rises' },
        ],
        correctAnswer: 'B',
        explanation:
          'An open-market purchase increases the real money supply, shifting the LM curve rightward. This lowers the equilibrium interest rate, stimulating investment and raising equilibrium output.',
      },
      {
        id: 'ecn-obj-2',
        topic: 'Liquidity Trap',
        difficulty: 'Medium',
        sourceDocumentId: 'doc-ecn204',
        sourceDocumentName: 'Macroeconomic Policy & Monetary Transmission',
        sourcePageNumber: 9,
        sourceExcerpt:
          'At the zero lower bound, money and short-term treasury bills become perfect substitutes and added reserves are held passively.',
        prompt:
          'When nominal interest rates hit the zero lower bound and money and short-term bonds become near-perfect substitutes, monetary policy becomes less effective because:',
        options: [
          { key: 'A', text: 'The IS curve becomes completely vertical' },
          { key: 'B', text: 'Additional liquidity is held passively rather than lowering borrowing costs' },
          { key: 'C', text: 'Fiscal multipliers fall to zero automatically' },
          { key: 'D', text: 'Commercial banks are prohibited from holding reserves' },
        ],
        correctAnswer: 'B',
        explanation:
          'In a liquidity trap, the money demand curve flattens at the zero lower bound, so expanding reserves neither lowers short-term nominal rates further nor stimulates rate-sensitive spending.',
      },
      {
        id: 'ecn-obj-3',
        topic: 'Transmission Channels',
        difficulty: 'Medium',
        sourceDocumentId: 'doc-ecn204',
        sourceDocumentName: 'Macroeconomic Policy & Monetary Transmission',
        sourcePageNumber: 14,
        sourceExcerpt:
          'The balance-sheet channel operates through borrower net worth and collateral values, widening the external finance premium.',
        prompt:
          'Which monetary transmission channel emphasizes how higher interest rates reduce borrowers’ net worth and collateral values, thereby tightening bank credit supply?',
        options: [
          { key: 'A', text: 'The Balance Sheet / Credit Channel' },
          { key: 'B', text: 'The Exchange Rate Pass-Through Channel' },
          { key: 'C', text: 'The Ricardian Equivalence Channel' },
          { key: 'D', text: 'The Purchasing Power Parity Channel' },
        ],
        correctAnswer: 'A',
        explanation:
          'The balance-sheet channel highlights financial frictions: tighter monetary policy reduces asset prices and cash flows, lowering borrower collateral and increasing external finance premiums.',
      },
    ],
    theoryQuestions: [
      {
        id: 'ecn-th-1',
        questionType: 'essay',
        difficulty: 'Hard',
        topic: 'Monetary vs. Fiscal Policy Mix',
        marks: 20,
        prompt:
          'Compare the effectiveness of fiscal expansion when the economy operates near full capacity versus during a severe liquidity trap.',
        keyPoints: [
          'Near full capacity, fiscal expansion crowds out private investment via higher interest rates.',
          'In a liquidity trap, nominal rates remain pinned near zero, minimizing crowding out.',
          'Output multiplier is significantly larger during a liquidity trap.',
        ],
        markingGuide: [
          { criterion: 'IS-LM & aggregate supply analysis near full capacity (crowding out)', marks: 8 },
          { criterion: 'Zero lower bound & passive reserve holding in a liquidity trap', marks: 8 },
          { criterion: 'Comparative evaluation of fiscal multipliers & synthesis', marks: 4 },
        ],
        modelAnswer:
          '## Fiscal Expansion Near Full Capacity\nNear full capacity, an expansionary fiscal policy shifts the IS curve rightward against a steeper aggregate supply curve and upward-sloping LM curve. Higher aggregate demand raises interest rates and price pressures, crowding out interest-sensitive private investment and net exports, which limits the net output gain.\n\n## Fiscal Expansion in a Liquidity Trap\nDuring a severe liquidity trap, however, nominal interest rates are pinned at the effective lower bound and idle capacity is widespread. Because the central bank does not raise policy rates in response to higher government spending, interest-rate crowding out is minimal and the fiscal multiplier is substantially larger.',
        sourceDocumentId: 'doc-ecn204',
        sourceDocumentName: 'Macroeconomic Policy & Monetary Transmission',
        sourcePageNumbers: [9, 10],
        sourceExcerpt:
          'At the zero lower bound, money and short-term treasury bills become perfect substitutes and added reserves are held passively.',
        supportStatus: 'fully_supported',
      },
    ],
  },
  {
    id: 'qs-law302-prep',
    name: 'LAW 302 Constitutional Principles Quiz',
    documentId: 'doc-law302',
    sourceDocumentName: 'Constitutional Law — Separation of Powers',
    courseCode: 'LAW 302',
    courseName: 'Constitutional Law II',
    objCount: 2,
    theoryCount: 1,
    dateGenerated: '2026-11-18',
    isDemonstrationData: true,
    persistenceStatus: 'demonstration',
    objectiveQuestions: [
      {
        id: 'law-obj-1',
        topic: 'Separation of Powers',
        difficulty: 'Easy',
        sourceDocumentId: 'doc-law302',
        sourceDocumentName: 'Constitutional Law — Separation of Powers',
        sourcePageNumber: 5,
        sourceExcerpt:
          'Judicial review empowers constitutional courts to strike down statutes or executive orders repugnant to the supreme constitution.',
        prompt:
          'Which institutional mechanism enables the judiciary to invalidate executive or legislative acts that conflict with the supreme constitution?',
        options: [
          { key: 'A', text: 'Executive Privilege' },
          { key: 'B', text: 'Constitutional Judicial Review' },
          { key: 'C', text: 'Parliamentary Sovereignty' },
          { key: 'D', text: 'Delegated Legislation' },
        ],
        correctAnswer: 'B',
        explanation:
          'Constitutional judicial review empowers courts to assess whether statutes and executive actions comply with constitutional provisions and declare inconsistent acts void.',
      },
      {
        id: 'law-obj-2',
        topic: 'Checks and Balances',
        difficulty: 'Medium',
        sourceDocumentId: 'doc-law302',
        sourceDocumentName: 'Constitutional Law — Separation of Powers',
        sourcePageNumber: 11,
        sourceExcerpt:
          'Senate or legislative confirmation of cabinet and judicial nominees exemplifies inter-branch checks and balances.',
        prompt:
          'In a presidential constitutional system, requiring legislative confirmation for senior executive appointments illustrates:',
        options: [
          { key: 'A', text: 'Fusion of executive and legislative offices' },
          { key: 'B', text: 'Inter-branch checks and balances' },
          { key: 'C', text: 'Judicial abstention' },
          { key: 'D', text: 'Subordinate rule-making' },
        ],
        correctAnswer: 'B',
        explanation:
          'Confirming appointments gives the legislature a constitutional check on executive staffing while preserving distinct institutional branches.',
      },
    ],
    theoryQuestions: [
      {
        id: 'law-th-1',
        questionType: 'short_answer',
        difficulty: 'Medium',
        topic: 'Delegated Legislation & Accountability',
        marks: 15,
        prompt:
          'Assess why modern constitutional systems permit delegated legislation and outline two safeguards courts and legislatures use to prevent executive overreach.',
        keyPoints: [
          'Practical necessity: technical expertise, speed, and legislative workload.',
          'Ultra vires doctrine and judicial review keep agencies within statutory limits.',
          'Parliamentary scrutiny committees and sunset clauses preserve legislative oversight.',
        ],
        markingGuide: [
          { criterion: 'Justification for delegated rule-making (expertise, speed, capacity)', marks: 5 },
          { criterion: 'Judicial safeguard: ultra vires doctrine and procedural review', marks: 5 },
          { criterion: 'Legislative safeguard: scrutiny committees & sunset clauses', marks: 5 },
        ],
        modelAnswer:
          'Modern legislatures cannot realistically draft every technical rule required for public health, environmental standards, or financial regulation. Delegated legislation allows specialized ministries and agencies to respond rapidly with technical expertise under framework statutes.\n\nTo prevent executive overreach, courts apply the ultra vires doctrine to strike down regulations that exceed the parent statute’s scope or breach procedural fairness. Simultaneously, legislatures enforce oversight through statutory instrument scrutiny committees, affirmative/negative resolution procedures, and time-limited sunset clauses.',
        sourceDocumentId: 'doc-law302',
        sourceDocumentName: 'Constitutional Law — Separation of Powers',
        sourcePageNumbers: [16, 17],
        sourceExcerpt:
          'Delegated legislation requires ultra vires judicial review and legislative scrutiny committees to preserve democratic accountability.',
        supportStatus: 'fully_supported',
      },
    ],
  },
];

export const DEMO_RECENT_ACTIVITY: ActivityEntry[] = [
  {
    id: 'act-1',
    action: 'Generated 4 OBJ & 2 Theory questions (Demo)',
    target: 'CSC 301 Midterm Practice Set',
    courseCode: 'CSC 301',
    timestamp: '2026-11-24',
    kind: 'obj',
  },
  {
    id: 'act-2',
    action: 'Uploaded course material (Demo)',
    target: 'CSC301_Module4_Scheduling_Deadlocks.pdf',
    courseCode: 'CSC 301',
    timestamp: '2026-11-24',
    kind: 'upload',
  },
  {
    id: 'act-3',
    action: 'Generated 3 OBJ & 1 Theory questions (Demo)',
    target: 'ECN 204 Monetary Transmission Review',
    courseCode: 'ECN 204',
    timestamp: '2026-11-21',
    kind: 'theory',
  },
  {
    id: 'act-4',
    action: 'Saved practice set to library (Demo)',
    target: 'LAW 302 Constitutional Principles Quiz',
    courseCode: 'LAW 302',
    timestamp: '2026-11-18',
    kind: 'export',
  },
];
