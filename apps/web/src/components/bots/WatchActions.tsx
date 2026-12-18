import { T, useGT } from "gt-react";
import { ChevronDownIcon, PauseIcon, PlayIcon, RefreshCwIcon, SquareIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";

export function WatchActions({
  source,
  disabled,
  paused,
  canReview,
  onReview,
  onPause,
  onStop,
}: {
  source: string;
  disabled: boolean;
  paused: boolean;
  canReview: boolean;
  onReview: () => void;
  onPause: () => void;
  onStop?: () => void;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            aria-label={gt`${{ source }} actions`}
          />
        }
      >
        <T>Actions</T>
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {!paused && (
          <MenuItem
            disabled={!canReview}
            title={gt`Review one batch with AI outside the automatic limit.`}
            onClick={onReview}
          >
            <RefreshCwIcon />
            <T>Review now with AI</T>
          </MenuItem>
        )}
        <MenuItem onClick={onPause}>
          {paused ? <PlayIcon /> : <PauseIcon />}
          {paused ? gt`Resume` : gt`Pause`}
        </MenuItem>
        {onStop && (
          <>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={onStop}>
              <SquareIcon />
              <T>Stop watching</T>
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}
