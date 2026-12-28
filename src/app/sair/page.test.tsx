import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import SairPage, { metadata } from "./page";

describe("página /sair", () => {
  it("define robots noindex e nofollow", () => {
    expect(metadata.robots).toEqual({
      index: false,
      follow: false,
    });
  });

  it("renderiza título e formulário de descadastro", () => {
    render(<SairPage />);
    expect(
      screen.getByRole("heading", { name: /Sair da lista VIP/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("WhatsApp")).toBeInTheDocument();
  });
});
