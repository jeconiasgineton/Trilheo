"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  createAutomationAction,
  deleteAutomationAction,
  updateAutomationAction,
} from "@/lib/modules/workflow/actions";
import { isCompareOp, OPS_BY_FIELD_TYPE, type FieldOp } from "@/lib/modules/workflow/automations";
import { AutomationsMap, type MapCase } from "./automations-map";

type Result = { ok: true; data?: unknown } | { ok: false; error: string };

export type AutomationView = {
  id: string;
  name: string;
  enabled: boolean;
  triggerType: "FIELD_VALUE" | "STAGE_ENTERED" | "CASE_IDLE";
  triggerConfig: Record<string, unknown>;
  actionType: "MOVE_CASE" | "NOTIFY" | "FLAG";
  actionConfig: Record<string, unknown>;
};

type Field = { id: string; label: string; type: string; options: unknown };
type Props = {
  workflowId: string;
  stages: { id: string; name: string; forms: { templateId: string; required: boolean }[] }[];
  templates: { id: string; title: string; fields: Field[] }[];
  groups: { id: string; name: string }[];
  automations: AutomationView[];
  cases: MapCase[];
};

const OP_LABEL: Record<FieldOp, string> = {
  eq: "igual a",
  neq: "diferente de",
  gt: "maior que",
  lt: "menor que",
  contains: "contém",
  notContains: "não contém",
  filled: "tem valor",
  empty: "não tem valor",
};
/** Campos que aceitam um valor digitado ou escolhido na configuração. */
const VALUE_TYPES = ["TEXT", "NUMBER", "DATE", "YES_NO", "SINGLE_CHOICE", "MULTI_CHOICE"];
const COLOR_LABEL = { red: "vermelho", amber: "âmbar", green: "verde", blue: "azul" } as const;

function optionsOf(options: unknown): string[] {
  return Array.isArray(options) ? options.filter((o): o is string => typeof o === "string") : [];
}

