'use client';

export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export type OrgRole = 'platform_admin' | 'org_owner' | 'project_manager' | 'team_member' | 'auditor';

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    fullName: string;
    role: OrgRole;
    isPlatformAdmin: boolean;
    avatarColor?: string;
  };
  organization: {
    id: string;
    name: string;
    slug: string;
    plan: string;
  };
}

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const SESSION_KEY = 'worksphere_session_v1';

export function getStoredSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as AuthSession) : null;
  } catch {
    return null;
  }
}

export function saveSession(session: AuthSession | null): void {
  if (typeof window === 'undefined') return;
  if (!session) {
    window.localStorage.removeItem(SESSION_KEY);
  } else {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { token?: string; skipRefresh?: boolean } = {},
): Promise<T> {
  const session = getStoredSession();
  const token = options.token ?? session?.accessToken;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && !options.skipRefresh && session?.refreshToken) {
    const refreshRes = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });
    if (refreshRes.ok) {
      const nextTokens = (await refreshRes.json()) as { accessToken: string; refreshToken: string };
      const updatedSession: AuthSession = {
        ...session,
        accessToken: nextTokens.accessToken,
        refreshToken: nextTokens.refreshToken,
      };
      saveSession(updatedSession);
      return apiRequest<T>(path, { ...options, token: nextTokens.accessToken, skipRefresh: true });
    }
    saveSession(null);
  }

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errObj = body?.error ?? {};
    throw new ApiClientError(
      res.status,
      errObj.code ?? 'API_ERROR',
      errObj.message ?? `Request failed with status ${res.status}`,
      errObj.details,
    );
  }
  return body as T;
}
