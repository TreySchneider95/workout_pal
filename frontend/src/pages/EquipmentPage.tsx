import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronRight, Sparkles, Wrench } from "lucide-react";
import * as React from "react";
import { Link } from "react-router";
import { toast } from "sonner";

import { EmptyState, PageHeader } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { queryClient } from "@/lib/queryClient";
import type { Equipment, Exercise } from "@/lib/types";

const TYPE_LABEL: Record<string, string> = {
  dumbbell: "Dumbbells",
  kettlebell: "Kettlebells",
  barbell: "Barbell",
  cable: "Cable",
  smith_machine: "Smith machine",
  machine: "Machine",
  bench: "Bench",
  rack: "Rack",
  band: "Bands",
  bodyweight: "Bodyweight",
  cardio: "Cardio",
  attachment: "Attachment",
  other: "Other",
};

const GROUPS: { title: string; types: string[] }[] = [
  { title: "Free weights", types: ["dumbbell", "kettlebell", "barbell"] },
  { title: "Machines and stations", types: ["cable", "smith_machine", "machine", "bodyweight", "bench", "rack"] },
  { title: "Attachments and accessories", types: ["attachment", "band"] },
  { title: "Cardio", types: ["cardio"] },
];

/** Equipment with no weight of its own to set up. */
const NO_WEIGHT_TYPES = new Set(["cardio", "attachment", "bench", "rack", "band"]);
/** Equipment that comes in fixed weights (a list) rather than steps. */
const LIST_TYPES = new Set(["dumbbell", "kettlebell"]);

function parseWeights(text: string): number[] | null {
  const values = text
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);
  if (values.some((v) => Number.isNaN(v) || v < 0)) return null;
  return [...new Set(values)].sort((a, b) => a - b);
}

/** Exercises that use `equipment`: by equipment link, or (for attachments) by the attachment named on the exercise. */
function exercisesUsing(equipment: Equipment, exercises: Exercise[]): Exercise[] {
  const name = equipment.name.toLowerCase();
  return exercises.filter(
    (e) => e.equipment_id === equipment.id || (equipment.equipment_type === "attachment" && (e.attachment ?? "").toLowerCase().includes(name)),
  );
}

function WeightEditor({ equipment }: { equipment: Equipment }) {
  const usesList = LIST_TYPES.has(equipment.equipment_type) || !!equipment.available_weights?.length;
  const [weights, setWeights] = React.useState((equipment.available_weights ?? []).join(", "));
  const [increment, setIncrement] = React.useState(equipment.weight_increment?.toString() ?? "");
  const save = useMutation({
    mutationFn: () =>
      api.updateEquipment(
        equipment.id,
        usesList ? { available_weights: parseWeights(weights) } : { weight_increment: increment ? Number(increment) : null },
      ),
    onSuccess: () => {
      toast.success(`${equipment.name} saved`);
      void queryClient.invalidateQueries({ queryKey: ["equipment"] });
      void queryClient.invalidateQueries({ queryKey: ["exercises"] });
    },
  });
  const invalid = usesList ? parseWeights(weights) === null : increment !== "" && !(Number(increment) > 0);

  return (
    <div className="space-y-1.5">
      <div className="flex gap-2">
        {usesList ? (
          <Input value={weights} onChange={(e) => setWeights(e.target.value)} aria-label={`${equipment.name} available weights`} placeholder="5, 10, 12.5, 15…" />
        ) : (
          <Input
            type="number"
            inputMode="decimal"
            step="any"
            value={increment}
            onChange={(e) => setIncrement(e.target.value)}
            aria-label={`${equipment.name} weight increment`}
            placeholder="Increment (lb)"
          />
        )}
        <Button variant="secondary" disabled={invalid || save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
      </div>
      <p className="text-xs text-subtle">
        {usesList
          ? equipment.equipment_type === "dumbbell"
            ? "Dumbbell weights you own (lb per dumbbell). Suggestions only use these."
            : "Weights you own (lb). Suggestions only use these."
          : "Smallest weight jump you can add (lb)."}
      </p>
    </div>
  );
}

function EquipmentCard({ equipment, exercises }: { equipment: Equipment; exercises: Exercise[] }) {
  const using = exercisesUsing(equipment, exercises).filter((e) => e.enabled);
  const inPlan = using.filter((e) => e.scheduled_in.length > 0).length;
  const link =
    equipment.equipment_type === "attachment" ? `/exercises?q=${encodeURIComponent(equipment.name)}` : `/exercises?equipment=${equipment.id}`;

  return (
    <li className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="font-semibold">{equipment.name}</div>
          <Badge>{TYPE_LABEL[equipment.equipment_type] ?? equipment.equipment_type}</Badge>
        </div>
        {equipment.notes && <p className="mt-1 text-sm text-muted-foreground">{equipment.notes}</p>}
      </div>
      {!NO_WEIGHT_TYPES.has(equipment.equipment_type) && (
        <WeightEditor key={`${equipment.available_weights?.join()}-${equipment.weight_increment}`} equipment={equipment} />
      )}
      {using.length > 0 ? (
        <Link to={link} className="mt-auto flex items-center justify-between gap-2 text-sm font-medium text-primary hover:underline">
          <span>
            {using.length} exercise{using.length === 1 ? "" : "s"}
            {inPlan > 0 && <span className="font-normal text-muted-foreground"> · {inPlan} in your plan</span>}
          </span>
          <ChevronRight className="size-4" />
        </Link>
      ) : (
        <p className="mt-auto text-sm text-subtle">No exercises use it yet</p>
      )}
    </li>
  );
}

export default function EquipmentPage() {
  const equipment = useQuery({ queryKey: ["equipment"], queryFn: api.equipment });
  const exercises = useQuery({ queryKey: ["exercises", "all"], queryFn: () => api.exercises({ include_disabled: true }) });
  const all = equipment.data ?? [];
  const known = new Set(GROUPS.flatMap((g) => g.types));
  const groups = [...GROUPS, { title: "Other", types: [...new Set(all.map((e) => e.equipment_type).filter((t) => !known.has(t)))] }]
    .map((g) => ({ title: g.title, items: all.filter((e) => g.types.includes(e.equipment_type)) }))
    .filter((g) => g.items.length > 0);

  return (
    <div>
      <PageHeader
        title="Equipment"
        subtitle={equipment.data ? `${all.length} in your gym` : undefined}
        action={
          <Button asChild size="sm">
            <Link to="/equipment/new">
              <Sparkles /> New equipment
            </Link>
          </Button>
        }
      />
      {equipment.isLoading ? (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-36" />
          ))}
        </div>
      ) : !all.length ? (
        <EmptyState icon={Wrench} title="No equipment yet">
          Add what's in your gym with New equipment.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.title}>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{g.title}</h2>
              <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {g.items.map((eq) => (
                  <EquipmentCard key={eq.id} equipment={eq} exercises={exercises.data ?? []} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