/** Lista e cria automações do workflow (somente gestores). */
export function AutomationsEditor({ workflowId, stages, templates, groups, automations, cases }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const stageName = (id: unknown) => stages.find((s) => s.id === id)?.name ?? "etapa removida";
  const groupName = (id: unknown) => groups.find((g) => g.id === id)?.name ?? "grupo removido";
  const fieldInfo = new Map(templates.flatMap((t) => t.fields.map((f) => [f.id, { ...f, template: t.title }] as const)));

  function describe(a: AutomationView): string {
    const t = a.triggerConfig as Record<string, unknown>;
    let trigger = "";
    if (a.triggerType === "FIELD_VALUE") {
      const f = fieldInfo.get(String(t.fieldId));
      const op = t.op as FieldOp;
      const other = t.otherFieldId !== undefined ? fieldInfo.get(String(t.otherFieldId)) : undefined;
      const value = typeof t.value === "boolean" ? (t.value ? "Sim" : "Não") : String(t.value);
      const right = !isCompareOp(op) ? "" : other ? ` "${other.label}"` : ` ${value}`;
      trigger = `quando "${f?.label ?? "campo removido"}" ${OP_LABEL[op]}${right} em ${stageName(t.stageId)}`;
    } else if (a.triggerType === "STAGE_ENTERED") {
      trigger = `quando o caso entra em ${stageName(t.stageId)}`;
    } else {
      trigger = `quando o caso fica parado em ${stageName(t.stageId)} por ${t.days} dia(s)`;
    }
    const c = a.actionConfig as Record<string, unknown>;
    let action = "";
    if (a.actionType === "MOVE_CASE") action = `mover para ${stageName(c.targetStageId)}`;
    else if (a.actionType === "NOTIFY") action = `avisar o grupo ${groupName(c.groupId)}`;
    else action = `marcar alerta ${COLOR_LABEL[c.color as keyof typeof COLOR_LABEL] ?? c.color}`;
    return `${trigger} → ${action}`;
  }

  async function run(fn: () => Promise<Result>) {
    setBusy(true);
    setError(null);
    const result = await fn();
    setBusy(false);
    if (!result.ok) return setError(result.error);
    router.refresh();
  }

  return (
    <section className="space-y-4">
      <h2 className="font-semibold">Automações</h2>
      <p className="text-xs text-muted-foreground">
        Regras que rodam sozinhas quando um envio ou uma entrada em etapa acontece. Uma automação nunca volta casos
        nem pula etapas sem a permissão do workflow, e não move um caso sem os formulários obrigatórios da etapa.
      </p>

      <AutomationsMap
        workflowId={workflowId}
        stages={stages}
        automations={automations}
        cases={cases}
        describe={describe}
        busy={busy}
        onRun={run}
      />

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {automations.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma automação ainda.</p>}
      <ul className="space-y-2">
        {automations.map((a) => (
          <li key={a.id} className="flex items-start gap-3 rounded-lg border border-border p-3 text-sm">
            <div className="flex-1 space-y-1">
              <p className="font-medium">{a.name}</p>
              <p className="text-xs text-muted-foreground">{describe(a)}</p>
            </div>
            <label className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                disabled={busy}
                checked={a.enabled}
                onChange={(e) =>
                  run(() => updateAutomationAction({ id: a.id, enabled: e.target.checked }) as Promise<Result>)
                }
              />
              ativa
            </label>
            <button
              type="button"
              disabled={busy}
              className="text-xs text-destructive hover:underline"
              onClick={async () => {
                if (!window.confirm(`Excluir a automação "${a.name}"?`)) return;
                await run(() => deleteAutomationAction(a.id) as Promise<Result>);
              }}
            >
              Excluir
            </button>
          </li>
        ))}
      </ul>

      <NewAutomationForm
        workflowId={workflowId}
        stages={stages}
        templates={templates}
        groups={groups}
        busy={busy}
        onCreate={(input) => run(() => createAutomationAction(input) as Promise<Result>)}
      />
    </section>
  );
}

