/**
 * Innovation Copilot — IA contextual via Gemini. Idea e Task desde a fase 6;
 * BusinessCase, Benefit e Project na fase 12 (business case, benefício
 * realizado e projeto/lista). Cada tipo usa só os dados do objeto aberto,
 * filtrados pela organização da pessoa.
 */
export const COPILOT_CONTEXT_TYPES = ["Idea", "Task", "BusinessCase", "Benefit", "Project"] as const;
export type CopilotContextType = (typeof COPILOT_CONTEXT_TYPES)[number];

export function isValidCopilotContextType(value: string): value is CopilotContextType {
  return (COPILOT_CONTEXT_TYPES as readonly string[]).includes(value);
}

export const COPILOT_SYSTEM_PREAMBLE =
  "Você é o Innovation Copilot do Trilheo, um assistente que ajuda o time a " +
  "analisar ideias, tasks e decisões de negócio. Responda SEMPRE com base nos " +
  "dados reais fornecidos abaixo do contexto atual — nunca invente números, " +
  "comentários, status ou pessoas que não estejam nos dados. Se a pergunta " +
  "não puder ser respondida com o que está disponível, diga isso claramente " +
  "em vez de supor. Seja objetivo, direto e responda sempre em português do Brasil.";
