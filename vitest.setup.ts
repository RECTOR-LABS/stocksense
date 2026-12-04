import { toHaveNoViolations } from "jest-axe";
import "@testing-library/jest-dom/vitest";
import { expect } from "vitest";

expect.extend(toHaveNoViolations);
