"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
} from "@/lib/modules/task";
import type { TaskPhase } from "./task-kanban";
import { PhaseFormsFiller, type PhaseFormSummary } from "./phase-forms-filler";
import {
  createTaskAction,
  deleteTaskAction,
  updateTaskAction,
} from "@/lib/modules/task/actions";
import {
  RECURRENCE_FREQ_LABELS,
  RECURRENCE_FREQS,
  WEEKDAY_LABELS,
  parseRecurrenceRule,
  type RecurrenceFreq,
  type RecurrenceRule,
} from "@/lib/modules/task/recurrence";

export type MemberOption = { id: string; name: string | null; email: string };

export type TaskDetail = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  phaseId?: string;
  priority: string | null;
  assigneeId: string | null;
  startDate?: string | Date | null;
  dueDate?: string | Date | null;
  isMilestone?: boolean;
  recurrence?: unknown;
  subtasks?: { id: string; title: string; status: string; phaseId?: string }[];
};

/** yyyy-MM-dd para o <input type="date"> a partir de string ISO ou Date. */
function toDateInputValue(value: string | Date | null | undefined): string {
  if (!value) return "";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

export function TaskDialog({
  orgSlug,
  workflowId,
  task,
  phases,
  members,
  canAssign,
  onClose,
  onSaved,
  showDetailLink,
}: {
  orgSlug: string;
  workflowId: string;
  task: TaskDetail | null;
  phases: TaskPhase[];
  members: MemberOption[];
  canAssign: boolean;
  onClose: () => void;
  onSaved: () => void;
  showDetailLink?: boolean;
}) {
  const isEdit = !!task;
  // Depois de criar, se a fase tem formulários, o diálogo fica aberto para preenchê-los.
  const [created, setCreated] = useState<{ id: string; phaseName: string; forms: PhaseFormSummary[] } | null>(null);
  const [title, setTitle] = useState(task?.title ?? "");
  const [description, setDescription] = useState(task?.description ?? "");
  const [phaseId, setPhaseId] = useState(task?.phaseId ?? phases[0]?.id ?? "");
  const [priority, setPriority] = useState(task?.priority ?? "");
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? "");
  const [startDate, setStartDate] = useState(toDateInputValue(task?.startDate));
  const [dueDate, setDueDate] = useState(toDateInputValue(task?.dueDate));
  const [isMilestone, setIsMilestone] = useState(task?.isMilestone ?? false);
  // Fase 7: recorrência. Dia da semana/mês assume a data de entrega quando não há regra.
  const initialRule: RecurrenceRule | null = parseRecurrenceRule(task?.recurrence);
  const initialDue = task?.dueDate ? new Date(task.dueDate) : null;
  const [recurrenceFreq, setRecurrenceFreq] = useState<RecurrenceFreq | "">(initialRule?.freq ?? "");
  const [recurrenceWeekday, setRecurrenceWeekday] = useState<number>(
    initialRule?.weekday ?? initialDue?.getUTCDay() ?? 1,
  );
  const [recurrenceMonthDay, setRecurrenceMonthDay] = useState<number>(
    initialRule?.monthDay ?? initialDue?.getUTCDate() ?? 1,
  );
  const [recurrencePaused, setRecurrencePaused] = useState(initialRule?.paused ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newSubtask, setNewSubtask] = useState("");

  function buildRecurrence(): RecurrenceRule | null {
    if (!recurrenceFreq) return null;
    const rule: RecurrenceRule = { freq: recurrenceFreq };
    if (recurrenceFreq === "WEEKLY") rule.weekday = recurrenceWeekday;
    if (recurrenceFreq === "MONTHLY") rule.monthDay = recurrenceMonthDay;
    if (isEdit && recurrencePaused) rule.paused = true;
    return rule;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setError(null);

    const recurrence = buildRecurrence();
    const result = isEdit
      ? await updateTaskAction({
          id: task!.id,
          title: title.trim(),
          description: description.trim() || null,
          phaseId,
          priority: priority || null,
          startDate: startDate ? new Date(startDate).toISOString() : null,
          dueDate: dueDate ? new Date(dueDate).toISOString() : null,
          isMilestone,
          recurrence,
          ...(canAssign && { assigneeId: assigneeId || null }),
        })
      : await createTaskAction({
          workflowId,
          title: title.trim(),
          description: description.trim() || undefined,
          phaseId: phaseId || undefined,
          priority: priority || undefined,
          startDate: startDate ? new Date(startDate).toISOString() : undefined,
          dueDate: dueDate ? new Date(dueDate).toISOString() : undefined,
          isMilestone,
          ...(recurrence && { recurrence }),
          ...(canAssign && assigneeId && { assigneeId }),
        });

    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (!isEdit) {
      const createdTask = result.data as { id: string; phaseId: string };
      const phase = phases.find((p) => p.id === createdTask.phaseId);
      if (phase?.forms && phase.forms.length > 0) {
        setCreated({ id: createdTask.id, phaseName: phase.name, forms: phase.forms });
        return;
      }
    }
    onSaved();
  }

  async function addSubtask() {
    if (!newSubtask.trim() || !task) return;
    const result = await createTaskAction({
      workflowId,
      parentTaskId: task.id,
      title: newSubtask.trim(),
    });
    if (result.ok) {
      setNewSubtask("");
      onSaved();
    } else {
      setError(result.error);
    }
  }

  async function removeSubtask(id: string) {
    const result = await deleteTaskAction(id);
    if (result.ok) onSaved();
    else setError(result.error);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/65 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-lg bg-card p-5 shadow-dialog max-h-[90dvh] overflow-y-auto trilheo-dialog motion-safe:animate-surface-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between">
          <h3 className="font-semibold">{isEdit ? "Editar task" : "Nova task"}</h3>
          {isEdit && showDetailLink && (
            <Link
              href={`/${orgSlug}/workflows/${workflowId}/task/${task!.id}`}
              className="text-xs text-primary hover:underline"
            >
              Ver detalhes & comentários ↗
            </Link>
          )}
        </div>

        {error && (
          <p role="alert" className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}

        {created ? (
          <div className="space-y-4">
            <p className="text-sm">
              Tarefa criada na fase <strong>{created.phaseName}</strong>. Preencha os formulários desta fase.
            </p>
            <PhaseFormsFiller taskId={created.id} forms={created.forms} defaultOpen />
            <div className="flex justify-end pt-2">
              <Button type="button" onClick={onSaved}>
                Concluir
              </Button>
            </div>
          </div>
        ) : (
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="task-title">Título</Label>
            <Input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
          </div>
          <div className="space-y-2">
            <Label htmlFor="task-desc">Descrição</Label>
            <Textarea
              id="task-desc"
              value={description ?? ""}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="task-phase">Fase</Label>
              <Select id="task-phase" value={phaseId} onChange={(e) => setPhaseId(e.target.value)}>
                {phases.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="task-priority">Prioridade</Label>
              <Select id="task-priority" value={priority ?? ""} onChange={(e) => setPriority(e.target.value)}>
                <option value="">Sem prioridade</option>
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {TASK_PRIORITY_LABELS[p]}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="task-start">Data início</Label>
              <Input
                id="task-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="task-due">Data fim</Label>
              <Input id="task-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-2 rounded-md border border-dashed border-border p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="task-repeat">Repetir</Label>
                <Select
                  id="task-repeat"
                  value={recurrenceFreq}
                  onChange={(e) => {
                    const freq = e.target.value as RecurrenceFreq | "";
                    setRecurrenceFreq(freq);
                    // Ao escolher a frequência, o dia assume a data de entrega (se houver).
                    const due = dueDate ? new Date(dueDate) : null;
                    if (due && !Number.isNaN(due.getTime())) {
                      setRecurrenceWeekday(due.getUTCDay());
                      setRecurrenceMonthDay(due.getUTCDate());
                    }
                  }}
                >
                  <option value="">Não repetir</option>
                  {RECURRENCE_FREQS.map((f) => (
                    <option key={f} value={f}>
                      {RECURRENCE_FREQ_LABELS[f]}
                    </option>
                  ))}
                </Select>
              </div>
              {recurrenceFreq === "WEEKLY" && (
                <div className="space-y-2">
                  <Label htmlFor="task-weekday">Dia da semana</Label>
                  <Select
                    id="task-weekday"
                    value={String(recurrenceWeekday)}
                    onChange={(e) => setRecurrenceWeekday(Number(e.target.value))}
                  >
                    {WEEKDAY_LABELS.map((label, i) => (
                      <option key={label} value={i}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {recurrenceFreq === "MONTHLY" && (
                <div className="space-y-2">
                  <Label htmlFor="task-monthday">Dia do mês</Label>
                  <Input
                    id="task-monthday"
                    type="number"
                    min={1}
                    max={31}
                    value={recurrenceMonthDay}
                    onChange={(e) => setRecurrenceMonthDay(Math.min(31, Math.max(1, Number(e.target.value) || 1)))}
                  />
                </div>
              )}
            </div>
            {recurrenceFreq && (
              <p className="text-xs text-muted-foreground">
                Ao concluir esta tarefa, a próxima ocorrência é criada com a mesma atribuição.
                {recurrenceFreq === "MONTHLY" && " Em meses mais curtos, usa o último dia do mês."}
              </p>
            )}
            {isEdit && recurrenceFreq && (
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={recurrencePaused}
                  onChange={(e) => setRecurrencePaused(e.target.checked)}
                />
                Pausar recorrência
              </label>
            )}
          </div>
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={isMilestone}
              onChange={(e) => setIsMilestone(e.target.checked)}
            />
            Marco (Gantt)
          </label>
          <div className="space-y-2">
            <Label htmlFor="task-assignee">Responsável</Label>
            <Select
              id="task-assignee"
              value={assigneeId ?? ""}
              onChange={(e) => setAssigneeId(e.target.value)}
              disabled={!canAssign}
            >
              <option value="">Sem responsável</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name ?? m.email}
                </option>
              ))}
            </Select>
          </div>

          {isEdit && (
            <div className="space-y-2">
              <Label>Subtarefas</Label>
              <ul className="space-y-2">
                {task!.subtasks?.map((s) => (
                  <li key={s.id} className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                    <span className="flex-1">{s.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {phases.find((p) => p.id === s.phaseId)?.name ?? s.status}
                    </span>
                    <button
                      type="button"
                      className="text-xs text-destructive hover:underline"
                      onClick={() => removeSubtask(s.id)}
                    >
                      Excluir
                    </button>
                  </li>
                ))}
                {(!task!.subtasks || task!.subtasks.length === 0) && (
                  <li className="text-xs text-muted-foreground">Sem subtarefas.</li>
                )}
              </ul>
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
                <Input
                  placeholder="Nova subtarefa"
                  value={newSubtask}
                  onChange={(e) => setNewSubtask(e.target.value)}
                />
                <Button type="button" size="sm" variant="outline" onClick={addSubtask}>
                  Adicionar
                </Button>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "..." : "Salvar"}
            </Button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
