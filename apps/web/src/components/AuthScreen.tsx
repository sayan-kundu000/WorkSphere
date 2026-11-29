'use client';

import { useState } from 'react';
import { z } from 'zod';
import { Building2, Lock, Mail, ShieldCheck, Sparkles, User } from 'lucide-react';
import { ApiClientError, apiRequest, saveSession, type AuthSession } from '@/lib/api';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const registerSchema = z.object({
  organizationName: z.string().min(2, 'Organization name must be at least 2 characters'),
  fullName: z.string().min(2, 'Full name must be at least 2 characters'),
  email: z.string().email('Enter a valid work email'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

const DEMO_ACCOUNTS = [
  { label: 'Org Owner (Acme)', email: 'owner@acme.io', role: 'org_owner', badge: 'Full Tenant Control' },
  { label: 'Project Manager (Acme)', email: 'pm@acme.io', role: 'project_manager', badge: 'Projects & Rules' },
  { label: 'Team Member (Acme)', email: 'member@acme.io', role: 'team_member', badge: 'Tasks & Comments' },
  { label: 'Auditor (Acme)', email: 'auditor@acme.io', role: 'auditor', badge: 'Read-Only + Audit' },
  { label: 'Platform Admin', email: 'admin@worksphere.io', role: 'platform_admin', badge: 'Cross-Org Admin' },
  { label: 'Nova Health Owner', email: 'owner@nova.io', role: 'org_owner', badge: 'Isolated Tenant #2' },
];

export function AuthScreen({ onAuthenticated }: { onAuthenticated: (session: AuthSession) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [organizationName, setOrganizationName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('owner@acme.io');
  const [password, setPassword] = useState('WorkSphere123!');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        const parsed = loginSchema.safeParse({ email, password });
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? 'Invalid input');
          setLoading(false);
          return;
        }
        const session = await apiRequest<AuthSession>('/auth/login', {
          method: 'POST',
          body: JSON.stringify(parsed.data),
          skipRefresh: true,
        });
        saveSession(session);
        onAuthenticated(session);
      } else {
        const parsed = registerSchema.safeParse({ organizationName, fullName, email, password });
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? 'Invalid input');
          setLoading(false);
          return;
        }
        const session = await apiRequest<AuthSession>('/auth/register', {
          method: 'POST',
          body: JSON.stringify(parsed.data),
          skipRefresh: true,
        });
        saveSession(session);
        onAuthenticated(session);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to connect to WorkSphere API');
    } finally {
      setLoading(false);
    }
  }

  async function loginAsDemo(demoEmail: string) {
    setError(null);
    setLoading(true);
    try {
      const session = await apiRequest<AuthSession>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: demoEmail, password: 'WorkSphere123!' }),
        skipRefresh: true,
      });
      saveSession(session);
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 text-white flex items-center justify-center p-4">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-6 rounded-2xl bg-white/5 border border-white/10 p-8 flex flex-col justify-between backdrop-blur">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-medium mb-6">
              <Sparkles className="w-3.5 h-3.5" />
              WorkSphere SaaS · Multi-Tenant Platform
            </div>
            <h1 className="text-3xl font-bold tracking-tight mb-3">
              Plan projects, automate workflows, and guarantee data integrity.
            </h1>
            <p className="text-slate-300 text-sm leading-relaxed mb-6">
              Built with Next.js App Router, Express REST APIs, PostgreSQL optimistic locking, FastAPI analytics,
              refresh-token rotation, and idempotent background jobs.
            </p>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              One-Click Role & Tenant Isolation Demo (Password: WorkSphere123!)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {DEMO_ACCOUNTS.map((acct) => (
                <button
                  key={acct.email}
                  type="button"
                  disabled={loading}
                  onClick={() => void loginAsDemo(acct.email)}
                  className="text-left p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition flex flex-col gap-1 disabled:opacity-50"
                >
                  <span className="text-xs font-semibold text-white">{acct.label}</span>
                  <span className="text-[11px] text-indigo-300">{acct.badge}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 rounded-2xl bg-white text-slate-900 p-8 shadow-2xl">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold">
                W
              </div>
              <div>
                <h2 className="font-bold text-lg">WorkSphere</h2>
                <p className="text-xs text-slate-500">Server-enforced RBAC & tenant isolation</p>
              </div>
            </div>
            <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`px-3 py-1.5 rounded-md transition ${
                  mode === 'login' ? 'bg-white shadow text-slate-900' : 'text-slate-600'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`px-3 py-1.5 rounded-md transition ${
                  mode === 'register' ? 'bg-white shadow text-slate-900' : 'text-slate-600'
                }`}
              >
                New Tenant
              </button>
            </div>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="orgName" className="block text-xs font-medium text-slate-700 mb-1">
                    Organization Name
                  </label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      id="orgName"
                      value={organizationName}
                      onChange={(e) => setOrganizationName(e.target.value)}
                      placeholder="Stellar Robotics Inc"
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="fullName" className="block text-xs font-medium text-slate-700 mb-1">
                    Your Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      id="fullName"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Jordan Blake"
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label htmlFor="email" className="block text-xs font-medium text-slate-700 mb-1">
                Work Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@acme.io"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="block text-xs font-medium text-slate-700 mb-1">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <ShieldCheck className="w-4 h-4" />
              {loading
                ? 'Authenticating...'
                : mode === 'login'
                  ? 'Sign In to WorkSphere'
                  : 'Create Organization Workspace'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
