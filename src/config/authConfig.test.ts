import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AUTH_ENABLED,
  AUTH_PAUSED_NOTICE,
  DEMO_WORKSPACE_NAME,
  isAuthEnabled,
  isAuthRoute,
  resolveRouteWithAuthGate,
} from './authConfig';
import { LandingPage } from '../pages/LandingPage';
import { DashboardPage } from '../pages/DashboardPage';
import { SettingsPage } from '../pages/SettingsPage';
import { AppShell } from '../layouts/AppShell';
import { DEFAULT_FREE_USAGE_LIMITS, DEFAULT_GLOBAL_SPENDING_POLICY } from './usagePolicy';
import {
  DEMO_DOCUMENTS,
  DEMO_QUESTION_SETS,
  DEMO_RECENT_ACTIVITY,
  DEMO_STUDENT_PROFILE,
} from '../data/demoData';

test('authConfig defaults AUTH_ENABLED to false, defines exact pause notice & Abdullahi demo workspace, and supports re-enabling cleanly', () => {
  assert.equal(AUTH_ENABLED, false);
  assert.equal(isAuthEnabled({}), false);
  assert.equal(isAuthEnabled({ VITE_AUTH_ENABLED: 'true' }), true);
  assert.equal(isAuthEnabled({ VITE_AUTH_ENABLED: 'false' }), false);
  assert.equal(
    AUTH_PAUSED_NOTICE,
    'Account registration and login are temporarily unavailable. You can continue using ExamForge through the demo workspace.',
  );
  assert.equal(DEMO_WORKSPACE_NAME, 'Abdullahi');
});

test('resolveRouteWithAuthGate blocks /login, /register, and /forgot-password when auth is disabled and preserves them when re-enabled', () => {
  assert.equal(isAuthRoute('/login'), true);
  assert.equal(isAuthRoute('/register'), true);
  assert.equal(isAuthRoute('/forgot-password'), true);
  assert.equal(isAuthRoute('/dashboard'), false);

  assert.deepEqual(resolveRouteWithAuthGate('/login', false), {
    route: '/',
    redirectedFromAuth: true,
  });
  assert.deepEqual(resolveRouteWithAuthGate('/register', false), {
    route: '/',
    redirectedFromAuth: true,
  });
  assert.deepEqual(resolveRouteWithAuthGate('/forgot-password', false), {
    route: '/',
    redirectedFromAuth: true,
  });
  assert.deepEqual(resolveRouteWithAuthGate('/dashboard', false), {
    route: '/dashboard',
    redirectedFromAuth: false,
  });

  // When re-enabled, all auth routes work normally
  assert.deepEqual(resolveRouteWithAuthGate('/login', true), {
    route: '/login',
    redirectedFromAuth: false,
  });
  assert.deepEqual(resolveRouteWithAuthGate('/register', true), {
    route: '/register',
    redirectedFromAuth: false,
  });
  assert.deepEqual(resolveRouteWithAuthGate('/forgot-password', true), {
    route: '/forgot-password',
    redirectedFromAuth: false,
  });
});

test('LandingPage hides Sign In / Sign Up buttons, shows pause notice & Abdullahi demo CTA when authEnabled is false, and restores them when true', () => {
  const pausedHtml = renderToStaticMarkup(
    React.createElement(LandingPage, {
      theme: 'light',
      onToggleTheme: () => undefined,
      onNavigate: () => undefined,
      limits: DEFAULT_FREE_USAGE_LIMITS,
      authEnabled: false,
    }),
  );

  assert.ok(pausedHtml.includes(AUTH_PAUSED_NOTICE));
  assert.ok(pausedHtml.includes('Abdullahi'));
  assert.ok(!pausedHtml.includes('Open Beta Workspace'));
  assert.ok(!pausedHtml.includes('Beta Workspace'));
  assert.ok(!pausedHtml.includes('Create Free Account'));
  assert.ok(!pausedHtml.includes('Student Login'));
  assert.ok(!pausedHtml.includes('Register Student Account'));
  assert.ok(!pausedHtml.includes('>Sign In<'));
  assert.ok(!pausedHtml.includes('>Get Started<'));

  const enabledHtml = renderToStaticMarkup(
    React.createElement(LandingPage, {
      theme: 'light',
      onToggleTheme: () => undefined,
      onNavigate: () => undefined,
      limits: DEFAULT_FREE_USAGE_LIMITS,
      authEnabled: true,
    }),
  );

  assert.ok(enabledHtml.includes('Create Free Account'));
  assert.ok(enabledHtml.includes('Student Login'));
  assert.ok(enabledHtml.includes('>Sign In<'));
  assert.ok(enabledHtml.includes('Abdullahi'));
  assert.ok(!enabledHtml.includes(AUTH_PAUSED_NOTICE));
});

