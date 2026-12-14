import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { listTemplates } from "@/lib/modules/forms/service";
import { listGroups } from "@/lib/modules/access/service";
import { getBoard, getWorkflowConfig, WorkflowError } from "@/lib/modules/workflow/service";
import { WorkflowConfigClient } from "./config-client";

export default async function WorkflowConfigPage({
  params,
}: {
  params: { orgSlug: string; workflowId: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  const viewer = { userId: session.user.id, role: session.user.role };

  let config;
  try {
    config = await getWorkflowConfig(session.user.organizationId, viewer, params.workflowId);
  } catch (err) {
    if (err instanceof WorkflowError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const allTemplates = await listTemplates(session.user.organizationId, viewer, { onlyActive: true });
  // Casos abertos para testar regras no mapa (simulação não grava nada).
  const board = await getBoard(session.user.organizationId, viewer, params.workflowId);
  const cases = board.stages.flatMap((s) =>
    s.tasks.map((c) => ({ id: c.id, identifier: c.identifier ?? null, stageName: s.name })),
  );

  return (
    <WorkflowConfigClient
      orgSlug={params.orgSlug}
      workflow={{
        id: config.workflow.id,
        name: config.workflow.name,
        description: config.workflow.description,
        identifierFieldIds: (config.workflow.identifierFieldIds as string[] | null) ?? [],
        identifierUnique: config.workflow.identifierUnique,
        allowBackward: config.workflow.allowBackward,
        allowSkipStages: config.workflow.allowSkipStages,
        allowReopen: config.workflow.allowReopen,
        isActive: config.workflow.isActive,
      }}
      stages={config.workflow.stages.map((s) => ({
        id: s.id,
        name: s.name,
        color: s.color,
        itemCount: s.itemCount,
        blockedReason: s.blockedReason,
        forms: s.forms.map((f) => ({ templateId: f.templateId, required: f.required })),
      }))}
      templates={config.templates.map((t) => ({
        id: t.id,
        title: t.title,
        fields: t.fields.map((f) => ({ id: f.id, label: f.label, type: f.type, options: f.options })),
      }))}
      availableTemplates={allTemplates.map((t) => ({ id: t.id, title: t.title }))}
      groups={(await listGroups(session.user.organizationId)).map((g) => ({ id: g.id, name: g.name }))}
      automations={config.automations.map((a) => ({
        id: a.id,
        name: a.name,
        enabled: a.enabled,
        triggerType: a.triggerType as "FIELD_VALUE" | "STAGE_ENTERED" | "CASE_IDLE",
        triggerConfig: a.triggerConfig as Record<string, unknown>,
        actionType: a.actionType as "MOVE_CASE" | "NOTIFY" | "FLAG",
        actionConfig: a.actionConfig as Record<string, unknown>,
      }))}
      cases={cases}
    />
  );
}
