import React, { useState } from 'react';
import { ArrowRight, BookOpen, Info, Menu, X } from 'lucide-react';
import {
  AUTH_PAUSED_NOTICE,
  DEMO_WORKSPACE_NAME,
  isAuthEnabled,
} from '../config/authConfig';
import type { AppRoute, FreeUsageLimits, ThemeMode } from '../types/domain';
import { BrandMark } from '../components/ui/BrandMark';
import { ContactDetailsList } from '../components/ui/ContactInfo';
import { ThemeToggle } from '../components/ui/ThemeToggle';

interface LandingPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (to: AppRoute) => void;
  limits: FreeUsageLimits;
  authEnabled?: boolean;
  authRedirectNotice?: boolean;
}

const HERO_IMAGE_SRC = '/src/assets/images/hero_lecture_desk_1795862081317.jpg';

const WORKFLOW_STEPS = [
  {
    step: '01.',
    title: 'Upload Course PDFs',
    description:
      'Add lecture handouts, seminar slides, or textbook chapters from any university department or faculty.',
  },
  {
    step: '02.',
    title: 'Extract Structured Text',
    description:
      'Client-side PDF text parsing isolates definitions, theorems, case law, and core syllabus arguments cleanly.',
  },
  {
    step: '03.',
    title: 'Generate Summaries & Exams',
    description:
      'Create Smart PDF Summaries in 5 study formats, A–D objective sets with explanations, or full theory questions and model answers.',
  },
  {
    step: '04.',
    title: 'Practice, Study & Export',
    description:
      'Read formatted summaries with preserved formulas, test your recall in interactive practice mode, and export study packets as PDF.',
  },
];

