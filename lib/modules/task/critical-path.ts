export type PathNode = { id: string; startDay: number; endDay: number };
export type PathEdge = { from: string; to: string };

/**
 * Caminho crítico (CPM) sobre dependências término-para-início.
 *
 * - Duração de cada tarefa = endDay - startDay (em dias, do calendário do gráfico).
 * - Passagem para frente: início não sai antes da data real da tarefa nem antes do
 *   término de todos os predecessores. Passagem para trás: folga zero = crítica.
 * - Sem dependências não há caminho crítico (a tarefa mais tardia não é "crítica").
 * - Ciclo no grafo: não destaca nada (o servidor já impede ciclos).
 */
export function criticalPath(nodes: PathNode[], edges: PathEdge[]) {
  const critical = new Set<string>();
  const criticalEdges = new Set<string>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const validEdges = edges.filter((e) => byId.has(e.from) && byId.has(e.to));
  if (validEdges.length === 0) return { critical, criticalEdges };

  const succs = new Map<string, string[]>();
  const preds = new Map<string, string[]>();
  for (const e of validEdges) {
    succs.set(e.from, [...(succs.get(e.from) ?? []), e.to]);
    preds.set(e.to, [...(preds.get(e.to) ?? []), e.from]);
  }

  // Ordem topológica (Kahn).
  const indeg = new Map<string, number>();
  for (const n of nodes) indeg.set(n.id, preds.get(n.id)?.length ?? 0);
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const order: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    for (const s of succs.get(id) ?? []) {
      const left = (indeg.get(s) ?? 0) - 1;
      indeg.set(s, left);
      if (left === 0) queue.push(s);
    }
  }
  if (order.length !== nodes.length) return { critical, criticalEdges };

  const dur = (id: string) => byId.get(id)!.endDay - byId.get(id)!.startDay;
  const ES = new Map<string, number>();
  const EF = new Map<string, number>();
  for (const id of order) {
    const es = Math.max(byId.get(id)!.startDay, ...(preds.get(id) ?? []).map((p) => EF.get(p)!));
    ES.set(id, es);
    EF.set(id, es + dur(id));
  }
  const projectEnd = Math.max(...order.map((id) => EF.get(id)!));

  const LS = new Map<string, number>();
  for (const id of [...order].reverse()) {
    const succList = succs.get(id) ?? [];
    const lf = succList.length > 0 ? Math.min(...succList.map((s) => LS.get(s)!)) : projectEnd;
    LS.set(id, lf - dur(id));
  }

  for (const id of order) {
    if (Math.abs(LS.get(id)! - ES.get(id)!) < 1e-9) critical.add(id);
  }
  for (const e of validEdges) {
    if (critical.has(e.from) && critical.has(e.to) && EF.get(e.from) === ES.get(e.to)) {
      criticalEdges.add(`${e.from}->${e.to}`);
    }
  }
  return { critical, criticalEdges };
}
