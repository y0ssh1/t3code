import { SlackReviewLimit } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useId } from "react";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function SlackReviewSelect({
  value,
  disabled,
  onChange,
}: {
  value: SlackReviewLimit;
  disabled: boolean;
  onChange: (limit: SlackReviewLimit) => void;
}) {
  const gt = useGT();
  const id = useId();
  const label = (limit: SlackReviewLimit) =>
    limit === 0 ? gt`Manual only` : gt`Up to ${{ limit }} per 24h`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <label htmlFor={id}>{gt`Automatic AI reviews`}</label>
      <Select<SlackReviewLimit>
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null && next !== value) onChange(next);
        }}
      >
        <SelectTrigger id={id} size="sm" className="w-auto">
          <SelectValue>{label(value)}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {SlackReviewLimit.literals.map((limit) => (
            <SelectItem key={limit} value={limit}>
              {label(limit)}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
