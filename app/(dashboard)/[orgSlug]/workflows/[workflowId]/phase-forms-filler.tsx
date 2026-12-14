"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { compressImageToDataUrl } from "@/lib/image-compress";
import { submitCaseFormAction } from "@/lib/modules/workflow/actions";
import { FieldInput, type FieldItem } from "../../forms/[templateId]/fill/fill-form-client";

export type PhaseFormSummary = {
  templateId: string;
  title: string;
  required: boolean;
  fields: FieldItem[];
};

type Result = { ok: true; data?: unknown } | { ok: false; error: string };

function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
}

/**
 * Formulários da fase atual da tarefa. `defaultOpen` controla se abrem já expandidos
 * (logo depois de criar a tarefa) ou recolhidos (ao abrir a tarefa depois).
 */
export function PhaseFormsFiller({
  taskId,
  forms,
  defaultOpen,
  doneTemplateIds = [],
}: {
  taskId: string;
  forms: PhaseFormSummary[];
  defaultOpen: boolean;
  /** Formulários já enviados nesta fase (vêm do servidor). */
  doneTemplateIds?: string[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [answers, setAnswers] = useState<Record<string, Record<string, unknown>>>({});
  const [sent, setSent] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(doneTemplateIds.map((id) => [id, true])),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string | null>>({});

  if (forms.length === 0) return null;
  const pending = forms.filter((f) => !sent[f.templateId]).length;

  function setValue(templateId: string, fieldId: string, value: unknown) {
    setAnswers((prev) => ({ ...prev, [templateId]: { ...prev[templateId], [fieldId]: value } }));
  }

  async function handlePhoto(templateId: string, fieldId: string, file: File | undefined) {
    if (!file) return;
    setValue(templateId, fieldId, await compressImageToDataUrl(file));
  }

  async function submit(form: PhaseFormSummary) {
    const values = answers[form.templateId] ?? {};
    const missing = form.fields.find((f) => f.required && isEmpty(values[f.id]));
    if (missing) {
      setErrors((prev) => ({ ...prev, [form.templateId]: `Campo obrigatório não preenchido: "${missing.label}".` }));
      return;
    }
    setBusy(form.templateId);
    setErrors((prev) => ({ ...prev, [form.templateId]: null }));
    const result = (await submitCaseFormAction({
      taskId,
      templateId: form.templateId,
      answers: values,
      clientSubmittedAt: new Date().toISOString(),
    })) as Result;
    setBusy(null);
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, [form.templateId]: result.error }));
      return;
    }
    setSent((prev) => ({ ...prev, [form.templateId]: true }));
    router.refresh();
  }

  return (
    <section className="space-y-3 rounded-lg border border-border p-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-left text-sm font-medium"
      >
        <span>Formulários desta fase</span>
        <span className="text-xs text-muted-foreground">
          {pending > 0 ? `${pending} pendente(s) · ` : "concluídos · "}
          {open ? "ocultar" : "mostrar"}
        </span>
      </button>

      {open &&
        forms.map((form) =>
          sent[form.templateId] ? (
            <p key={form.templateId} className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
              {form.title}: enviado.
            </p>
          ) : (
            <div key={form.templateId} className="space-y-3">
              <h4 className="text-sm font-semibold">
                {form.title}
                {form.required && <span className="ml-2 text-xs font-normal text-muted-foreground">obrigatório</span>}
              </h4>
              {form.fields.map((field) => (
                <FieldInput
                  key={field.id}
                  field={field}
                  value={answers[form.templateId]?.[field.id]}
                  onChange={(v) => setValue(form.templateId, field.id, v)}
                  onPhoto={(file) => handlePhoto(form.templateId, field.id, file)}
                />
              ))}
              {errors[form.templateId] && (
                <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {errors[form.templateId]}
                </p>
              )}
              <div className="flex justify-end">
                <Button type="button" size="sm" disabled={busy === form.templateId} onClick={() => submit(form)}>
                  {busy === form.templateId ? "Enviando..." : "Enviar formulário"}
                </Button>
              </div>
            </div>
          ),
        )}
    </section>
  );
}
