"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  PhaseEditor,
  type PhaseActionResult,
} from "@/components/shared/phase-editor";
import { Label } from "@/components/ui/label";
import { can, type Role } from "@/lib/modules/permissions";
import {
  STAGE_TYPES,
  STAGE_TYPE_LABELS,
  type StageType,
} from "@/lib/modules/innovation";
import {
  createIdeaPipelineAction,
  createIdeaPipelineStageAction,
  deleteIdeaPipelineAction,
  deleteIdeaPipelineStageAction,
  reorderIdeaPipelineStagesAction,
  updateIdeaPipelineAction,
  updateIdeaPipelineStageAction,
} from "@/lib/modules/innovation/actions";

type StageSummary = {
  id: string;
  name: string;
  stageType: string;
  color: string | null;
  isFinal: boolean;
  order: number;
  itemCount: number;
};

type PipelineSummary = {
  id: string;
  name: string;
  boardCount: number;
  stages: StageSummary[];
};

/**
 * Gerenciamento de pipelines e estágios (pipeline:manage, GESTOR+).
 * Reordenação de estágios por botões ↑/↓ (mesma decisão da hierarquia
 * de workspace na Fase 1 — drag & drop de verdade fica para quando
 * dnd-kit for reaproveitado aqui também). O action revalida a
 * permissão no servidor.
 */
export function PipelinesClient({
  orgSlug,
  role,
  pipelines,
}: {
  orgSlug: string;
  role: Role;
  pipelines: PipelineSummary[];
}) {
  const router = useRouter();
  const canManage = can(role, "pipeline:manage");
  const [error, setError] = useState<string | null>(null);

  function report(result: { ok: true; data: unknown } | { ok: false; error: string }) {
    if (!result.ok) setError(result.error);
    else {
      setError(null);
      router.refresh();
    }
  }

  async function handleCreatePipeline(name: string) {
    report(await createIdeaPipelineAction({ name }));
  }
  async function handleRenamePipeline(id: string, name: string) {
    report(await updateIdeaPipelineAction({ id, name }));
  }
  async function handleDeletePipeline(id: string) {
    report(await deleteIdeaPipelineAction(id));
  }
  async function handleReorderStages(pipelineId: string, orderedIds: string[]): Promise<PhaseActionResult> {
    const result = await reorderIdeaPipelineStagesAction({ pipelineId, orderedIds });
    report(result);
    return result;
  }
  async function handleCreateStage(input: {
    pipelineId: string;
    name: string;
    stageType: string;
    color?: string;
    isFinal?: boolean;
  }): Promise<PhaseActionResult> {
    const result = await createIdeaPipelineStageAction(input);
    report(result);
    return result;
  }
  async function handleUpdateStage(input: {
    id: string;
    name?: string;
    stageType?: string;
    color?: string | null;
    isFinal?: boolean;
  }): Promise<PhaseActionResult> {
    const result = await updateIdeaPipelineStageAction(input);
    report(result);
    return result;
  }
  /** Excluir fase: as ideias dela são movidas para `moveToId` (regra da fase unificada). */
  async function handleDeleteStage(id: string, moveToId: string | null): Promise<PhaseActionResult> {
    const result = await deleteIdeaPipelineStageAction(id, moveToId);
    report(result);
    return result;
  }

  return (
    <div className="trilheo-page mx-auto max-w-4xl space-y-7">
      <div className="text-sm text-muted-foreground">
        <Link href={`/${orgSlug}/innovation`} className="hover:underline">
          Inovação
        </Link>
        {" / "}
        <span className="text-foreground">Pipelines</span>
      </div>

      <div className="flex min-w-0 flex-wrap items-center justify-between">
        <h1 className="trilheo-heading text-3xl font-bold tracking-tight">Pipelines</h1>
        {canManage && <NewPipeline onCreate={handleCreatePipeline} />}
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      <div className="space-y-6">
        {pipelines.map((p) => (
          <PipelineCard
            key={p.id}
            pipeline={p}
            canManage={canManage}
            onRename={(name) => handleRenamePipeline(p.id, name)}
            onDelete={() => handleDeletePipeline(p.id)}
            onReorderStages={(orderedIds) => handleReorderStages(p.id, orderedIds)}
            onCreateStage={(input) => handleCreateStage({ ...input, pipelineId: p.id })}
            onUpdateStage={handleUpdateStage}
            onDeleteStage={handleDeleteStage}
          />
        ))}
        {pipelines.length === 0 && (
          <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            Nenhum pipeline ainda.
          </p>
        )}
      </div>
    </div>
  );
}