function NewAutomationForm({
  workflowId,
  stages,
  templates,
  groups,
  busy,
  onCreate,
}: {
  workflowId: string;
  stages: Props["stages"];
  templates: Props["templates"];
  groups: Props["groups"];
  busy: boolean;
  onCreate: (input: unknown) => void;
}) {
  const [name, setName] = useState("");
  const [triggerType, setTriggerType] = useState<AutomationView["triggerType"]>("FIELD_VALUE");
  const [stageId, setStageId] = useState(stages[0]?.id ?? "");
  const [templateId, setTemplateId] = useState("");
  const [fieldId, setFieldId] = useState("");
  const [op, setOp] = useState<FieldOp>("eq");
  const [value, setValue] = useState("");
  const [otherFieldId, setOtherFieldId] = useState("");
  const [days, setDays] = useState("3");
  const [actionType, setActionType] = useState<AutomationView["actionType"]>("MOVE_CASE");
  const [targetStageId, setTargetStageId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [color, setColor] = useState<"red" | "amber" | "green" | "blue">("amber");

  const stage = stages.find((s) => s.id === stageId);
  const stageTemplates = templates.filter((t) => stage?.forms.some((f) => f.templateId === t.id));
  const template = stageTemplates.find((t) => t.id === templateId);
  const fields = (template?.fields ?? []).filter((f) => OPS_BY_FIELD_TYPE[f.type]);
  const field = fields.find((f) => f.id === fieldId);
  // Todos os operadores do tipo do campo aparecem. Os de comparação pedem um valor
  // a comparar ou outro campo; os de presença (tem valor / não tem valor) não pedem nada.
  const typeOps = field ? OPS_BY_FIELD_TYPE[field.type] ?? [] : [];
  const effectiveOp: FieldOp = typeOps.includes(op) ? op : (typeOps[0] ?? "filled");
  const needsTarget = isCompareOp(effectiveOp);
  const compareReady = value !== "" || otherFieldId !== "";
  const triggerReady =
    triggerType !== "FIELD_VALUE" || (field !== undefined && (!needsTarget || compareReady));
  const otherChoices = field ? fields.filter((f) => f.id !== field.id && f.type === field.type) : [];
  const actionReady =
    actionType === "MOVE_CASE" ? targetStageId !== "" : actionType === "NOTIFY" ? groupId !== "" : true;
  const targetChoices = stages.filter((s) => {
    const current = stages.find((x) => x.id === stageId);
    return current && stages.indexOf(s) > stages.indexOf(current);
  });

  const inputClass = "rounded-md border border-input bg-background px-2 py-1 text-sm";

  function buildValue(): string | number | boolean | undefined {
    if (!field || value === "") return undefined;
    if (field.type === "YES_NO") return value === "true";
    if (field.type === "NUMBER") return Number(value);
    return value;
  }

  function submit() {
    const compare = isCompareOp(effectiveOp);
    const trigger =
      triggerType === "FIELD_VALUE"
        ? {
            triggerType,
            stageId,
            templateId,
            fieldId,
            op: effectiveOp,
            ...(compare && otherFieldId ? { otherFieldId } : {}),
            ...(compare && !otherFieldId ? { value: buildValue() } : {}),
          }
        : triggerType === "STAGE_ENTERED"
          ? { triggerType, stageId }
          : { triggerType, stageId, days: Number(days) };
    const action =
      actionType === "MOVE_CASE"
        ? { actionType, targetStageId }
        : actionType === "NOTIFY"
          ? { actionType, groupId }
          : { actionType, color };
    onCreate({ workflowId, name, enabled: true, trigger, action });
    setName("");
  }

  return (
    <form
      className="space-y-3 rounded-lg border border-dashed border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="text-sm font-medium">Nova automação</p>
      <input className={inputClass + " w-full"} placeholder="Nome (ex.: Recusado vai para retrabalho)" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs">
          Gatilho
          <select className={inputClass + " mt-1 w-full"} value={triggerType} onChange={(e) => setTriggerType(e.target.value as AutomationView["triggerType"])}>
            <option value="FIELD_VALUE">Campo de formulário com valor</option>
            <option value="STAGE_ENTERED">Caso entra na etapa</option>
            <option value="CASE_IDLE">Caso parado na etapa</option>
          </select>
        </label>
        <label className="text-xs">
          Etapa
          <select className={inputClass + " mt-1 w-full"} value={stageId} onChange={(e) => { setStageId(e.target.value); setTemplateId(""); setFieldId(""); setTargetStageId(""); }}>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
      </div>

      {triggerType === "FIELD_VALUE" && (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs">
              Formulário
              <select className={inputClass + " mt-1 w-full"} value={templateId} onChange={(e) => { setTemplateId(e.target.value); setFieldId(""); setValue(""); setOtherFieldId(""); }}>
                <option value="">Escolha…</option>
                {stageTemplates.map((t) => (
                  <option key={t.id} value={t.id}>{t.title}</option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              Campo
              <select className={inputClass + " mt-1 w-full"} value={fieldId} onChange={(e) => { setFieldId(e.target.value); setValue(""); setOtherFieldId(""); setOp("eq"); }}>
                <option value="">Escolha…</option>
                {fields.map((f) => (
                  <option key={f.id} value={f.id}>{f.label}</option>
                ))}
              </select>
            </label>
          </div>

          {field && (
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="text-xs">
                Verificar se o campo
                <select className={inputClass + " mt-1 w-full"} value={effectiveOp} onChange={(e) => setOp(e.target.value as FieldOp)}>
                  {typeOps.map((o) => (
                    <option key={o} value={o}>{OP_LABEL[o]}</option>
                  ))}
                </select>
              </label>
              {needsTarget && VALUE_TYPES.includes(field.type) && (
                <label className="text-xs">
                  Valor a comparar
                  {field.type === "YES_NO" && (
                    <select className={inputClass + " mt-1 w-full"} value={value} onChange={(e) => { setValue(e.target.value); setOtherFieldId(""); }}>
                      <option value="">—</option>
                      <option value="true">Sim</option>
                      <option value="false">Não</option>
                    </select>
                  )}
                  {(field.type === "SINGLE_CHOICE" || field.type === "MULTI_CHOICE") && (
                    <select className={inputClass + " mt-1 w-full"} value={value} onChange={(e) => { setValue(e.target.value); setOtherFieldId(""); }}>
                      <option value="">—</option>
                      {optionsOf(field.options).map((o) => (
                        <option key={o} value={o}>{o}</option>
                      ))}
                    </select>
                  )}
                  {field.type === "NUMBER" && (
                    <input type="number" className={inputClass + " mt-1 w-full"} value={value} onChange={(e) => { setValue(e.target.value); setOtherFieldId(""); }} />
                  )}
                  {field.type === "DATE" && (
                    <input type="date" className={inputClass + " mt-1 w-full"} value={value} onChange={(e) => { setValue(e.target.value); setOtherFieldId(""); }} />
                  )}
                  {field.type === "TEXT" && (
                    <input type="text" maxLength={200} className={inputClass + " mt-1 w-full"} value={value} onChange={(e) => { setValue(e.target.value); setOtherFieldId(""); }} />
                  )}
                </label>
              )}
              {needsTarget && otherChoices.length > 0 && (
                <label className="text-xs">
                  Ou campo comparativo
                  <select className={inputClass + " mt-1 w-full"} value={otherFieldId} onChange={(e) => { setOtherFieldId(e.target.value); setValue(""); }}>
                    <option value="">—</option>
                    {otherChoices.map((f) => (
                      <option key={f.id} value={f.id}>{f.label}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
          {field && (
            <p className="text-[11px] text-muted-foreground">
              {!needsTarget
                ? "Verifica só se o campo tem valor ou está vazio."
                : compareReady
                  ? "Compara com o valor digitado ou com o campo escolhido."
                  : "Digite o valor a comparar ou escolha um campo comparativo."}
            </p>
          )}
        </div>
      )}

      {triggerType === "CASE_IDLE" && (
        <label className="block text-xs">
          Dias parado
          <input type="number" min={1} max={365} className={inputClass + " mt-1 w-32"} value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs">
          Ação
          <select className={inputClass + " mt-1 w-full"} value={actionType} onChange={(e) => setActionType(e.target.value as AutomationView["actionType"])}>
            <option value="MOVE_CASE">Mover o caso para outra etapa</option>
            <option value="NOTIFY">Avisar um grupo</option>
            <option value="FLAG">Marcar alerta no quadro</option>
          </select>
        </label>
        {actionType === "MOVE_CASE" && (
          <label className="text-xs">
            Etapa de destino (posterior)
            <select className={inputClass + " mt-1 w-full"} value={targetStageId} onChange={(e) => setTargetStageId(e.target.value)}>
              <option value="">Escolha…</option>
              {targetChoices.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
        )}
        {actionType === "NOTIFY" && (
          <label className="text-xs">
            Grupo
            <select className={inputClass + " mt-1 w-full"} value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">Escolha…</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </label>
        )}
        {actionType === "FLAG" && (
          <label className="text-xs">
            Cor
            <select className={inputClass + " mt-1 w-full"} value={color} onChange={(e) => setColor(e.target.value as typeof color)}>
              <option value="red">Vermelho</option>
              <option value="amber">Âmbar</option>
              <option value="green">Verde</option>
              <option value="blue">Azul</option>
            </select>
          </label>
        )}
      </div>

      <button
        type="submit"
        disabled={busy || !name.trim() || !actionReady || !triggerReady}
        className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
      >
        Criar automação
      </button>
    </form>
  );
}
