import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import Page from "@/app/page";

it("renders a main region", () => {
  render(<Page />);
  expect(screen.getByRole("main")).toBeTruthy();
});
