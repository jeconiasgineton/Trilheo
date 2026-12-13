import { describe, expect, it } from "vitest";
import {
  addDaysToKey,
  buildDayIndex,
  dayKey,
  monthGrid,
  shiftMonthKey,
  taskDayRange,
  weekKeys,
  type CalendarTaskInput,
} from "./calendar";

// Datas construídas no fuso local, como o navegador faria.
const local = (y: number, m: number, d: number) => new Date(y, m - 1, d, 10, 0, 0);

function task(partial: Partial<CalendarTaskInput & { title: string }> & { id: string }): CalendarTaskInput & { title: string } {
  return { startDate: null, dueDate: null, isMilestone: false, title: partial.id, ...partial };
}

describe("taskDayRange", () => {
  it("tarefa que vai de 28/12 a 03/01 cruza o ano e ocupa o intervalo inteiro", () => {
    const range = taskDayRange(task({ id: "a", startDate: local(2026, 12, 28), dueDate: local(2027, 1, 3) }));
    expect(range).toEqual({ from: "2026-12-28", to: "2027-01-03" });
  });

  it("sem nenhuma data não tem intervalo", () => {
    expect(taskDayRange(task({ id: "a" }))).toBeNull();
  });

  it("só com prazo, ocupa o dia do prazo", () => {
    expect(taskDayRange(task({ id: "a", dueDate: local(2026, 5, 10) }))).toEqual({
      from: "2026-05-10",
      to: "2026-05-10",
    });
  });

  it("datas invertidas são normalizadas", () => {
    const range = taskDayRange(task({ id: "a", startDate: local(2026, 5, 12), dueDate: local(2026, 5, 10) }));
    expect(range).toEqual({ from: "2026-05-10", to: "2026-05-12" });
  });

  it("marco ocupa só um dia, o do prazo, mesmo com data de início", () => {
    const range = taskDayRange(
      task({ id: "a", isMilestone: true, startDate: local(2026, 5, 1), dueDate: local(2026, 5, 20) }),
    );
    expect(range).toEqual({ from: "2026-05-20", to: "2026-05-20" });
  });

  it("marco só com início usa o início", () => {
    const range = taskDayRange(task({ id: "a", isMilestone: true, startDate: local(2026, 5, 7) }));
    expect(range).toEqual({ from: "2026-05-07", to: "2026-05-07" });
  });
});

describe("buildDayIndex", () => {
  it("tarefa de 28/12 a 03/01 aparece nos cinco dias dentro da janela", () => {
    const t = task({ id: "a", startDate: local(2026, 12, 28), dueDate: local(2027, 1, 3) });
    const index = buildDayIndex([t], "2026-12-01", "2027-01-31");
    const days = [...index.keys()].sort();
    expect(days).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  });

  it("tarefa sem data não aparece no calendário", () => {
    const index = buildDayIndex([task({ id: "a" })], "2026-12-01", "2026-12-31");
    expect(index.size).toBe(0);
  });

  it("recorta a tarefa à janela visível e marca início e fim", () => {
    const t = task({ id: "a", startDate: local(2026, 11, 28), dueDate: local(2026, 12, 3) });
    const index = buildDayIndex([t], "2026-12-01", "2026-12-07");
    expect([...index.keys()].sort()).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
    const first = index.get("2026-12-01")![0];
    expect(first.startsHere).toBe(false);
    expect(first.endsHere).toBe(false);
    const last = index.get("2026-12-03")![0];
    expect(last.endsHere).toBe(true);
  });

  it("tarefa fora da janela não entra", () => {
    const t = task({ id: "a", dueDate: local(2026, 11, 2) });
    expect(buildDayIndex([t], "2026-12-01", "2026-12-31").size).toBe(0);
  });

  it("dentro do dia, marcos vêm primeiro e depois por título", () => {
    const day = local(2026, 12, 15);
    const tasks = [
      task({ id: "z", title: "Zeta", dueDate: day }),
      task({ id: "b", title: "Beta", dueDate: day }),
      task({ id: "m", title: "Lançamento", dueDate: day, isMilestone: true }),
    ];
    const titles = buildDayIndex(tasks, "2026-12-15", "2026-12-15")
      .get("2026-12-15")!
      .map((e) => e.task.title);
    expect(titles).toEqual(["Lançamento", "Beta", "Zeta"]);
  });
});

describe("monthGrid", () => {
  it("dezembro de 2026 começa na segunda 30/11 e termina no domingo 03/01", () => {
    const weeks = monthGrid(2026, 12);
    expect(weeks[0][0]).toBe("2026-11-30");
    const lastWeek = weeks[weeks.length - 1];
    expect(lastWeek[6]).toBe("2027-01-03");
  });

  it("cada semana tem sete dias e a grade cobre o mês inteiro", () => {
    for (const [year, month] of [
      [2026, 2],
      [2027, 2],
      [2026, 12],
      [2028, 2],
    ] as const) {
      const weeks = monthGrid(year, month);
      expect(weeks.every((w) => w.length === 7)).toBe(true);
      const flat = weeks.flat();
      expect(flat).toContain(`${year}-${String(month).padStart(2, "0")}-01`);
      expect(flat).toContain(addDaysToKey(shiftMonthKey(`${year}-${String(month).padStart(2, "0")}-01`, 1), -1));
    }
  });

  it("mês que começa na segunda não gera semana extra no início", () => {
    // 2026-06-01 é segunda-feira
    const weeks = monthGrid(2026, 6);
    expect(weeks[0][0]).toBe("2026-06-01");
  });
});

describe("weekKeys", () => {
  it("semana de uma quarta-feira começa na segunda anterior", () => {
    // 2026-12-16 é quarta-feira
    expect(weekKeys("2026-12-16")).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ]);
  });

  it("domingo pertence à semana que começou na segunda anterior", () => {
    // 2026-12-20 é domingo
    expect(weekKeys("2026-12-20")[0]).toBe("2026-12-14");
  });
});

describe("date helpers", () => {
  it("addDaysToKey atravessa virada de ano e de mês", () => {
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToKey("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDaysToKey("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("shiftMonthKey volta e avança meses com virada de ano", () => {
    expect(shiftMonthKey("2026-12-15", 1)).toBe("2027-01-01");
    expect(shiftMonthKey("2026-01-15", -1)).toBe("2025-12-01");
  });

  it("dayKey usa o dia local", () => {
    expect(dayKey(local(2026, 7, 4))).toBe("2026-07-04");
  });
});
