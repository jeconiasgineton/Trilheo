import { z } from "zod";
import { TASK_PRIORITIES, TASK_STATUSES } from "./constants";
import { RECURRENCE_FREQS } from "./recurrence";

const idSchema = z.string().min(1);
const statusEnum = z.enum(TASK_STATUSES);
const priorityEnum = z.enum(TASK_PRIORITIES);

/** Fase 7: regra de recorrência. null = não repete (ou encerra a recorrência). */
export const recurrenceSchema = z.object({
  freq: z.enum(RECURRENCE_FREQS),
  weekday: z.number().int().min(0).max(6).optional(),
  monthDay: z.number().int().min(1).max(31).optional(),
  paused: z.boolean().optional(),
});

export const createTaskSchema = z.object({
  workflowId: idSchema,
  parentTaskId: idSchema.optional(),
  phaseId: idSchema.optional(),
  title: z
    .string()
    .min(2, "O título precisa ter pelo menos 2 caracteres.")
    .max(200, "O título pode ter no máximo 200 caracteres."),
  description: z.string().max(10000).optional(),
  status: statusEnum.optional(),
  priority: priorityEnum.optional(),
  assigneeId: idSchema.optional(),
  dueDate: z.string().datetime().optional(),
  startDate: z.string().datetime().optional(),
  isMilestone: z.boolean().optional(),
  recurrence: recurrenceSchema.nullable().optional(),
});
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const updateTaskSchema = z.object({
  id: idSchema,
  phaseId: idSchema.optional(),
  title: z.string().min(2).max(200).optional(),
  description: z.string().max(10000).nullable().optional(),
  status: statusEnum.optional(),
  priority: priorityEnum.nullable().optional(),
  assigneeId: idSchema.nullable().optional(),
  dueDate: z.string().datetime().nullable().optional(),
  startDate: z.string().datetime().nullable().optional(),
  isMilestone: z.boolean().optional(),
  recurrence: recurrenceSchema.nullable().optional(),
});
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

/** Fase 9: mover/redimensionar barras no Gantt em um só lote (uma transação). */
export const moveTaskDatesSchema = z.object({
  moves: z
    .array(
      z.object({
        id: idSchema,
        startDate: z.string().datetime().nullable().optional(),
        dueDate: z.string().datetime().nullable().optional(),
      }),
    )
    .min(1)
    .max(200),
});
export type MoveTaskDatesInput = z.infer<typeof moveTaskDatesSchema>;

export const moveTaskSchema = z
  .object({
    id: idSchema,
    status: statusEnum.optional(),
    phaseId: idSchema.optional(),
  })
  .refine((v) => v.status !== undefined || v.phaseId !== undefined, {
    message: "Informe a fase ou o status de destino.",
  });
export type MoveTaskInput = z.infer<typeof moveTaskSchema>;

export const reorderTasksSchema = z.object({
  workflowId: idSchema,
  orderedIds: z.array(idSchema).min(1),
});
export type ReorderTasksInput = z.infer<typeof reorderTasksSchema>;

// ── Fase 4 (Projetos): dependências entre tasks ─────────────────────

export const addDependencySchema = z
  .object({
    predecessorId: idSchema,
    successorId: idSchema,
  })
  .refine((v) => v.predecessorId !== v.successorId, {
    message: "Uma task não pode depender dela mesma.",
  });
export type AddDependencyInput = z.infer<typeof addDependencySchema>;

export const removeDependencySchema = z.object({ id: idSchema });
export type RemoveDependencyInput = z.infer<typeof removeDependencySchema>;
