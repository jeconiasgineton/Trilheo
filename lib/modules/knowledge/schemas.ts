import { z } from "zod";
import { PROJECT_OUTCOMES } from "./constants";

export const closeProjectSchema = z.object({
  workflowId: z.string().min(1, "Projeto inválido."),
  outcome: z.enum(PROJECT_OUTCOMES, { errorMap: () => ({ message: "Escolha o resultado do projeto." }) }),
  problemType: z.string().trim().max(60, "Tipo de problema muito longo.").optional().nullable(),
  whatWorked: z.string().trim().min(3, "Descreva o que funcionou.").max(2000),
  whatDidnt: z.string().trim().min(3, "Descreva o que não funcionou.").max(2000),
  replicate: z.string().trim().min(3, "Descreva o que replicar.").max(2000),
});

export type CloseProjectFormInput = z.infer<typeof closeProjectSchema>;
