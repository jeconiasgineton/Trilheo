import { describeActivity } from "@/lib/modules/activity/describe";

export type ActivityItem = {
  id: string;
  entityType: string;
  entityTitle: string | null;
  action: string;
  payload: Record<string, string | number | boolean | null> | null;
  actorId: string | null;
  actorName: string | null;
  createdAt: Date | string;
};

const DATE_FORMAT = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Linha do tempo da ideia: ações dela e dos business cases, do mais recente ao mais antigo. */
export function ActivityTimeline({ events }: { events: ActivityItem[] }) {
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="trilheo-heading font-semibold">Histórico</h2>
        <p className="text-xs text-muted-foreground">
          Quem fez o quê nesta ideia e nos business cases dela.
        </p>
      </div>
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma atividade registrada ainda.</p>
      ) : (
        <ol className="space-y-3 border-l pl-4">
          {events.map((event) => {
            const date = event.createdAt instanceof Date ? event.createdAt : new Date(event.createdAt);
            return (
              <li key={event.id} className="relative text-sm">
                <span
                  aria-hidden
                  className="absolute -left-[1.4rem] top-1.5 h-2 w-2 rounded-full bg-primary"
                />
                <p>{describeActivity(event)}</p>
                <p className="text-xs text-muted-foreground">
                  {DATE_FORMAT.format(date)}
                  {event.entityType === "BUSINESS_CASE" && event.entityTitle
                    ? ` · business case: ${event.entityTitle}`
                    : ""}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
