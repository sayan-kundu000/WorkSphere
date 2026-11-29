'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Clock, MessageSquare, Paperclip, Send, ShieldAlert, X } from 'lucide-react';
import { ApiClientError, apiRequest, type OrgRole } from '@/lib/api';

interface TaskDetailResponse {
  task: {
    id: string;
    title: string;
    description: string;
    status: string;
    priority: string;
    version: number;
    project_name: string;
    project_key: string;
    assignee_name?: string;
  };
  comments: Array<{ id: string; author_name: string; body: string; created_at: string }>;
  attachments: Array<{ id: string; file_name: string; mime_type: string; size_bytes: number; uploaded_by_name: string }>;
  activity: Array<{ id: string; event_type: string; summary: string; created_at: string; actor_name?: string }>;
  subtasks: Array<{ id: string; title: string; status: string; priority: string; version: number }>;
}

export function TaskDrawer({
  taskId,
  role,
  onClose,
}: {
  taskId: string;
  role: OrgRole;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [commentBody, setCommentBody] = useState('');
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const canMutate = role !== 'auditor';

  const { data, isLoading } = useQuery({
    queryKey: ['task-detail', taskId],
    queryFn: () => apiRequest<TaskDetailResponse>(`/tasks/${taskId}`),
  });

  const patchTask = useMutation({
    mutationFn: (payload: { expectedVersion: number; status?: string; priority?: string }) =>
      apiRequest(`/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    onSuccess: () => {
      setConflictBanner(null);
      void qc.invalidateQueries({ queryKey: ['task-detail', taskId] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
      void qc.invalidateQueries({ queryKey: ['activity'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.status === 409) {
        setConflictBanner(err.message);
        void qc.invalidateQueries({ queryKey: ['task-detail', taskId] });
      } else {
        setConflictBanner(err instanceof Error ? err.message : 'Update failed');
      }
    },
  });

  const addComment = useMutation({
    mutationFn: (body: string) =>
      apiRequest(`/tasks/${taskId}/comments`, { method: 'POST', body: JSON.stringify({ body }) }),
    onSuccess: () => {
      setCommentBody('');
      void qc.invalidateQueries({ queryKey: ['task-detail', taskId] });
      void qc.invalidateQueries({ queryKey: ['activity'] });
    },
  });

  const addMockAttachment = useMutation({
    mutationFn: () =>
      apiRequest(`/tasks/${taskId}/attachments`, {
        method: 'POST',
        body: JSON.stringify({
          fileName: `architecture-spec-v${data?.task.version ?? 1}.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: 245760,
        }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['task-detail', taskId] });
    },
  });

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-xs flex justify-end">
      <div className="w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <span className="text-xs font-semibold text-indigo-600 uppercase tracking-wider">
              {data?.task.project_key ?? 'TASK'} · Version v{data?.task.version ?? '-'}
            </span>
            <h3 className="text-lg font-bold text-slate-900">{data?.task.title ?? 'Loading task...'}</h3>
          </div>
          <button
            type="button"
            aria-label="Close task drawer"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-slate-200 text-slate-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {isLoading || !data ? (
            <p className="text-sm text-slate-500">Loading task details...</p>
          ) : (
            <>
              {conflictBanner && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2.5"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <p className="font-semibold">Optimistic Concurrency Guard Triggered (409 Conflict)</p>
                    <p className="mt-0.5">{conflictBanner}</p>
                  </div>
                </div>
              )}

              <p className="text-sm text-slate-600 leading-relaxed">
                {data.task.description || 'No description provided.'}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 uppercase mb-1">Status</label>
                  <select
                    aria-label="Task Status"
                    disabled={!canMutate || patchTask.isPending}
                    value={data.task.status}
                    onChange={(e) =>
                      patchTask.mutate({ expectedVersion: data.task.version, status: e.target.value })
                    }
                    className="w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white disabled:opacity-60"
                  >
                    <option value="todo">To Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="in_review">In Review</option>
                    <option value="blocked">Blocked</option>
                    <option value="done">Done</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 uppercase mb-1">Priority</label>
                  <select
                    aria-label="Task Priority"
                    disabled={!canMutate || patchTask.isPending}
                    value={data.task.priority}
                    onChange={(e) =>
                      patchTask.mutate({ expectedVersion: data.task.version, priority: e.target.value })
                    }
                    className="w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white disabled:opacity-60"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>

                <div className="flex flex-col justify-end">
                  <button
                    type="button"
                    disabled={!canMutate || patchTask.isPending}
                    onClick={() =>
                      patchTask.mutate({ expectedVersion: Math.max(1, data.task.version - 1), status: 'done' })
                    }
                    title="Intentionally sends a stale version if version > 1, or updates once first"
                    className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Test Stale 409 Guard
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5" /> Attachments ({data.attachments.length})
                  </h4>
                  {canMutate && (
                    <button
                      type="button"
                      onClick={() => addMockAttachment.mutate()}
                      className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                    >
                      + Attach Mock S3 File
                    </button>
                  )}
                </div>
                {data.attachments.length === 0 ? (
                  <p className="text-xs text-slate-400">No attachments yet.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {data.attachments.map((att) => (
                      <li
                        key={att.id}
                        className="text-xs px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between"
                      >
                        <span className="font-medium text-slate-700">{att.file_name}</span>
                        <span className="text-slate-400">{Math.round(att.size_bytes / 1024)} KB</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mb-2">
                  <MessageSquare className="w-3.5 h-3.5" /> Comments ({data.comments.length})
                </h4>
                <div className="space-y-2 mb-3">
                  {data.comments.map((c) => (
                    <div key={c.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                      <div className="flex justify-between mb-1">
                        <span className="font-semibold text-slate-800">{c.author_name}</span>
                        <span className="text-slate-400">{new Date(c.created_at).toLocaleString()}</span>
                      </div>
                      <p className="text-slate-700">{c.body}</p>
                    </div>
                  ))}
                </div>
                {canMutate && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (commentBody.trim()) addComment.mutate(commentBody.trim());
                    }}
                    className="flex gap-2"
                  >
                    <input
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      placeholder="Add a comment..."
                      className="flex-1 text-sm border border-slate-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      type="submit"
                      disabled={addComment.isPending}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1"
                    >
                      <Send className="w-3.5 h-3.5" /> Post
                    </button>
                  </form>
                )}
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mb-2">
                  <Clock className="w-3.5 h-3.5" /> Immutable Activity Timeline
                </h4>
                <ul className="space-y-2 border-l-2 border-indigo-100 pl-3">
                  {data.activity.map((ev) => (
                    <li key={ev.id} className="text-xs">
                      <p className="text-slate-800 font-medium">{ev.summary}</p>
                      <p className="text-[11px] text-slate-400">
                        {ev.event_type} · {new Date(ev.created_at).toLocaleString()}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
