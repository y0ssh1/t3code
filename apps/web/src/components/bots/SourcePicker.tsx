import { T, useGT } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

export function SourcePicker<Value extends object>({
  id,
  label,
  addLabel,
  selected,
  value,
  onChange,
  clear,
  disabled,
  onRemove,
  onManual,
  children,
}: {
  id: string;
  label: string;
  addLabel: string;
  selected: readonly { id: string; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
  clear: (value: Value) => Value;
  disabled: boolean;
  onRemove: (id: string) => void;
  onManual: (value: Value) => void;
  children: (value: Value, select: (next: Value) => void) => ReactNode;
}) {
  const gt = useGT();
  // Reflow the tags only when the picker closes, keeping the list still during multi-select.
  const [draft, setDraft] = useState<Value | null>(null);
  function finish() {
    if (draft) onChange(draft);
    setDraft(null);
  }
  return (
    <>
      <div className="ml-auto">
        <Popover open={!!draft} onOpenChange={(open) => (open ? setDraft(value) : finish())}>
          <PopoverTrigger
            render={
              <Button
                id={id}
                size="xs"
                variant="outline"
                aria-label={addLabel}
                disabled={disabled}
              />
            }
          >
            <PlusIcon />
            <span className="hidden sm:inline">{addLabel}</span>
            <span className="sm:hidden">
              <T>Add</T>
            </span>
          </PopoverTrigger>
          <PopoverPopup padding="compact" align="end" width="md" aria-label={label}>
            {children(draft ?? value, setDraft)}
            <div className="flex items-center justify-between gap-2 border-t pt-2">
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  setDraft(null);
                  onManual(draft ?? value);
                }}
              >
                <T>Enter manually</T>
              </Button>
              <div className="flex items-center gap-1">
                <Button size="xs" variant="ghost" onClick={() => setDraft(clear(draft ?? value))}>
                  <T>Clear</T>
                </Button>
                <Button size="xs" onClick={finish}>
                  <T>Done</T>
                </Button>
              </div>
            </div>
          </PopoverPopup>
        </Popover>
      </div>
      {selected.length > 0 && (
        <div className="flex min-w-0 basis-full flex-wrap items-center gap-1.5">
          {selected.map((item) => (
            <Badge key={item.id} size="control" variant="outline" className="max-w-full">
              <span className="truncate">{item.label}</span>
              <Button
                size="icon-tiny"
                variant="ghost-muted"
                disabled={disabled}
                aria-label={gt`Remove ${{ source: item.label }}`}
                onClick={() => onRemove(item.id)}
              >
                <XIcon />
              </Button>
            </Badge>
          ))}
        </div>
      )}
    </>
  );
}
