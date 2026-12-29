"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SignaturePad } from "@/components/shared/signature-pad";
import { submitFormAction } from "@/lib/modules/forms/actions";
import { startCaseAction, submitCaseFormAction } from "@/lib/modules/workflow/actions";
import { FIELD_TYPE_LABELS, SUBMISSION_MAX_BYTES, type FieldType } from "@/lib/modules/forms/constants";
import { compressImageToDataUrl } from "@/lib/image-compress";
import {
  enqueueSubmission,
  listQueue,
  putQueued,
  removeFromQueue,
  type NewQueuedSubmission,
  type QueuedSubmission,
} from "@/lib/offline-form-queue";
import { flushPendingQueue } from "@/lib/offline-form-queue-flush";
import { sendQueuedItem, type QueueActions } from "@/lib/offline-form-queue-send";

export type FieldItem = {
  id: string;
  order: number;
  type: string;
  label: string;
  required: boolean;
  options: unknown;
};
type TemplateFull = {
  id: string;
  title: string;
  description: string | null;
  isActive: boolean;
  fields: FieldItem[];
};

function onLineNow(): boolean {
  return typeof navigator === "undefined" || navigator.onLine;
}

/** Ações reais de envio usadas pela fila (formulário avulso, caso existente e caso novo). */
const queueActions: QueueActions = {
  submitForm: submitFormAction,
  submitCaseForm: submitCaseFormAction,
  startCase: startCaseAction,
};

function queueLabel(item: QueuedSubmission): string {
  if (item.kind === "caseStage") return `${item.templateTitle} (caso)`;
  if (item.kind === "caseStart") return `${item.templateTitle} (novo caso)`;
  return item.templateTitle;
}

/**
 * Coleta mobile (Fase 7) — pensada como a "porta de entrada" do
 * app: tela única, controles grandes, funciona com ou sem conexão.
 * Sem rede (ou se o envio falhar no meio), a submissão inteira vai
 * para a fila local (`lib/offline-form-queue.ts`) e sincroniza
 * sozinha quando a conexão voltar — sem o usuário perder o que
 * coletou.
 */
/**
 * Modos de caso de workflow. Com a rede ativa, o envio vai para a ação de
 * workflow. Sem rede, entra na mesma fila offline dos formulários avulsos.
 */
export type CaseMode =
  | { kind: "start"; workflowId: string; backHref: string; onStarted: (taskId: string) => void }
  | { kind: "stage"; taskId: string; backHref: string; onSubmitted: () => void };

