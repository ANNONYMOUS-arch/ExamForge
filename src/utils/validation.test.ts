import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateLoginForm,
  validatePasswordRecoveryForm,
  validatePdfUploadInput,
  validateProfileSettings,
  validateRegistrationForm,
} from './validation';

test('validateLoginForm rejects empty and malformed inputs', () => {
  const empty = validateLoginForm({ email: '', password: '' });
  assert.equal(empty.isValid, false);
  assert.ok(empty.errors.email);
  assert.ok(empty.errors.password);

  const badEmail = validateLoginForm({ email: 'not-an-email', password: 'password123' });
  assert.equal(badEmail.isValid, false);
  assert.ok(badEmail.errors.email);

  const valid = validateLoginForm({
    email: 'amina.bello@university.edu',
    password: 'Password123',
  });
  assert.equal(valid.isValid, true);
});

test('validateRegistrationForm checks full name, email, password strength, and confirmation', () => {
  const mismatch = validateRegistrationForm({
    fullName: 'Amina Bello',
    universityEmail: 'amina@university.edu',
    password: 'Password123',
    confirmPassword: 'Password124',
  });
  assert.equal(mismatch.isValid, false);
  assert.equal(mismatch.errors.confirmPassword, 'Passwords do not match.');

  const weak = validateRegistrationForm({
    fullName: 'Amina Bello',
    universityEmail: 'amina@university.edu',
    password: 'onlyletters',
    confirmPassword: 'onlyletters',
  });
  assert.equal(weak.isValid, false);
  assert.ok(weak.errors.password);

  const valid = validateRegistrationForm({
    fullName: 'Amina Bello',
    universityEmail: 'amina@university.edu',
    password: 'StudyPass2026',
    confirmPassword: 'StudyPass2026',
  });
  assert.equal(valid.isValid, true);
});

test('validatePasswordRecoveryForm requires valid email', () => {
  assert.equal(validatePasswordRecoveryForm({ email: 'invalid' }).isValid, false);
  assert.equal(
    validatePasswordRecoveryForm({ email: 'student@university.edu' }).isValid,
    true,
  );
});

test('validatePdfUploadInput enforces .pdf extension, size, and course code format', () => {
  const nonPdf = validatePdfUploadInput({
    documentName: 'Lecture 1',
    courseName: 'Operating Systems',
    courseCode: 'CSC 301',
    fileName: 'notes.docx',
    fileSizeBytes: 50_000,
  });
  assert.equal(nonPdf.isValid, false);
  assert.ok(nonPdf.errors.file);

  const badCode = validatePdfUploadInput({
    documentName: 'Lecture 1',
    courseName: 'Operating Systems',
    courseCode: 'INVALID!',
    fileName: 'notes.pdf',
    fileSizeBytes: 50_000,
  });
  assert.equal(badCode.isValid, false);
  assert.ok(badCode.errors.courseCode);

  const valid = validatePdfUploadInput({
    documentName: 'Lecture 1',
    courseName: 'Operating Systems',
    courseCode: 'CSC 301',
    fileName: 'lecture1.pdf',
    fileSizeBytes: 500_000,
  });
  assert.equal(valid.isValid, true);
});

test('validateProfileSettings requires non-empty academic fields', () => {
  const invalid = validateProfileSettings({
    fullName: '',
    universityName: 'Westbridge',
    faculty: '',
    department: 'CS',
  });
  assert.equal(invalid.isValid, false);
  assert.ok(invalid.errors.fullName);
  assert.ok(invalid.errors.faculty);
});
