'use client';

import { useEffect, useState } from 'react';
import { AuthScreen } from '@/components/AuthScreen';
import { WorkspaceApp, type TabKey } from '@/components/WorkspaceApp';
import { getStoredSession, type AuthSession } from '@/lib/api';

export function AppEntry({ initialTab = 'overview' }: { initialTab?: TabKey }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setSession(getStoredSession());
    setHydrated(true);
  }, []);

  if (!hydrated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-300 text-sm">
        Initializing WorkSphere workspace...
      </div>
    );
  }

  if (!session) {
    return <AuthScreen onAuthenticated={(next) => setSession(next)} />;
  }

  return (
    <WorkspaceApp
      key={`${session.user.id}-${session.organization.id}`}
      session={session}
      initialTab={initialTab}
      onLogout={() => setSession(null)}
    />
  );
}
