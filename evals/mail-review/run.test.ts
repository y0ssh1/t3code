import { expect, it } from "vite-plus/test";
import { decision } from "./run.ts";

it("requires an intentional skip, even when the inbox would show no alert", () => {
  expect(decision(0)).toBe("skip");
  expect(decision(undefined)).toBe("invalid");
  expect(decision(1)).toBe("invalid");
  expect(decision(1, "follow-up")).toBe("follow-up");
  expect(decision(1, "alert")).toBe("alert");
  expect(decision(2, "alert")).toBe("invalid");
});
