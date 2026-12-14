import { z } from "zod";
import { COMBINATORS, FIELD_OPS, FLAG_COLORS, MAX_CONDITIONS } from "./automations";

const idSchema = z.string().min(1);
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.");

export const createWorkflowSchema = z.object({
  folderId: idSchema.optional(),
  name: z.string().trim().min(1, "Informe o nome.").max(120),
  description: z.string().trim().max(500).nullable().optional(),
  areaId: idSchema.nullable().optional(),
  identifierUnique: z.boolean().default(false),
  allowBackward: z.boolean().default(false),
  allowSkipStages: z.boolean().default(false),
  allowReopen: z.boolean().default(false),
});
export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;

export const updateWorkflowSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  areaId: idSchema.nullable().optional(),
  identifierFieldIds: z.array(idSchema).max(10).nullable().optional(),
  identifierUnique: z.boolean().optional(),
  isActive: z.boolean().optional(),
  allowBackward: z.boolean().optional(),
  allowSkipStages: z.boolean().optional(),
  allowReopen: z.boolean().optional(),
});
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowSchema>;

export const createStageSchema = z.object({
  workflowId: idSchema,
  name: z.string().trim().min(1, "Informe o nome da etapa.").max(80),
  color: colorSchema.nullable().optional(),
});
export type CreateStageInput = z.infer<typeof createStageSchema>;

export const updateStageSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(80).optional(),
  color: colorSchema.nullable().optional(),
});
export type UpdateStageInput = z.infer<typeof updateStageSchema>;

export const reorderStagesSchema = z.object({
  workflowId: idSchema,
  orderedIds: z.array(idSchema).min(1).max(100),
});
export type ReorderStagesInput = z.infer<typeof reorderStagesSchema>;

export const setStageFormsSchema = z.object({
  stageId: idSchema,
  forms: z
    .array(z.object({ templateId: idSchema, required: z.boolean().default(true) }))
    .max(50)
    .refine((list) => new Set(list.map((f) => f.templateId)).size === list.length, {
      message: "Um formulário não pode aparecer duas vezes na mesma etapa.",
    }),
});
export type SetStageFormsInput = z.infer<typeof setStageFormsSchema>;

export const startCaseSchema = z.object({
  workflowId: idSchema,
  templateId: idSchema,
  answers: z.record(z.string(), z.unknown()),
  clientSubmittedAt: z.string().datetime().optional(),
});
export type StartCaseInput = z.infer<typeof startCaseSchema>;

export const submitCaseFormSchema = z.object({
  taskId: idSchema,
  templateId: idSchema,
  answers: z.record(z.string(), z.unknown()),
  clientSubmittedAt: z.string().datetime().optional(),
});
export type SubmitCaseFormInput = z.infer<typeof submitCaseFormSchema>;

export const moveCaseSchema = z.object({
  taskId: idSchema,
  targetStageId: idSchema,
});
export type MoveCaseInput = z.infer<typeof moveCaseSchema>;

export const completeCaseSchema = z.object({ taskId: idSchema });

// ── Automações (fase b) ─────────────────────────────────────────────

const valueSchema = z.union([z.string().min(1).max(200), z.number(), z.boolean()]);

const conditionSchema = z.object({
  fieldId: idSchema,
  op: z.enum(FIELD_OPS),
  // Comparação com valor fixo OU com outro campo do mesmo formulário; sem nenhum,
  // o operador tem que ser de presença (filled/empty). A regra é checada no service.
  value: valueSchema.optional(),
  otherFieldId: idSchema.optional(),
});

// Forma atual: várias condições do mesmo formulário, combinadas com E ou OU.
const fieldConditionsTriggerSchema = z.object({
  triggerType: z.literal("FIELD_VALUE"),
  stageId: idSchema,
  templateId: idSchema,
  combinator: z.enum(COMBINATORS).default("AND"),
  conditions: z.array(conditionSchema).min(1, "Adicione ao menos uma condição.").max(MAX_CONDITIONS, `No máximo ${MAX_CONDITIONS} condições.`),
});

// Forma antiga (uma condição): continua aceita para não quebrar chamadas existentes.
const fieldSingleTriggerSchema = z.object({
  triggerType: z.literal("FIELD_VALUE"),
  stageId: idSchema,
  templateId: idSchema,
  fieldId: idSchema,
  op: z.enum(FIELD_OPS),
  value: valueSchema.optional(),
  otherFieldId: idSchema.optional(),
});

const triggerSchema = z.union([
  fieldConditionsTriggerSchema,
  fieldSingleTriggerSchema,
  z.object({
    triggerType: z.literal("STAGE_ENTERED"),
    stageId: idSchema,
  }),
  z.object({
    triggerType: z.literal("CASE_IDLE"),
    stageId: idSchema,
    days: z.number().int().min(1).max(365),
  }),
]);

const actionSchema = z.discriminatedUnion("actionType", [
  z.object({ actionType: z.literal("MOVE_CASE"), targetStageId: idSchema }),
  z.object({ actionType: z.literal("NOTIFY"), groupId: idSchema }),
  z.object({ actionType: z.literal("FLAG"), color: z.enum(FLAG_COLORS) }),
]);

export const createAutomationSchema = z.object({
  workflowId: idSchema,
  name: z.string().trim().min(1, "Dê um nome à automação.").max(120),
  enabled: z.boolean().default(true),
  trigger: triggerSchema,
  action: actionSchema,
});
export type CreateAutomationInput = z.infer<typeof createAutomationSchema>;

export const updateAutomationSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(120).optional(),
  enabled: z.boolean().optional(),
  trigger: triggerSchema.optional(),
  action: actionSchema.optional(),
});
export type UpdateAutomationInput = z.infer<typeof updateAutomationSchema>;

export const reorderAutomationsSchema = z.object({
  workflowId: idSchema,
  stageId: idSchema,
  orderedIds: z.array(idSchema).min(1).max(100),
});

export const simulateAutomationSchema = z.object({
  automationId: idSchema,
  taskId: idSchema,
});