function NewPipeline({ onCreate }: { onCreate: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    await onCreate(name.trim());
    setSaving(false);
    setName("");
    setOpen(false);
  }

  if (!open) {
    return <Button onClick={() => setOpen(true)}>Novo pipeline</Button>;
  }
  return (
    <form onSubmit={submit} className="flex min-w-0 flex-wrap items-center gap-2">
      <Input
        placeholder="Nome do pipeline"
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoFocus
      />
      <Button type="submit" disabled={saving}>
        {saving ? "..." : "Criar"}
      </Button>
      <Button type="button" variant="outline" onClick={() => setOpen(false)}>
        Cancelar
      </Button>
    </form>
  );
}

function PipelineCard({
  pipeline,
  canManage,
  onRename,
  onDelete,
  onReorderStages,
  onCreateStage,
  onUpdateStage,
  onDeleteStage,
}: {
  pipeline: PipelineSummary;
  canManage: boolean;
  onRename: (name: string) => void;
  onDelete: () => void;
  onReorderStages: (orderedIds: string[]) => Promise<PhaseActionResult>;
  onCreateStage: (input: { name: string; stageType: string }) => Promise<PhaseActionResult>;
  onUpdateStage: (input: {
    id: string;
    name?: string;
    stageType?: string;
    color?: string | null;
    isFinal?: boolean;
  }) => Promise<PhaseActionResult>;
  onDeleteStage: (id: string, moveToId: string | null) => Promise<PhaseActionResult>;
}) {
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState(pipeline.name);

  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        {editingName ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) onRename(name.trim());
              setEditingName(false);
            }}
            className="flex min-w-0 flex-wrap items-center gap-2"
          >
            <Input value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" size="sm">
              Salvar
            </Button>
          </form>
        ) : (
          <h2 className="text-base font-semibold tracking-tight">
            {pipeline.name}{" "}
            <span className="text-xs font-normal text-muted-foreground">
              ({pipeline.boardCount} board(s))
            </span>
          </h2>
        )}
        {canManage && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditingName(true)}
            >
              Renomear
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive"
              onClick={onDelete}
              disabled={pipeline.boardCount > 0}
              title={
                pipeline.boardCount > 0
                  ? "Pipeline em uso por boards"
                  : "Excluir pipeline"
              }
            >
              Excluir
            </Button>
          </div>
        )}
      </div>

      <div className="mt-3">
        <PhaseEditor
          phases={pipeline.stages.map((st) => ({
            id: st.id,
            name: st.name,
            itemCount: st.itemCount,
            isFinal: st.isFinal,
          }))}
          actions={{
            create: (name) => onCreateStage({ name, stageType: STAGE_TYPES[0] }),
            rename: (id, name) => onUpdateStage({ id, name }),
            reorder: onReorderStages,
            remove: onDeleteStage,
          }}
          itemLabel="ideias"
          renderRowExtra={(phase) => {
            const stage = pipeline.stages.find((st) => st.id === phase.id);
            return stage ? (
              <StageTypeControls stage={stage} canManage={canManage} onUpdate={onUpdateStage} />
            ) : null;
          }}
          canManage={canManage}
        />
      </div>
    </section>
  );
}

/** Tipo de estágio e marca de final, editados na própria linha da fase. */
function StageTypeControls({
  stage,
  canManage,
  onUpdate,
}: {
  stage: StageSummary;
  canManage: boolean;
  onUpdate: (input: { id: string; stageType?: string; isFinal?: boolean }) => Promise<PhaseActionResult>;
}) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <Select
        aria-label={`Tipo de ${stage.name}`}
        value={stage.stageType}
        disabled={!canManage}
        onChange={(e) => onUpdate({ id: stage.id, stageType: e.target.value })}
        className="w-auto"
      >
        {STAGE_TYPES.map((t) => (
          <option key={t} value={t}>
            {STAGE_TYPE_LABELS[t]}
          </option>
        ))}
      </Select>
      <label className="flex items-center gap-1">
        <input
          type="checkbox"
          checked={stage.isFinal}
          disabled={!canManage}
          onChange={(e) => onUpdate({ id: stage.id, isFinal: e.target.checked })}
        />
        Final
      </label>
    </div>
  );
}