export function FillFormClient({
  orgSlug,
  template,
  caseMode,
  queueOwner,
}: {
  orgSlug: string;
  template: TemplateFull;
  caseMode?: CaseMode;
  /** Dono das coletas offline (organização + usuário). Evita enviar coletas de outra pessoa. */
  queueOwner: string;
}) {
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueuedSubmission[]>([]);
  const [isOnline, setIsOnline] = useState(true);
  const [formVersion, setFormVersion] = useState(0);

  const pending = queue.filter((q) => q.status === "pending");
  const rejected = queue.filter((q) => q.status === "rejected");

  const flushingRef = useRef<Promise<void> | null>(null);

  const refreshQueue = useCallback(async () => {
    try {
      setQueue(await listQueue(queueOwner));
    } catch {
      setQueue([]); // IndexedDB indisponível: sem lista, mas a tela segue funcionando
    }
  }, [queueOwner]);

  const flushQueue = useCallback(() => {
    if (!flushingRef.current) {
      flushingRef.current = (async () => {
        try {
          const items = await listQueue(queueOwner);
          await flushPendingQueue(
            items,
            (item) => sendQueuedItem(item, queueActions, onLineNow()),
            { remove: removeFromQueue, save: putQueued },
          );
        } catch {
          // Sem armazenamento local agora: tenta de novo na próxima oportunidade.
        }
        await refreshQueue();
      })().finally(() => {
        flushingRef.current = null;
      });
    }
    return flushingRef.current;
  }, [queueOwner, refreshQueue]);

  useEffect(() => {
    setIsOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    refreshQueue();
    flushQueue();
    function goOnline() {
      setIsOnline(true);
      flushQueue();
    }
    function goOffline() {
      setIsOnline(false);
    }
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, [flushQueue, refreshQueue]);

  async function saveOffline(
    payload: { answers: Record<string, unknown>; clientSubmittedAt: string },
    target: Partial<Pick<NewQueuedSubmission, "kind" | "taskId" | "workflowId">> = {},
  ) {
    try {
      await enqueueSubmission({
        ownerKey: queueOwner,
        templateId: template.id,
        templateTitle: template.title,
        answers: payload.answers,
        clientSubmittedAt: payload.clientSubmittedAt,
        ...target,
      });
      await refreshQueue();
      return true;
    } catch {
      setError(
        "Não foi possível salvar a coleta no aparelho (armazenamento cheio ou bloqueado). Os dados continuam na tela: não feche a página.",
      );
      return false;
    }
  }

  async function discardQueued(queueId: string) {
    await removeFromQueue(queueId);
    await refreshQueue();
  }

  async function retryRejected(item: QueuedSubmission) {
    await putQueued({ ...item, status: "pending", attempts: 0, reason: undefined });
    await flushQueue();
  }

  function setValue(fieldId: string, value: unknown) {
    setAnswers((prev) => ({ ...prev, [fieldId]: value }));
  }

  async function handlePhotoChange(fieldId: string, file: File | undefined) {
    if (!file) return;
    try {
      setValue(fieldId, await compressImageToDataUrl(file));
    } catch {
      setError("Não foi possível ler esta foto. Tente outra imagem.");
    }
  }

  function resetForm() {
    setAnswers({});
    // Muda a key dos campos abaixo para forçar remount — sem isso,
    // o SignaturePad mantém o desenho e o texto "Assinado" no canvas
    // internamente mesmo com `answers` zerado (ele só lê `value` no
    // mount), confundindo quem está coletando várias inspeções seguidas.
    setFormVersion((v) => v + 1);
  }

  async function handleSubmit() {
    setSubmitting(true);
    setError(null);
    setSuccessMessage(null);

    const missing = template.fields.find((f) => {
      const v = answers[f.id];
      return f.required && (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0));
    });
    if (missing) {
      setError(`Campo obrigatório não preenchido: "${missing.label}".`);
      setSubmitting(false);
      return;
    }

    const clientSubmittedAt = new Date().toISOString();

    const sizeBytes = new Blob([JSON.stringify(answers)]).size;
    if (sizeBytes > SUBMISSION_MAX_BYTES) {
      setError(
        `A coleta está grande demais (${(sizeBytes / 1048576).toFixed(1)} MB). Use fotos menores ou remova alguma.`,
      );
      setSubmitting(false);
      return;
    }

    if (caseMode) {
      const payload = { answers, clientSubmittedAt };
      const target =
        caseMode.kind === "start"
          ? { kind: "caseStart" as const, workflowId: caseMode.workflowId }
          : { kind: "caseStage" as const, taskId: caseMode.taskId };
      const queuedMessage =
        caseMode.kind === "start"
          ? "Sem conexão — o caso será criado quando a rede voltar."
          : "Sem conexão — o formulário será enviado ao caso quando a rede voltar.";
      if (!onLineNow()) {
        if (await saveOffline(payload, target)) {
          setSuccessMessage(queuedMessage);
          resetForm();
        }
        setSubmitting(false);
        return;
      }
      try {
        if (caseMode.kind === "start") {
          const result = await startCaseAction({
            workflowId: caseMode.workflowId,
            templateId: template.id,
            answers,
            clientSubmittedAt,
          });
          if (!result.ok) {
            setError(result.error);
            setSubmitting(false);
            return;
          }
          caseMode.onStarted(result.data.id);
          return;
        }
        const result = await submitCaseFormAction({
          taskId: caseMode.taskId,
          templateId: template.id,
          answers,
          clientSubmittedAt,
        });
        if (!result.ok) {
          setError(result.error);
          setSubmitting(false);
          return;
        }
        setSuccessMessage("Formulário registrado no caso.");
        resetForm();
        caseMode.onSubmitted();
        setSubmitting(false);
        return;
      } catch {
        if (await saveOffline(payload, target)) {
          setSuccessMessage(queuedMessage);
          resetForm();
        }
        setSubmitting(false);
        return;
      }
    }

    if (!navigator.onLine) {
      if (await saveOffline({ answers, clientSubmittedAt })) {
        setSuccessMessage("Sem conexão — coleta salva no aparelho e será enviada automaticamente quando a rede voltar.");
        resetForm();
      }
      setSubmitting(false);
      return;
    }

    try {
      const result = await submitFormAction({ templateId: template.id, answers, clientSubmittedAt });
      if (!result.ok) {
        setError(result.error);
        setSubmitting(false);
        return;
      }
      setSuccessMessage("Coleta enviada com sucesso.");
      resetForm();
    } catch {
      if (await saveOffline({ answers, clientSubmittedAt })) {
        setSuccessMessage("Falha ao enviar agora — coleta salva no aparelho e será reenviada automaticamente.");
        resetForm();
      }
    }
    setSubmitting(false);
  }

  if (!template.isActive) {
    return (
      <div className="trilheo-page mx-auto max-w-md space-y-3 p-4">
        <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          Este formulário foi desativado e não aceita novas coletas.
        </p>
        <Link href={`/${orgSlug}/forms`} className="text-sm text-primary hover:underline">
          ← Voltar aos formulários
        </Link>
      </div>
    );
  }

  return (
    <div className="trilheo-page trilheo-page mx-auto w-full max-w-md space-y-5 pb-28">
      <div className="flex min-w-0 flex-wrap items-center justify-between">
        <Link
          href={caseMode ? caseMode.backHref : `/${orgSlug}/forms/${template.id}`}
          className="text-sm text-muted-foreground hover:underline"
        >
          ← {caseMode ? "Voltar ao workflow" : template.title}
        </Link>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
            isOnline ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300"
          }`}
        >
          {isOnline ? "Online" : "Offline"}
        </span>
      </div>

      <h1 className="trilheo-heading text-2xl font-bold tracking-tight">{template.title}</h1>
      {template.description && <p className="text-sm text-muted-foreground">{template.description}</p>}

      {pending.length > 0 && (
        <p className="rounded-md bg-warning-subtle px-3 py-2 text-xs text-warning">
          {pending.length} coleta(s) salva(s) no aparelho aguardando envio.
        </p>
      )}
      {rejected.length > 0 && (
        <div className="space-y-3 rounded-md border border-destructive/40 p-3 text-xs">
          <p className="font-medium text-destructive">
            {rejected.length} coleta(s) guardadas no aparelho não foram aceitas pelo servidor:
          </p>
          {rejected.map((item) => (
            <div key={item.queueId} className="space-y-1.5">
              <p>
                <span className="font-medium">{queueLabel(item)}</span> — {item.reason}
              </p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => retryRejected(item)}>
                  Tentar de novo
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => discardQueued(item.queueId)}>
                  Descartar
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {successMessage && (
        <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">{successMessage}</p>
      )}
      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="space-y-5">
        {template.fields.map((field) => (
          <FieldInput key={`${field.id}-${formVersion}`} field={field} value={answers[field.id]} onChange={(v) => setValue(field.id, v)} onPhoto={(file) => handlePhotoChange(field.id, file)} />
        ))}
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-border bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-raised [&>button]:mx-auto [&>button]:flex [&>button]:max-w-md">
        <Button type="button" className="w-full" size="lg" disabled={submitting} onClick={handleSubmit}>
          {submitting ? "Enviando..." : "Enviar coleta"}
        </Button>
      </div>
    </div>
  );
}

export function FieldInput({
  field,
  value,
  onChange,
  onPhoto,
}: {
  field: FieldItem;
  value: unknown;
  onChange: (v: unknown) => void;
  onPhoto: (file: File | undefined) => void;
}) {
  const type = field.type as FieldType;
  const options = Array.isArray(field.options) ? (field.options as string[]) : [];

  return (
    <div className="space-y-1.5">
      <Label>
        {field.label}
        {field.required && <span className="ml-1 text-destructive">*</span>}
        <span className="ml-2 text-[10px] font-normal text-muted-foreground">{FIELD_TYPE_LABELS[type]}</span>
      </Label>

      {type === "TEXT" && (
        <Textarea value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} rows={2} />
      )}

      {type === "NUMBER" && (
        <Input
          type="number"
          value={value == null ? "" : String(value)}
          onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        />
      )}

      {type === "DATE" && (
        <Input type="date" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />
      )}

      {type === "YES_NO" && (
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={value === true} onChange={() => onChange(true)} />
            Sim
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={value === false} onChange={() => onChange(false)} />
            Não
          </label>
        </div>
      )}

      {type === "SINGLE_CHOICE" && (
        <div className="space-y-1.5 text-sm">
          {options.map((opt) => (
            <label key={opt} className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2">
              <input type="radio" checked={value === opt} onChange={() => onChange(opt)} />
              {opt}
            </label>
          ))}
        </div>
      )}

      {type === "MULTI_CHOICE" && (
        <div className="space-y-1.5 text-sm">
          {options.map((opt) => {
            const arr = Array.isArray(value) ? (value as string[]) : [];
            const checked = arr.includes(opt);
            return (
              <label key={opt} className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    if (e.target.checked) onChange([...arr, opt]);
                    else onChange(arr.filter((o) => o !== opt));
                  }}
                />
                {opt}
              </label>
            );
          })}
        </div>
      )}

      {type === "PHOTO" && (
        <div className="space-y-2">
          <input
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => onPhoto(e.target.files?.[0])}
          />
          {typeof value === "string" && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={value} alt="Prévia" className="h-32 rounded-md border border-border object-cover" />
          )}
        </div>
      )}

      {type === "SIGNATURE" && (
        <SignaturePad value={(value as string) ?? null} onChange={(v) => onChange(v ?? undefined)} />
      )}
    </div>
  );
}
