import { toHaveNoViolations } from "jest-axe";
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, expect } from "vitest";

expect.extend(toHaveNoViolations);

declare module "vitest" {
  interface Assertion<R extends void | Promise<void> = void, T = unknown> {
    toHaveNoViolations(): void;
  }
}

afterEach(() => {
  cleanup();
});
