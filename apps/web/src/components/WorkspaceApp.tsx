'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bell,
  Building,
  CheckCircle2,
  ClipboardList,
  Flag,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
  Workflow,
} from 'lucide-react';
import { API_BASE, ApiClientError, apiRequest, saveSession, type AuthSession, type OrgRole } from '@/lib/api';
import { TaskDrawer } from './TaskDrawer';

export type TabKey = 'overview' | 'projects' | 'tasks' | 'workflows' | 'team' | 'audit';

interface ProjectItem {
  id: string;
  name: string;
  key: string;
  description: string;
  status: string;
  owner_name?: string;
  task_count: number;
  done_count: number;
}

interface MilestoneItem {
  id: string;
  title: string;
  description: string;
  status: string;
  due_date: string | null;
}

interface TaskItem {
  id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  title: string;
  status: string;
  priority: string;
  version: number;
  assignee_name?: string;
  comment_count: number;
  attachment_count: number;
}

interface WorkflowRule {
  id: string;
  name: string;
  trigger_event: string;
  condition_json: { to_status?: string };
  action_type: string;
  is_active: boolean;
  execution_count: number;
  project_name?: string;
}

interface AnalyticsSummary {
  source: string;
  analytics: {
    total_tasks: number;
    completed_tasks: number;
    blocked_tasks: number;
    overdue_tasks: number;
    completion_rate_pct: number;
    avg_cycle_time_hours: number;
    health_score: number;
  };
}

const STATUS_STYLE: Record<string, string> = {
  todo: 'bg-slate-100 text-slate-700',
  in_progress: 'bg-blue-100 text-blue-700',
  in_review: 'bg-purple-100 text-purple-700',
  blocked: 'bg-red-100 text-red-700',
  done: 'bg-emerald-100 text-emerald-700',
};