test('DashboardPage, AppShell, and SettingsPage use Abdullahi demo workspace branding and hide Sign In/Register when auth is paused', () => {
  const dashHtml = renderToStaticMarkup(
    React.createElement(DashboardPage, {
      profile: DEMO_STUDENT_PROFILE,
      documents: DEMO_DOCUMENTS,
      questionSets: DEMO_QUESTION_SETS,
      recentActivity: DEMO_RECENT_ACTIVITY,
      limits: DEFAULT_FREE_USAGE_LIMITS,
      isAuthenticated: false,
      isCloudSyncActive: false,
      onNavigate: () => undefined,
      onOpenUploadModal: () => undefined,
      onOpenGenerateModal: () => undefined,
      onOpenGenerateTheoryModal: () => undefined,
      onOpenGenerateSummaryModal: () => undefined,
      onOpenQuestionSet: () => undefined,
    }),
  );
  assert.ok(dashHtml.includes('Abdullahi'));
  assert.ok(dashHtml.includes('Welcome to Abdullahi'));
  assert.ok(!dashHtml.includes('Open Beta Workspace'));
  assert.ok(!dashHtml.includes('Public Beta'));

  const shellHtml = renderToStaticMarkup(
    React.createElement(AppShell, {
      currentRoute: '/dashboard',
      pageTitle: 'Abdullahi',
      pageSubtitle: 'Abdullahi Demo Workspace',
      theme: 'light',
      onToggleTheme: () => undefined,
      onNavigate: () => undefined,
      profile: DEMO_STUDENT_PROFILE,
      isAuthenticated: false,
      authEnabled: false,
      children: React.createElement('div', null, 'Workspace Body'),
    }),
  );
  assert.ok(shellHtml.includes('ExamForge'));
  assert.ok(shellHtml.includes('Abdullahi'));
  assert.ok(!shellHtml.includes('Sign In / Register'));

  const settingsHtml = renderToStaticMarkup(
    React.createElement(SettingsPage, {
      profile: DEMO_STUDENT_PROFILE,
      onUpdateProfile: () => undefined,
      theme: 'light',
      onSetTheme: () => undefined,
      limits: DEFAULT_FREE_USAGE_LIMITS,
      spendingPolicy: DEFAULT_GLOBAL_SPENDING_POLICY,
      backendHealth: null,
      authStatus: 'guest',
      isFirebaseClientConfigured: false,
      authEnabled: false,
      onNavigate: () => undefined,
    }),
  );
  assert.ok(!settingsHtml.includes('Sign In / Create Account'));
  assert.ok(!settingsHtml.includes('Open Beta Workspace'));
});

test('No frontend source file displays Open Beta Workspace anymore', () => {
  const srcRoot = path.resolve(process.cwd(), 'src');
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...walk(full));
      } else if (
        (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
        !entry.name.endsWith('.test.ts')
      ) {
        out.push(full);
      }
    }
    return out;
  };
  for (const file of walk(srcRoot)) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(
      !content.includes('Open Beta Workspace'),
      `Found legacy "Open Beta Workspace" label in ${file}`,
    );
  }
});
