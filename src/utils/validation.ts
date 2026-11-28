export interface FieldErrors {
  [field: string]: string | undefined;
}

export interface ValidationOutcome<T extends FieldErrors = FieldErrors> {
  isValid: boolean;
  errors: T;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COURSE_CODE_PATTERN = /^[A-Za-z]{2,5}\s?\d{3,4}[A-Za-z]?$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

export function validateLoginForm(input: {
  email: string;
  password: string;
}): ValidationOutcome<{ email?: string; password?: string }> {
  const errors: { email?: string; password?: string } = {};

  if (!input.email.trim()) {
    errors.email = 'University email is required.';
  } else if (!isValidEmail(input.email)) {
    errors.email = 'Enter a valid email address.';
  }

  if (!input.password) {
    errors.password = 'Password is required.';
  } else if (input.password.length < 8) {
    errors.password = 'Password must be at least 8 characters.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateRegistrationForm(input: {
  fullName: string;
  universityEmail: string;
  password: string;
  confirmPassword: string;
}): ValidationOutcome<{
  fullName?: string;
  universityEmail?: string;
  password?: string;
  confirmPassword?: string;
}> {
  const errors: {
    fullName?: string;
    universityEmail?: string;
    password?: string;
    confirmPassword?: string;
  } = {};

  if (!input.fullName.trim()) {
    errors.fullName = 'Full name is required.';
  } else if (input.fullName.trim().length < 2) {
    errors.fullName = 'Enter your full legal or academic name.';
  }

  if (!input.universityEmail.trim()) {
    errors.universityEmail = 'University email is required.';
  } else if (!isValidEmail(input.universityEmail)) {
    errors.universityEmail = 'Enter a valid university email address.';
  }

  if (!input.password) {
    errors.password = 'Password is required.';
  } else if (input.password.length < 8) {
    errors.password = 'Password must be at least 8 characters.';
  } else if (!/[A-Za-z]/.test(input.password) || !/\d/.test(input.password)) {
    errors.password = 'Include at least one letter and one number.';
  }

  if (!input.confirmPassword) {
    errors.confirmPassword = 'Confirm your password.';
  } else if (input.confirmPassword !== input.password) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validatePasswordRecoveryForm(input: {
  email: string;
}): ValidationOutcome<{ email?: string }> {
  const errors: { email?: string } = {};

  if (!input.email.trim()) {
    errors.email = 'University email is required.';
  } else if (!isValidEmail(input.email)) {
    errors.email = 'Enter a valid university email address.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validatePdfUploadInput(input: {
  documentName: string;
  courseName: string;
  courseCode: string;
  fileName: string;
  fileSizeBytes: number;
  maxFileSizeBytes?: number;
}): ValidationOutcome<{
  documentName?: string;
  courseName?: string;
  courseCode?: string;
  file?: string;
}> {
  const maxBytes = input.maxFileSizeBytes ?? 15 * 1024 * 1024;
  const errors: {
    documentName?: string;
    courseName?: string;
    courseCode?: string;
    file?: string;
  } = {};

  if (!input.documentName.trim()) {
    errors.documentName = 'Document title is required.';
  }

  if (!input.courseName.trim()) {
    errors.courseName = 'Course name is required.';
  }

  if (!input.courseCode.trim()) {
    errors.courseCode = 'Course code is required (e.g. CSC 301).';
  } else if (!COURSE_CODE_PATTERN.test(input.courseCode.trim())) {
    errors.courseCode = 'Use a standard course code format like CSC 301 or LAW 204.';
  }

  if (!input.fileName.trim()) {
    errors.file = 'Select a PDF document to continue.';
  } else if (!input.fileName.toLowerCase().endsWith('.pdf')) {
    errors.file = 'Only PDF (.pdf) lecture files are supported.';
  } else if (input.fileSizeBytes <= 0) {
    errors.file = 'Selected file appears empty.';
  } else if (input.fileSizeBytes > maxBytes) {
    errors.file = 'File exceeds the 15 MB per-document limit.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateProfileSettings(input: {
  fullName: string;
  universityName: string;
  faculty: string;
  department: string;
}): ValidationOutcome<{
  fullName?: string;
  universityName?: string;
  faculty?: string;
  department?: string;
}> {
  const errors: {
    fullName?: string;
    universityName?: string;
    faculty?: string;
    department?: string;
  } = {};

  if (!input.fullName.trim()) {
    errors.fullName = 'Full name cannot be empty.';
  }
  if (!input.universityName.trim()) {
    errors.universityName = 'University name is required.';
  }
  if (!input.faculty.trim()) {
    errors.faculty = 'Faculty name is required.';
  }
  if (!input.department.trim()) {
    errors.department = 'Department name is required.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateExamGenerationConfig(input: {
  documentId: string;
  hasExtractedPages: boolean;
  questionCount: number;
  maxObjQuestionsPerGeneration: number;
}): ValidationOutcome<{ documentId?: string; questionCount?: string }> {
  const errors: { documentId?: string; questionCount?: string } = {};

  if (!input.documentId.trim()) {
    errors.documentId = 'Select a processed PDF document to generate questions.';
  } else if (!input.hasExtractedPages) {
    errors.documentId =
      'Only documents with extracted PDF text can be used for question generation. Upload a text-based PDF first.';
  }

  if (![5, 10, 15, 20].includes(input.questionCount)) {
    errors.questionCount = 'Select 5, 10, 15, or 20 objective questions.';
  } else if (input.questionCount > input.maxObjQuestionsPerGeneration) {
    errors.questionCount = `Maximum ${input.maxObjQuestionsPerGeneration} objective questions allowed.`;
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateTheoryGenerationConfig(input: {
  documentId: string;
  hasExtractedPages: boolean;
  questionCount: number;
  maxTheoryQuestionsPerGeneration: number;
  marksPerQuestion?: number;
}): ValidationOutcome<{
  documentId?: string;
  questionCount?: string;
  marksPerQuestion?: string;
}> {
  const errors: {
    documentId?: string;
    questionCount?: string;
    marksPerQuestion?: string;
  } = {};

  if (!input.documentId.trim()) {
    errors.documentId = 'Select a processed PDF document to generate theory questions.';
  } else if (!input.hasExtractedPages) {
    errors.documentId =
      'Only documents with extracted PDF text can be used for question generation. Upload a text-based PDF first.';
  }

  if (![1, 3, 5, 10].includes(input.questionCount)) {
    errors.questionCount = 'Select 1, 3, 5, or 10 theory questions.';
  } else if (input.questionCount > input.maxTheoryQuestionsPerGeneration) {
    errors.questionCount = `Maximum ${input.maxTheoryQuestionsPerGeneration} theory questions allowed.`;
  }

  if (
    input.marksPerQuestion !== undefined &&
    (!Number.isInteger(input.marksPerQuestion) ||
      input.marksPerQuestion < 2 ||
      input.marksPerQuestion > 40)
  ) {
    errors.marksPerQuestion = 'Marks per question must be an integer between 2 and 40.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}
