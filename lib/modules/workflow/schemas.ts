import { z } from "zod";

const idSchema = z.string().min(1);
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.");

export const createWorkflowSchema = z.object({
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
  caseId: idSchema,
  templateId: idSchema,
  answers: z.record(z.string(), z.unknown()),
  clientSubmittedAt: z.string().datetime().optional(),
});
export type SubmitCaseFormInput = z.infer<typeof submitCaseFormSchema>;

export const moveCaseSchema = z.object({
  caseId: idSchema,
  targetStageId: idSchema,
});
export type MoveCaseInput = z.infer<typeof moveCaseSchema>;

export const completeCaseSchema = z.object({ caseId: idSchema });
