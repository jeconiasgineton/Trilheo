import { z } from "zod";

export const createInvitationSchema = z.object({
  email: z.string().trim().email("Email inválido.").max(255),
});
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

export const invitationSignupSchema = z.object({
  token: z.string().min(10).max(200),
  name: z.string().trim().min(2, "O nome precisa ter pelo menos 2 caracteres.").max(120),
  password: z.string().min(8, "A senha precisa ter pelo menos 8 caracteres.").max(200),
});
export type InvitationSignupInput = z.infer<typeof invitationSignupSchema>;
