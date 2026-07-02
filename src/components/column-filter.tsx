import { useMemo, useState } from "react";
import { Filter, X, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";

export type TextOp = "contains" | "starts" | "ends" | "equals";
export type NumOp = "gt" | "lt" | "between" | "equals";
export type DateOp = "before" | "after" | "between";

export type ColumnFilter =
  | { kind: "text"; op: TextOp; value: string }
  | { kind: "number"; op: NumOp; value: string; value2: string }
  | { kind: "date"; op: DateOp; value: string; value2: string }
  | { kind: "multi"; values: string[] };

export const emptyText = (): ColumnFilter => ({ kind: "text", op: "contains", value: "" });
export const emptyNumber = (): ColumnFilter => ({ kind: "number", op: "gt", value: "", value2: "" });
export const emptyDate = (): ColumnFilter => ({ kind: "date", op: "before", value: "", value2: "" });
export const emptyMulti = (): ColumnFilter => ({ kind: "multi", values: [] });

export function isFilterActive(f: ColumnFilter | undefined): boolean {
  if (!f) return false;
  if (f.kind === "text") return f.value.trim().length > 0;
  if (f.kind === "number") return f.value.trim() !== "" || (f.op === "between" && f.value2.trim() !== "");
  if (f.kind === "date") return f.value !== "" || (f.op === "between" && f.value2 !== "");
  if (f.kind === "multi") return f.values.length > 0;
  return false;
}

export function applyFilter(f: ColumnFilter | undefined, raw: unknown): boolean {
  if (!f || !isFilterActive(f)) return true;
  if (f.kind === "text") {
    const v = String(raw ?? "").toLowerCase();
    const q = f.value.toLowerCase();
    if (f.op === "contains") return v.includes(q);
    if (f.op === "starts") return v.startsWith(q);
    if (f.op === "ends") return v.endsWith(q);
    if (f.op === "equals") return v === q;
  }
  if (f.kind === "number") {
    const n = raw == null || raw === "" ? null : Number(raw);
    if (n == null || isNaN(n)) return false;
    const a = Number(f.value);
    const b = Number(f.value2);
    if (f.op === "gt") return !isNaN(a) && n > a;
    if (f.op === "lt") return !isNaN(a) && n < a;
    if (f.op === "equals") return !isNaN(a) && n === a;
    if (f.op === "between") return !isNaN(a) && !isNaN(b) && n >= a && n <= b;
  }
  if (f.kind === "date") {
    if (!raw) return false;
    const d = new Date(String(raw)).getTime();
    if (isNaN(d)) return false;
    const a = f.value ? new Date(f.value).getTime() : NaN;
    const b = f.value2 ? new Date(f.value2).getTime() : NaN;
    if (f.op === "before") return !isNaN(a) && d < a;
    if (f.op === "after") return !isNaN(a) && d > a;
    if (f.op === "between") return !isNaN(a) && !isNaN(b) && d >= a && d <= b;
  }
  if (f.kind === "multi") {
    const v = raw == null ? "" : String(raw);
    return f.values.includes(v);
  }
  return true;
}

interface Props {
  filter: ColumnFilter;
  onChange: (f: ColumnFilter) => void;
  options?: string[]; // for multi
  allowMulti?: boolean; // for text/number columns that also allow multi-select
}

export function ColumnFilterButton({ filter, onChange, options }: Props) {
  const [open, setOpen] = useState(false);
  const active = isFilterActive(filter);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`ml-1 inline-flex items-center justify-center size-5 rounded hover:bg-muted ${active ? "text-primary" : "text-muted-foreground/60"}`}
          title="Filter"
        >
          <Filter className="size-3" fill={active ? "currentColor" : "none"} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-3" align="start" onClick={(e) => e.stopPropagation()}>
        <FilterBody filter={filter} onChange={onChange} options={options} />
        <div className="flex justify-between pt-2 mt-2 border-t">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onChange(resetFor(filter));
            }}
          >
            <X className="size-3" /> Clear
          </Button>
          <Button size="sm" onClick={() => setOpen(false)}>
            <Check className="size-3" /> Apply
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function resetFor(f: ColumnFilter): ColumnFilter {
  if (f.kind === "text") return emptyText();
  if (f.kind === "number") return emptyNumber();
  if (f.kind === "date") return emptyDate();
  return emptyMulti();
}