export function WorkspaceApp({
  session,
  initialTab = 'overview',
  onLogout,
}: {
  session: AuthSession;
  initialTab?: TabKey;
  onLogout: () => void;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<TabKey>(initialTab);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Forms state
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectKey, setNewProjectKey] = useState('');
  const [newMilestoneTitle, setNewMilestoneTitle] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskProjectId, setNewTaskProjectId] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [newRuleName, setNewRuleName] = useState('');
  const [newRuleStatus, setNewRuleStatus] = useState<'blocked' | 'in_review' | 'done'>('blocked');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'team_member' | 'project_manager' | 'auditor'>('team_member');
  const [newTeamName, setNewTeamName] = useState('');

  const role = session.user.role;
  const isAuditor = role === 'auditor';
  const isOrgOwner = role === 'org_owner' || role === 'platform_admin';
  const canManageProjects = role === 'org_owner' || role === 'project_manager' || role === 'platform_admin';
  const canViewAudit = role === 'org_owner' || role === 'auditor' || role === 'platform_admin';

  // Live SSE Subscription scoped to this tenant
  useEffect(() => {
    const es = new EventSource(`${API_BASE}/events/stream?access_token=${encodeURIComponent(session.accessToken)}`);
    es.addEventListener('connected', () => setSseConnected(true));
    const refreshAll = () => {
      void qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: ['activity'] });
    };
    es.addEventListener('task.created', refreshAll);
    es.addEventListener('task.updated', refreshAll);
    es.addEventListener('project.created', refreshAll);
    es.addEventListener('notification.created', refreshAll);
    es.onerror = () => setSseConnected(false);
    return () => es.close();
  }, [qc, session.accessToken]);

  const projectsQ = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiRequest<{ items: ProjectItem[] }>('/projects'),
  });

  const activeProjectId = selectedProjectId || projectsQ.data?.items[0]?.id || null;

  const projectDetailQ = useQuery({
    queryKey: ['project-detail', activeProjectId],
    enabled: activeTab === 'projects' && Boolean(activeProjectId),
    queryFn: () => apiRequest<{ project: ProjectItem; milestones: MilestoneItem[] }>(`/projects/${activeProjectId}`),
  });

  const tasksQ = useQuery({
    queryKey: ['tasks'],
    queryFn: () => apiRequest<{ items: TaskItem[] }>('/tasks'),
  });

  const analyticsQ = useQuery({
    queryKey: ['analytics'],
    enabled: activeTab === 'overview',
    queryFn: () => apiRequest<AnalyticsSummary>('/analytics/summary'),
  });

  const workflowsQ = useQuery({
    queryKey: ['workflows'],
    enabled: activeTab === 'workflows',
    queryFn: () => apiRequest<{ items: WorkflowRule[] }>('/workflows'),
  });

  const notificationsQ = useQuery({
    queryKey: ['notifications'],
    queryFn: () =>
      apiRequest<{ items: Array<{ id: string; title: string; message: string; is_read: boolean; created_at: string }> }>(
        '/notifications',
      ),
  });

  const activityQ = useQuery({
    queryKey: ['activity'],
    enabled: activeTab === 'overview',
    queryFn: () =>
      apiRequest<{ items: Array<{ id: string; summary: string; event_type: string; created_at: string }> }>('/activity'),
  });

  const membersQ = useQuery({
    queryKey: ['members'],
    enabled: activeTab === 'team',
    queryFn: () =>
      apiRequest<{ items: Array<{ id: string; full_name: string; email: string; role: OrgRole; status: string }> }>(
        '/members',
      ),
  });

  const teamsQ = useQuery({
    queryKey: ['teams'],
    enabled: activeTab === 'team',
    queryFn: () =>
      apiRequest<{ items: Array<{ id: string; name: string; description: string; member_count: number }> }>('/teams'),
  });

  const invitationsQ = useQuery({
    queryKey: ['invitations'],
    enabled: activeTab === 'team',
    queryFn: () =>
      apiRequest<{ items: Array<{ id: string; email: string; role: string; accepted_at: string | null }> }>(
        '/invitations',
      ),
  });

  const auditQ = useQuery({
    queryKey: ['audit-logs'],
    enabled: canViewAudit && activeTab === 'audit',
    queryFn: () =>
      apiRequest<{ items: Array<{ id: string; action: string; resource_type: string; request_id: string; actor_email?: string; created_at: string }> }>(
        '/audit-logs',
      ),
  });

  const jobsQ = useQuery({
    queryKey: ['jobs'],
    enabled: canViewAudit && activeTab === 'audit',
    queryFn: () =>
      apiRequest<{ items: Array<{ id: string; job_name: string; idempotency_key: string; status: string; attempts: number }> }>(
        '/jobs',
      ),
  });

  const orgsQ = useQuery({
    queryKey: ['organizations'],
    enabled: session.user.isPlatformAdmin && activeTab === 'audit',
    queryFn: () =>
      apiRequest<{ items: Array<{ id: string; name: string; slug: string; plan: string; member_count: number }> }>(
        '/organizations',
      ),
  });

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  const createProject = useMutation({
    mutationFn: () =>
      apiRequest('/projects', {
        method: 'POST',
        body: JSON.stringify({ name: newProjectName, key: newProjectKey.toUpperCase() }),
      }),
    onSuccess: () => {
      setNewProjectName('');
      setNewProjectKey('');
      showToast('Project created in PostgreSQL');
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Failed to create project'),
  });

  const createMilestone = useMutation({
    mutationFn: () =>
      apiRequest(`/projects/${activeProjectId}/milestones`, {
        method: 'POST',
        body: JSON.stringify({ title: newMilestoneTitle }),
      }),
    onSuccess: () => {
      setNewMilestoneTitle('');
      showToast('Milestone added to project');
      void qc.invalidateQueries({ queryKey: ['project-detail', activeProjectId] });
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Failed to add milestone'),
  });

  const createTask = useMutation({
    mutationFn: () =>
      apiRequest('/tasks', {
        method: 'POST',
        body: JSON.stringify({
          projectId: newTaskProjectId || projectsQ.data?.items[0]?.id,
          title: newTaskTitle,
          priority: newTaskPriority,
        }),
      }),
    onSuccess: () => {
      setNewTaskTitle('');
      showToast('Task created (v1) with activity event');
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
      void qc.invalidateQueries({ queryKey: ['activity'] });
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Failed to create task'),
  });

  const quickStatusMove = useMutation({
    mutationFn: (args: { id: string; expectedVersion: number; status: string }) =>
      apiRequest(`/tasks/${args.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ expectedVersion: args.expectedVersion, status: args.status }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: ['workflows'] });
      void qc.invalidateQueries({ queryKey: ['activity'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Conflict updating task');
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  const createRule = useMutation({
    mutationFn: () =>
      apiRequest('/workflows', {
        method: 'POST',
        body: JSON.stringify({
          name: newRuleName,
          triggerEvent: 'task.status_changed',
          toStatus: newRuleStatus,
          actionType: 'send_notification',
        }),
      }),
    onSuccess: () => {
      setNewRuleName('');
      showToast('Workflow automation rule saved');
      void qc.invalidateQueries({ queryKey: ['workflows'] });
    },
  });

  const toggleRule = useMutation({
    mutationFn: (id: string) => apiRequest(`/workflows/${id}/toggle`, { method: 'PATCH' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['workflows'] }),
  });

  const testIdempotencyJob = useMutation({
    mutationFn: () =>
      apiRequest('/jobs/test-idempotency', {
        method: 'POST',
        body: JSON.stringify({ idempotencyKey: 'ui-retry-demo-key', simulateTransientFailOnce: true }),
      }),
    onSuccess: () => {
      showToast('Executed retry-safe job with idempotency key "ui-retry-demo-key"');
      setTimeout(() => {
        void qc.invalidateQueries({ queryKey: ['notifications'] });
        void qc.invalidateQueries({ queryKey: ['jobs'] });
      }, 400);
    },
  });

  const sendInvite = useMutation({
    mutationFn: () =>
      apiRequest('/invitations', {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
      }),
    onSuccess: () => {
      setInviteEmail('');
      showToast('Invitation queued & logged in audit trail');
      void qc.invalidateQueries({ queryKey: ['invitations'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Invite failed'),
  });

  const createTeam = useMutation({
    mutationFn: () =>
      apiRequest('/teams', {
        method: 'POST',
        body: JSON.stringify({ name: newTeamName }),
      }),
    onSuccess: () => {
      setNewTeamName('');
      showToast('Team created and logged in audit trail');
      void qc.invalidateQueries({ queryKey: ['teams'] });
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Team creation failed'),
  });

  const updateMemberRole = useMutation({
    mutationFn: (args: { userId: string; nextRole: OrgRole }) =>
      apiRequest(`/members/${args.userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role: args.nextRole }),
      }),
    onSuccess: () => {
      showToast('Member role updated');
      void qc.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Role update failed'),
  });

  const markNotifRead = useMutation({
    mutationFn: (id: string) => apiRequest(`/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const unreadCount = useMemo(
    () => (notificationsQ.data?.items ?? []).filter((n) => !n.is_read).length,
    [notificationsQ.data],
  );

  async function handleSignOut() {
    try {
      await apiRequest('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: session.refreshToken }),
        skipRefresh: true,
      });
    } catch {
      // Ignore network errors on logout
    }
    saveSession(null);
    qc.clear();
    onLogout();
    router.push('/');
  }

  const navItems: Array<{ key: TabKey; href: string; label: string; icon: typeof LayoutDashboard; visible: boolean }> = [
    { key: 'overview', href: '/', label: 'Overview & Analytics', icon: LayoutDashboard, visible: true },
    { key: 'projects', href: '/projects', label: 'Projects & Milestones', icon: FolderKanban, visible: true },
    { key: 'tasks', href: '/tasks', label: 'Tasks & Concurrency', icon: ClipboardList, visible: true },
    { key: 'workflows', href: '/workflows', label: 'Workflow Automation', icon: Workflow, visible: true },
    { key: 'team', href: '/team', label: 'Team & Invitations', icon: Users, visible: true },
    { key: 'audit', href: '/audit', label: 'Audit Logs & Jobs', icon: ShieldCheck, visible: canViewAudit },
  ];

  const stats = analyticsQ.data?.analytics;

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside className="w-64 bg-slate-950 text-slate-200 hidden md:flex flex-col justify-between p-4 shrink-0">
        <div>
          <div className="flex items-center gap-2.5 px-2 py-2 mb-6">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white font-bold flex items-center justify-center">
              W
            </div>
            <div>
              <p className="text-sm font-bold text-white leading-tight">WorkSphere</p>
              <p className="text-[11px] text-indigo-300 truncate max-w-[155px]">{session.organization.name}</p>
            </div>
          </div>

          <nav aria-label="Primary" className="space-y-1">
            {navItems
              .filter((n) => n.visible)
              .map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.key;
                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    onClick={() => setActiveTab(item.key)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition ${
                      active ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </Link>
                );
              })}
          </nav>
        </div>

        <div className="border-t border-white/10 pt-4 space-y-3">
          <div className="px-2">
            <p className="text-xs font-semibold text-white truncate">{session.user.fullName}</p>
            <p className="text-[11px] text-slate-400 uppercase tracking-wider mt-0.5">
              Role: {role.replace('_', ' ')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-white/10 transition"
          >
            <LogOut className="w-4 h-4" />
            Sign Out & Revoke Token
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 text-xs font-semibold">
              <Building className="w-3.5 h-3.5" />
              {session.organization.name} ({session.organization.plan})
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
                sseConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${sseConnected ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
              {sseConnected ? 'Live SSE Connected' : 'Connecting SSE'}
            </span>
            {isAuditor && (
              <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 text-xs font-semibold">
                Read-Only Auditor Mode
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <div className="flex md:hidden gap-1">
              {navItems
                .filter((n) => n.visible)
                .map((item) => (
                  <Link
                    key={item.key}
                    href={item.href}
                    onClick={() => setActiveTab(item.key)}
                    className={`px-2 py-1 rounded text-xs font-medium ${
                      activeTab === item.key ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {item.label.split(' ')[0]}
                  </Link>
                ))}
            </div>
            <Link
              href="/workflows"
              onClick={() => setActiveTab('workflows')}
              className="relative p-2 rounded-lg hover:bg-slate-100 text-slate-600"
              aria-label="Notifications"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </Link>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="md:hidden px-2.5 py-1.5 rounded-lg bg-slate-100 text-xs font-semibold"
            >
              Sign Out
            </button>
          </div>
        </header>

        {toast && (
          <div className="mx-6 mt-4 p-3 rounded-xl bg-slate-900 text-white text-xs font-medium flex items-center justify-between shadow-lg">
            <span>{toast}</span>
            <button type="button" onClick={() => setToast(null)} className="text-slate-400 hover:text-white ml-4">
              Dismiss
            </button>
          </div>
        )}

        <main className="p-6 space-y-6 flex-1 overflow-y-auto">
          {activeTab === 'overview' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs">
                  <p className="text-xs font-semibold text-slate-500 uppercase">Delivery Health Score</p>
                  <p className="text-3xl font-bold text-indigo-600 mt-1">{stats?.health_score ?? '--'}%</p>
                  <p className="text-[11px] text-slate-400 mt-1">Source: {analyticsQ.data?.source ?? 'loading'}</p>
                </div>
                <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs">
                  <p className="text-xs font-semibold text-slate-500 uppercase">Completion Rate</p>
                  <p className="text-3xl font-bold text-emerald-600 mt-1">{stats?.completion_rate_pct ?? 0}%</p>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {stats?.completed_tasks ?? 0} of {stats?.total_tasks ?? 0} tasks done
                  </p>
                </div>
                <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs">
                  <p className="text-xs font-semibold text-slate-500 uppercase">Overdue / Blocked</p>
                  <p className="text-3xl font-bold text-amber-600 mt-1">
                    {stats?.overdue_tasks ?? 0} / {stats?.blocked_tasks ?? 0}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-1">Flagged by streaming engine</p>
                </div>
                <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs">
                  <p className="text-xs font-semibold text-slate-500 uppercase">Avg Cycle Time</p>
                  <p className="text-3xl font-bold text-slate-900 mt-1">{stats?.avg_cycle_time_hours ?? 0}h</p>
                  <p className="text-[11px] text-slate-400 mt-1">Created to completed</p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-base font-bold">Tenant Projects ({projectsQ.data?.items.length ?? 0})</h2>
                    <Link
                      href="/projects"
                      onClick={() => setActiveTab('projects')}
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                    >
                      Manage All
                    </Link>
                  </div>
                  <div className="space-y-3">
                    {(projectsQ.data?.items ?? []).map((p) => (
                      <div key={p.id} className="p-4 rounded-xl border border-slate-200 hover:border-indigo-200 transition">
                        <div className="flex items-center justify-between">
                          <div>
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 mr-2">
                              {p.key}
                            </span>
                            <span className="font-semibold text-sm">{p.name}</span>
                          </div>
                          <span className="text-xs font-medium capitalize px-2.5 py-0.5 rounded-full bg-slate-100">
                            {p.status.replace('_', ' ')}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1.5">{p.description}</p>
                        <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500">
                          <span>Owner: {p.owner_name ?? 'Assigned'}</span>
                          <span>
                            {p.done_count}/{p.task_count} tasks completed
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5">
                  <h2 className="text-base font-bold mb-4 flex items-center gap-2">
                    <Activity className="w-4 h-4 text-indigo-600" />
                    Recent Activity Timeline
                  </h2>
                  <ul className="space-y-3 max-h-96 overflow-y-auto pr-1">
                    {(activityQ.data?.items ?? []).slice(0, 10).map((ev) => (
                      <li key={ev.id} className="text-xs border-l-2 border-indigo-200 pl-3 py-0.5">
                        <p className="font-medium text-slate-800">{ev.summary}</p>
                        <p className="text-[11px] text-slate-400">
                          {ev.event_type} · {new Date(ev.created_at).toLocaleString()}
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            </>
          )}

          {activeTab === 'projects' && (
            <div className="space-y-6">
              {canManageProjects && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newProjectName && newProjectKey) createProject.mutate();
                  }}
                  className="bg-white p-5 rounded-2xl border border-slate-200 flex flex-wrap gap-3 items-end"
                >
                  <div className="flex-1 min-w-[200px]">
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Project Name</label>
                    <input
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder="Zero-Downtime Billing Migration"
                      className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div className="w-36">
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Key (Uppercase)</label>
                    <input
                      value={newProjectKey}
                      onChange={(e) => setNewProjectKey(e.target.value.toUpperCase())}
                      placeholder="BILL"
                      maxLength={10}
                      className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 uppercase"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={createProject.isPending}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" /> Create Project
                  </button>
                </form>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(projectsQ.data?.items ?? []).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedProjectId(p.id)}
                    className={`text-left bg-white p-5 rounded-2xl border transition ${
                      activeProjectId === p.id ? 'border-indigo-500 ring-2 ring-indigo-100' : 'border-slate-200 hover:border-indigo-200'
                    }`}
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <span className="text-xs font-bold text-indigo-600">{p.key}</span>
                        <h3 className="text-base font-bold">{p.name}</h3>
                      </div>
                      <span className="text-xs px-2.5 py-1 rounded-full bg-slate-100 capitalize">{p.status}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-2">{p.description || 'Active workspace initiative.'}</p>
                    <div className="mt-4 pt-3 border-t border-slate-100 flex justify-between text-xs text-slate-600">
                      <span>Tasks: {p.task_count}</span>
                      <span>Done: {p.done_count}</span>
                    </div>
                  </button>
                ))}
              </div>

              {activeProjectId && (
                <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold flex items-center gap-2">
                      <Flag className="w-4 h-4 text-indigo-600" />
                      Milestones for {projectDetailQ.data?.project.name ?? 'Selected Project'}
                    </h3>
                  </div>
                  {canManageProjects && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (newMilestoneTitle.trim()) createMilestone.mutate();
                      }}
                      className="flex gap-2"
                    >
                      <input
                        value={newMilestoneTitle}
                        onChange={(e) => setNewMilestoneTitle(e.target.value)}
                        placeholder="Add milestone (e.g. Phase 3: Production Cutover)"
                        className="flex-1 text-sm border border-slate-200 rounded-lg px-3 py-2"
                      />
                      <button
                        type="submit"
                        disabled={createMilestone.isPending}
                        className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                      >
                        Add Milestone
                      </button>
                    </form>
                  )}
                  <ul className="space-y-2">
                    {(projectDetailQ.data?.milestones ?? []).length === 0 ? (
                      <li className="text-xs text-slate-400">No milestones created yet for this project.</li>
                    ) : (
                      (projectDetailQ.data?.milestones ?? []).map((ms) => (
                        <li key={ms.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex justify-between text-xs">
                          <div>
                            <p className="font-semibold text-slate-800">{ms.title}</p>
                            {ms.description && <p className="text-slate-500 mt-0.5">{ms.description}</p>}
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-semibold h-fit capitalize">
                            {ms.status}
                          </span>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}

          {activeTab === 'tasks' && (
            <div className="space-y-6">
              {!isAuditor && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newTaskTitle.trim()) createTask.mutate();
                  }}
                  className="bg-white p-5 rounded-2xl border border-slate-200 flex flex-wrap gap-3 items-end"
                >
                  <div className="w-52">
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Project</label>
                    <select
                      value={newTaskProjectId || projectsQ.data?.items[0]?.id || ''}
                      onChange={(e) => setNewTaskProjectId(e.target.value)}
                      className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white"
                    >
                      {(projectsQ.data?.items ?? []).map((p) => (
                        <option key={p.id} value={p.id}>
                          [{p.key}] {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex-1 min-w-[220px]">
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Task Title</label>
                    <input
                      value={newTaskTitle}
                      onChange={(e) => setNewTaskTitle(e.target.value)}
                      placeholder="Implement webhook dead-letter replay"
                      className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div className="w-36">
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Priority</label>
                    <select
                      value={newTaskPriority}
                      onChange={(e) => setNewTaskPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
                      className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={createTask.isPending}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" /> Add Task
                  </button>
                </form>
              )}

              <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                    <tr>
                      <th className="px-4 py-3">Task</th>
                      <th className="px-4 py-3">Project</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Priority</th>
                      <th className="px-4 py-3">Version</th>
                      <th className="px-4 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(tasksQ.data?.items ?? []).map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setSelectedTaskId(t.id)}
                            className="font-semibold text-slate-900 hover:text-indigo-600 text-left"
                          >
                            {t.title}
                          </button>
                          <p className="text-[11px] text-slate-400">
                            {t.comment_count} comments · {t.attachment_count} files
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-indigo-700">{t.project_key}</td>
                        <td className="px-4 py-3">
                          <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${STATUS_STYLE[t.status] ?? ''}`}>
                            {t.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs capitalize">{t.priority}</td>
                        <td className="px-4 py-3 text-xs font-mono text-slate-600">v{t.version}</td>
                        <td className="px-4 py-3 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedTaskId(t.id)}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-100"
                          >
                            Inspect
                          </button>
                          {!isAuditor && t.status !== 'done' && (
                            <button
                              type="button"
                              onClick={() =>
                                quickStatusMove.mutate({ id: t.id, expectedVersion: t.version, status: 'done' })
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-semibold hover:bg-emerald-100 flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> Complete
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'workflows' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 space-y-4">
                {canManageProjects && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (newRuleName.trim()) createRule.mutate();
                    }}
                    className="bg-white p-5 rounded-2xl border border-slate-200 flex flex-wrap gap-3 items-end"
                  >
                    <div className="flex-1 min-w-[200px]">
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Rule Name</label>
                      <input
                        value={newRuleName}
                        onChange={(e) => setNewRuleName(e.target.value)}
                        placeholder="Alert owner when task moves to Blocked"
                        className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">When Status Becomes</label>
                      <select
                        value={newRuleStatus}
                        onChange={(e) => setNewRuleStatus(e.target.value as 'blocked' | 'in_review' | 'done')}
                        className="text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white"
                      >
                        <option value="blocked">Blocked</option>
                        <option value="in_review">In Review</option>
                        <option value="done">Done</option>
                      </select>
                    </div>
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold"
                    >
                      Add Rule
                    </button>
                  </form>
                )}

                <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold">Active Workflow Automation Rules</h2>
                    {canManageProjects && (
                      <button
                        type="button"
                        onClick={() => testIdempotencyJob.mutate()}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Test Retry-Safe Job
                      </button>
                    )}
                  </div>
                  {(workflowsQ.data?.items ?? []).map((rule) => (
                    <div key={rule.id} className="p-4 rounded-xl border border-slate-200 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold">{rule.name}</p>
                        <p className="text-xs text-slate-500">
                          Trigger: {rule.trigger_event} (status={rule.condition_json?.to_status ?? 'any'}) · Executed{' '}
                          {rule.execution_count}x
                        </p>
                      </div>
                      {canManageProjects && (
                        <button
                          type="button"
                          onClick={() => toggleRule.mutate(rule.id)}
                          className={`px-3 py-1 rounded-full text-xs font-semibold ${
                            rule.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {rule.is_active ? 'Active' : 'Paused'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-5 bg-white p-5 rounded-2xl border border-slate-200">
                <h2 className="text-base font-bold mb-3">Idempotent Notifications ({notificationsQ.data?.items.length ?? 0})</h2>
                <div className="space-y-2.5 max-h-[480px] overflow-y-auto">
                  {(notificationsQ.data?.items ?? []).map((n) => (
                    <div
                      key={n.id}
                      className={`p-3 rounded-xl border text-xs ${
                        n.is_read ? 'bg-slate-50 border-slate-200' : 'bg-indigo-50/70 border-indigo-200'
                      }`}
                    >
                      <div className="flex justify-between items-start gap-2">
                        <p className="font-bold text-slate-900">{n.title}</p>
                        {!n.is_read && (
                          <button
                            type="button"
                            onClick={() => markNotifRead.mutate(n.id)}
                            className="text-[11px] font-semibold text-indigo-600 shrink-0"
                          >
                            Mark read
                          </button>
                        )}
                      </div>
                      <p className="text-slate-600 mt-1">{n.message}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'team' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 space-y-6">
                <div className="bg-white p-5 rounded-2xl border border-slate-200">
                  <h2 className="text-base font-bold mb-4">Organization Members</h2>
                  <div className="space-y-2.5">
                    {(membersQ.data?.items ?? []).map((m) => (
                      <div key={m.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold">{m.full_name}</p>
                          <p className="text-xs text-slate-500">{m.email}</p>
                        </div>
                        {isOrgOwner && m.role !== 'platform_admin' && m.id !== session.user.id ? (
                          <select
                            aria-label={`Role for ${m.full_name}`}
                            value={m.role}
                            onChange={(e) => updateMemberRole.mutate({ userId: m.id, nextRole: e.target.value as OrgRole })}
                            className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200"
                          >
                            <option value="org_owner">org_owner</option>
                            <option value="project_manager">project_manager</option>
                            <option value="team_member">team_member</option>
                            <option value="auditor">auditor</option>
                          </select>
                        ) : (
                          <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 uppercase">
                            {m.role.replace('_', ' ')}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3">
                  <h2 className="text-base font-bold">Teams ({teamsQ.data?.items.length ?? 0})</h2>
                  {canManageProjects && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (newTeamName.trim()) createTeam.mutate();
                      }}
                      className="flex gap-2"
                    >
                      <input
                        value={newTeamName}
                        onChange={(e) => setNewTeamName(e.target.value)}
                        placeholder="New team name (e.g. Security Engineering)"
                        className="flex-1 text-sm border border-slate-200 rounded-lg px-3 py-2"
                      />
                      <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                        Create Team
                      </button>
                    </form>
                  )}
                  <div className="space-y-2">
                    {(teamsQ.data?.items ?? []).map((team) => (
                      <div key={team.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex justify-between text-xs">
                        <div>
                          <p className="font-bold text-slate-800">{team.name}</p>
                          <p className="text-slate-500">{team.description || 'Functional delivery squad'}</p>
                        </div>
                        <span className="font-semibold text-slate-600">{team.member_count} members</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5 space-y-4">
                {canManageProjects && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (inviteEmail.trim()) sendInvite.mutate();
                    }}
                    className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3"
                  >
                    <h2 className="text-base font-bold">Invite User to Tenant</h2>
                    <input
                      type="email"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="colleague@acme.io"
                      className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2"
                    />
                    <select
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as 'team_member' | 'project_manager' | 'auditor')}
                      className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white"
                    >
                      <option value="team_member">Team Member</option>
                      <option value="project_manager">Project Manager</option>
                      <option value="auditor">Auditor</option>
                    </select>
                    <button
                      type="submit"
                      className="w-full py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold"
                    >
                      Send Sandbox Email Invite
                    </button>
                  </form>
                )}

                <div className="bg-white p-5 rounded-2xl border border-slate-200">
                  <h3 className="text-sm font-bold mb-2">Recent Invitations</h3>
                  <ul className="space-y-2 text-xs">
                    {(invitationsQ.data?.items ?? []).map((inv) => (
                      <li key={inv.id} className="flex justify-between p-2 rounded bg-slate-50">
                        <span>{inv.email}</span>
                        <span className="font-semibold text-slate-600">{inv.role}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'audit' && canViewAudit && (
            <div className="space-y-6">
              {session.user.isPlatformAdmin && (
                <div className="bg-white p-5 rounded-2xl border border-slate-200">
                  <h2 className="text-base font-bold mb-3">Platform Admin: All Tenant Organizations</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(orgsQ.data?.items ?? []).map((org) => (
                      <div key={org.id} className="p-3.5 rounded-xl border border-slate-200 flex justify-between">
                        <div>
                          <p className="font-bold text-sm">{org.name}</p>
                          <p className="text-xs text-slate-500">Slug: {org.slug}</p>
                        </div>
                        <span className="text-xs font-semibold px-2.5 py-1 rounded bg-indigo-50 text-indigo-700 h-fit">
                          {org.plan} · {org.member_count} members
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="bg-white p-5 rounded-2xl border border-slate-200">
                <h2 className="text-base font-bold mb-3">Immutable Compliance Audit Logs</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                      <tr>
                        <th className="px-3 py-2">Action</th>
                        <th className="px-3 py-2">Resource</th>
                        <th className="px-3 py-2">Actor</th>
                        <th className="px-3 py-2">Request ID</th>
                        <th className="px-3 py-2">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(auditQ.data?.items ?? []).map((row) => (
                        <tr key={row.id}>
                          <td className="px-3 py-2 font-semibold">{row.action}</td>
                          <td className="px-3 py-2">{row.resource_type}</td>
                          <td className="px-3 py-2">{row.actor_email ?? 'system'}</td>
                          <td className="px-3 py-2 font-mono text-slate-500">{row.request_id}</td>
                          <td className="px-3 py-2">{new Date(row.created_at).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white p-5 rounded-2xl border border-slate-200">
                <h2 className="text-base font-bold mb-3">Background Job Executions & Dead-Letter Queue</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                      <tr>
                        <th className="px-3 py-2">Job</th>
                        <th className="px-3 py-2">Idempotency Key</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Attempts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(jobsQ.data?.items ?? []).map((job) => (
                        <tr key={job.id}>
                          <td className="px-3 py-2 font-semibold">{job.job_name}</td>
                          <td className="px-3 py-2 font-mono">{job.idempotency_key}</td>
                          <td className="px-3 py-2 font-semibold">{job.status}</td>
                          <td className="px-3 py-2">{job.attempts}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {selectedTaskId && (
        <TaskDrawer
          taskId={selectedTaskId}
          role={role}
          onClose={() => setSelectedTaskId(null)}
        />
      )}
    </div>
  );
}