const CORE_CAPABILITIES = [
  {
    title: 'Smart PDF Summaries in 5 Study Formats',
    detail:
      'Generate Quick, Detailed, Chapter-by-Chapter, Revision Notes, or Simplified Explanations directly from your uploaded PDFs—complete with page citations, definitions, preserved mathematical formulas, and clean PDF export.',
    span: 'lg:col-span-2',
  },
  {
    title: 'Objective Questions (OBJ) with Explanations',
    detail:
      'Every multiple-choice question includes four balanced options (A, B, C, and D), a verified answer key, and a concise academic explanation clarifying why the answer holds and why distractors fail.',
    span: 'lg:col-span-1',
  },
  {
    title: 'Theory & Essay Model Answers',
    detail:
      'Structured essay prompts paired with mark allocations, bulleted marking points, and full model responses tailored for university written exams.',
    span: 'lg:col-span-1',
  },
  {
    title: 'Built Across Every Faculty',
    detail:
      'Supports STEM formulas and problem concepts, Economics models, Constitutional Law principles, Humanities essays, and Medical or Life Sciences terminology.',
    span: 'lg:col-span-1',
  },
  {
    title: 'Controlled, Predictable Free Access',
    detail:
      'Monthly student quotas and administrator-configurable generation limits keep summaries and exam sets free for revision while protecting platform sustainability.',
    span: 'lg:col-span-1',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({
  theme,
  onToggleTheme,
  onNavigate,
  limits,
  authEnabled = isAuthEnabled(),
  authRedirectNotice = false,
}) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar: strict 3-zone desktop contract */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 lg:px-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <BrandMark />
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-4 lg:gap-7 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <a
              href="#how-it-works"
              className="transition-colors hover:text-slate-900 hover:underline underline-offset-4 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#features"
              className="transition-colors hover:text-slate-900 hover:underline underline-offset-4 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#student-limits"
              className="transition-colors hover:text-slate-900 hover:underline underline-offset-4 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              Student Limits
            </a>
            <a
              href="#contact"
              className="transition-colors hover:text-slate-900 hover:underline underline-offset-4 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              Contact
            </a>
            {authEnabled && (
              <button
                type="button"
                onClick={() => onNavigate('/login')}
                className="transition-colors hover:text-slate-900 hover:underline underline-offset-4 dark:hover:text-white whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </nav>

          <div className="hidden md:flex items-center shrink-0">
            {authEnabled ? (
              <button
                type="button"
                onClick={() => onNavigate('/register')}
                className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:bg-blue-600 dark:hover:bg-blue-50 whitespace-nowrap shrink-0"
              >
                Get Started
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('/dashboard')}
                aria-label={`Open ${DEMO_WORKSPACE_NAME} demo workspace`}
                className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
              >
                {DEMO_WORKSPACE_NAME}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 text-slate-700 md:hidden dark:border-slate-700 dark:text-slate-200 shrink-0"
          >
            {mobileMenuOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-4 space-y-1.5 md:hidden dark:border-slate-800 dark:bg-slate-900">
            <a
              href="#how-it-works"
              onClick={() => setMobileMenuOpen(false)}
              className="flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              How It Works
            </a>
            <a
              href="#features"
              onClick={() => setMobileMenuOpen(false)}
              className="flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Features
            </a>
            <a
              href="#student-limits"
              onClick={() => setMobileMenuOpen(false)}
              className="flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Student Limits
            </a>
            <a
              href="#contact"
              onClick={() => setMobileMenuOpen(false)}
              className="flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Contact
            </a>
            {authEnabled ? (
              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onNavigate('/login');
                  }}
                  className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800 dark:border-slate-700 dark:text-slate-100"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onNavigate('/register');
                  }}
                  className="min-h-11 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white dark:bg-blue-600"
                >
                  Get Started
                </button>
              </div>
            ) : (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onNavigate('/dashboard');
                  }}
                  aria-label={`Open ${DEMO_WORKSPACE_NAME} demo workspace`}
                  className="w-full min-h-11 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white dark:bg-blue-600"
                >
                  {DEMO_WORKSPACE_NAME}
                </button>
              </div>
            )}
          </div>
        )}
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
          <div className="grid grid-cols-1 gap-8 sm:gap-10 lg:grid-cols-12 lg:items-stretch">
            <div className="flex flex-col justify-center lg:col-span-6">
              <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
                University Examination Preparation Platform
              </p>
              <h1 className="mt-3 font-display text-[clamp(1.75rem,5vw,3.35rem)] font-bold leading-[1.12] tracking-tight text-slate-900 text-balance dark:text-slate-50">
                Turn Your Lecture Notes Into Examination Questions &amp; Smart Summaries.
              </h1>
              <p className="mt-4 sm:mt-5 max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg dark:text-slate-300">
                Upload your course materials to generate page-grounded Smart PDF Summaries, objective questions, theory questions, answers, and explanations in minutes.
              </p>

              <div className="mt-6 sm:mt-8 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 sm:gap-3.5">
                {authEnabled ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onNavigate('/register')}
                      className="inline-flex min-h-11 w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                    >
                      <span>Create Free Account</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('/dashboard')}
                      aria-label={`Open ${DEMO_WORKSPACE_NAME} demo workspace`}
                      className="inline-flex min-h-11 w-full sm:w-auto items-center justify-center rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      {DEMO_WORKSPACE_NAME}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate('/dashboard')}
                    aria-label={`Open ${DEMO_WORKSPACE_NAME} demo workspace`}
                    className="inline-flex min-h-11 w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    <span>{DEMO_WORKSPACE_NAME}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
              {authEnabled ? (
                <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">
                  Already have a student account?{' '}
                  <button
                    type="button"
                    onClick={() => onNavigate('/login')}
                    className="inline-flex min-h-10 items-center font-medium text-blue-700 hover:underline underline-offset-4 dark:text-blue-400"
                  >
                    Student Login
                  </button>
                </p>
              ) : (
                <div
                  role="status"
                  aria-live="polite"
                  className={`mt-5 flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed ${
                    authRedirectNotice
                      ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  <Info
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      authRedirectNotice
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-blue-700 dark:text-blue-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{AUTH_PAUSED_NOTICE}</span>
                </div>
              )}
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-64 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-900">
                {!heroImgFailed ? (
                  <img
                    src={HERO_IMAGE_SRC}
                    alt="University lecture notes, textbook, and laptop arranged on a daylight library desk"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="h-full w-full object-cover aspect-4/3 lg:aspect-auto"
                  />
                ) : (
                  <div className="flex h-full min-h-72 flex-col items-center justify-center p-8 text-center">
                    <BookOpen className="h-8 w-8 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                    <p className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                      Structured Academic Exam Preparation
                    </p>
                    <p className="mt-1 max-w-sm text-sm text-slate-600 dark:text-slate-400">
                      From course PDFs to Smart PDF Summaries, verified objective questions, model essay answers, and revision explanations.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Product Explanation Strip */}
          <div className="mt-12 grid grid-cols-2 gap-6 border-y border-slate-200 py-6 sm:grid-cols-4 dark:border-slate-800">
            <div>
              <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                5 Formats
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Smart PDF Summaries &amp; citations
              </p>
            </div>
            <div>
              <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                A – D
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Objective options with explanations
              </p>
            </div>
            <div>
              <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                Theory
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Essay prompts &amp; model answers
              </p>
            </div>
            <div>
              <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                {limits.maxMonthlyPdfUploads} PDFs/mo
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Free student monthly allowance
              </p>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section
          id="how-it-works"
          className="border-t border-slate-200 bg-white py-16 dark:border-slate-800 dark:bg-slate-900/50"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
                How ExamForge Works
              </p>
              <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 text-balance sm:text-3xl dark:text-slate-50">
                Built around university syllabi and real examination formats.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
                Instead of passive re-reading, convert your exact lecture handouts into structured Smart PDF Summaries and active test sets aligned with your department’s assessment style.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {WORKFLOW_STEPS.map((item) => (
                <div
                  key={item.step}
                  className="border-t border-slate-200 pt-5 dark:border-slate-800"
                >
                  <span className="font-mono text-sm font-semibold text-blue-700 tabular-nums dark:text-blue-400">
                    {item.step}
                  </span>
                  <h3 className="mt-2 font-display text-base font-semibold text-slate-900 dark:text-slate-50">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Main Features & Benefits */}
        <section id="features" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
              Main Features & Student Benefits
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 text-balance sm:text-3xl dark:text-slate-50">
              Focused study tools without workspace clutter.
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-3">
            {CORE_CAPABILITIES.map((cap) => (
              <div
                key={cap.title}
                className={`rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 ${cap.span}`}
              >
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50">
                  {cap.title}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  {cap.detail}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Free Usage Model */}
        <section
          id="student-limits"
          className="border-t border-slate-200 bg-white py-16 dark:border-slate-800 dark:bg-slate-900/50"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-5">
                <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
                  Student Free Access
                </p>
                <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 text-balance sm:text-3xl dark:text-slate-50">
                  Transparent quotas designed for fair campus access.
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  ExamForge starts free for university students with clear generation boundaries configurable by institutional administrators.
                </p>
                <div className="mt-6 flex flex-col sm:flex-row sm:flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigate('/dashboard')}
                    aria-label={`Open ${DEMO_WORKSPACE_NAME} demo workspace`}
                    className="inline-flex min-h-11 sm:min-h-10 w-full sm:w-auto items-center justify-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                  >
                    {DEMO_WORKSPACE_NAME}
                  </button>
                  {authEnabled && (
                    <button
                      type="button"
                      onClick={() => onNavigate('/register')}
                      className="inline-flex min-h-11 sm:min-h-10 w-full sm:w-auto items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Register Student Account
                    </button>
                  )}
                </div>
              </div>

              <div className="lg:col-span-7">
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                      <tr>
                        <th className="px-3.5 py-3 sm:px-5">Allowance Parameter</th>
                        <th className="px-3.5 py-3 sm:px-5 text-right">Free Student Limit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      <tr>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-slate-700 dark:text-slate-200">
                          Monthly PDF document uploads
                        </td>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums dark:text-slate-50">
                          {limits.maxMonthlyPdfUploads} PDFs / month
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-slate-700 dark:text-slate-200">
                          Objective questions per generation
                        </td>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums dark:text-slate-50">
                          Up to {limits.maxObjQuestionsPerGeneration} OBJ
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-slate-700 dark:text-slate-200">
                          Theory questions per generation
                        </td>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums dark:text-slate-50">
                          Up to {limits.maxTheoryQuestionsPerGeneration} Theory
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-slate-700 dark:text-slate-200">
                          Monthly Smart PDF summaries
                        </td>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums dark:text-slate-50">
                          {limits.maxMonthlySummaries} summaries / month
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-slate-700 dark:text-slate-200">
                          Question sets in session library
                        </td>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums dark:text-slate-50">
                          {limits.maxSavedQuestionSets} sets max
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-slate-700 dark:text-slate-200">
                          Answers, explanations, summaries, practice mode &amp; PDF export
                        </td>
                        <td className="px-3.5 py-3 sm:px-5 sm:py-3.5 text-right font-medium text-emerald-700 dark:text-emerald-400">
                          Included
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </section>
        {/* Contact Section */}
        <section
          id="contact"
          aria-labelledby="landing-contact-heading"
          className="border-t border-slate-200 bg-slate-50 py-14 dark:border-slate-800 dark:bg-slate-950"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-5">
                <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
                  Contact &amp; Support
                </p>
                <h2
                  id="landing-contact-heading"
                  className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 text-balance dark:text-slate-50"
                >
                  Reach ExamForge support directly.
                </h2>
                <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  For student support, institutional inquiries, or platform assistance, contact our team via phone or email.
                </p>
              </div>

              <div className="border-t border-slate-200 lg:col-span-7 lg:border-t-0 lg:border-l lg:pl-10 dark:border-slate-800">
                <ContactDetailsList variant="directory" />
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white py-10 pb-[max(2.5rem,env(safe-area-inset-bottom))] dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <BrandMark />
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                University Examination Preparation Platform
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-600 dark:text-slate-300">
              {authEnabled && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('/login')}
                    className="inline-flex min-h-10 items-center hover:text-slate-900 hover:underline underline-offset-4 dark:hover:text-white"
                  >
                    Login
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('/register')}
                    className="inline-flex min-h-10 items-center hover:text-slate-900 hover:underline underline-offset-4 dark:hover:text-white"
                  >
                    Register
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('/forgot-password')}
                    className="inline-flex min-h-10 items-center hover:text-slate-900 hover:underline underline-offset-4 dark:hover:text-white"
                  >
                    Password Recovery
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => onNavigate('/dashboard')}
                aria-label={`Open ${DEMO_WORKSPACE_NAME} demo workspace`}
                className="inline-flex min-h-10 items-center hover:text-slate-900 hover:underline underline-offset-4 dark:hover:text-white"
              >
                {DEMO_WORKSPACE_NAME}
              </button>
              <ThemeToggle theme={theme} onToggle={onToggleTheme} showLabel />
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Direct Support Contact
            </span>
            <ContactDetailsList variant="footer" />
          </div>
        </div>
      </footer>
    </div>
  );
};
