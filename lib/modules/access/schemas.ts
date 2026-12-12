import { z } from "zod";

const idSchema = z.string().min(1);
const nameSchema = z.string().trim().min(2, "O nome precisa ter pelo menos 2 caracteres.").max(120);

export const createAreaSchema = z.object({
  name: nameSchema,
  parentId: idSchema.nullable().optional(),
});
export type CreateAreaInput = z.infer<typeof createAreaSchema>;

export const updateAreaSchema = z.object({
  id: idSchema,
  name: nameSchema.optional(),
  parentId: idSchema.nullable().optional(),
});
export type UpdateAreaInput = z.infer<typeof updateAreaSchema>;

export const createGroupSchema = z.object({
  name: nameSchema,
  areaId: idSchema,
});
export type CreateGroupInput = z.infer<typeof createGroupSchema>;

export const updateGroupSchema = z.object({
  id: idSchema,
  name: nameSchema.optional(),
  areaId: idSchema.optional(),
});
export type UpdateGroupInput = z.infer<typeof updateGroupSchema>;

export const groupMemberSchema = z.object({
  groupId: idSchema,
  userId: idSchema,
});
export type GroupMemberInput = z.infer<typeof groupMemberSchema>;