function FilterBody({ filter, onChange, options }: Props) {
  if (filter.kind === "text") {
    return (
      <div className="space-y-2">
        <Select value={filter.op} onValueChange={(v) => onChange({ ...filter, op: v as TextOp })}>
          <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="contains">Contains</SelectItem>
            <SelectItem value="starts">Starts with</SelectItem>
            <SelectItem value="ends">Ends with</SelectItem>
            <SelectItem value="equals">Equals</SelectItem>
          </SelectContent>
        </Select>
        <Input
          autoFocus
          placeholder="Value…"
          value={filter.value}
          onChange={(e) => onChange({ ...filter, value: e.target.value })}
        />
      </div>
    );
  }
  if (filter.kind === "number") {
    return (
      <div className="space-y-2">
        <Select value={filter.op} onValueChange={(v) => onChange({ ...filter, op: v as NumOp })}>
          <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="gt">Greater than</SelectItem>
            <SelectItem value="lt">Less than</SelectItem>
            <SelectItem value="equals">Equals</SelectItem>
            <SelectItem value="between">Between</SelectItem>
          </SelectContent>
        </Select>
        <Input
          autoFocus
          type="number"
          placeholder={filter.op === "between" ? "From" : "Value"}
          value={filter.value}
          onChange={(e) => onChange({ ...filter, value: e.target.value })}
        />
        {filter.op === "between" && (
          <Input
            type="number"
            placeholder="To"
            value={filter.value2}
            onChange={(e) => onChange({ ...filter, value2: e.target.value })}
          />
        )}
      </div>
    );
  }
  if (filter.kind === "date") {
    return (
      <div className="space-y-2">
        <Select value={filter.op} onValueChange={(v) => onChange({ ...filter, op: v as DateOp })}>
          <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="before">Before date</SelectItem>
            <SelectItem value="after">After date</SelectItem>
            <SelectItem value="between">Between dates</SelectItem>
          </SelectContent>
        </Select>
        <Input type="date" value={filter.value} onChange={(e) => onChange({ ...filter, value: e.target.value })} />
        {filter.op === "between" && (
          <Input type="date" value={filter.value2} onChange={(e) => onChange({ ...filter, value2: e.target.value })} />
        )}
      </div>
    );
  }
  // multi
  return <MultiBody filter={filter} onChange={onChange} options={options ?? []} />;
}

function MultiBody({
  filter,
  onChange,
  options,
}: {
  filter: Extract<ColumnFilter, { kind: "multi" }>;
  onChange: (f: ColumnFilter) => void;
  options: string[];
}) {
  const [q, setQ] = useState("");
  const filtered = useMemo(
    () => options.filter((o) => o.toLowerCase().includes(q.toLowerCase())),
    [options, q],
  );
  const toggle = (val: string) => {
    const set = new Set(filter.values);
    if (set.has(val)) set.delete(val); else set.add(val);
    onChange({ ...filter, values: [...set] });
  };
  return (
    <div className="space-y-2">
      <Input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="max-h-56 overflow-y-auto space-y-1 border rounded p-1">
        {!filtered.length && <div className="text-xs text-muted-foreground p-2">No options</div>}
        {filtered.map((o) => (
          <label key={o} className="flex items-center gap-2 px-2 py-1 rounded hover:bg-muted cursor-pointer text-sm">
            <Checkbox checked={filter.values.includes(o)} onCheckedChange={() => toggle(o)} />
            <span className="truncate">{o || "(empty)"}</span>
          </label>
        ))}
      </div>
      <div className="text-xs text-muted-foreground">{filter.values.length} selected</div>
    </div>
  );
}
