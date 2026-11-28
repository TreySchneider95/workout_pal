import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProfileGate } from "@/hooks/profile";
import { api } from "@/lib/api";
import { storeProfileId } from "@/lib/profile";
import { queryClient } from "@/lib/queryClient";
import type { PlanPreview, PlanRevision } from "@/lib/types";
import PlanAssistantPage from "@/pages/PlanAssistantPage";

const preview = (name: string, planWeeks = 1): PlanPreview => ({
  ok: true,
  summary: null,
  plan_weeks: planWeeks,
  previous_plan_weeks: 1,
  errors: [],
  warnings: [],
  workouts: [{ name, day: "Monday", previous_day: null, weeks: null, weeks_text: "Every week", status: "added", notes: [], exercises: [] }],
  new_equipment: [],
  new_exercises: [],
});

function renderPage(kind?: "plan" | "equipment") {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ProfileGate>
          <PlanAssistantPage kind={kind} />
        </ProfileGate>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Change with AI: applying an answer", () => {
  beforeEach(() => {
    localStorage.clear();
    queryClient.clear();
    storeProfileId(1);
    vi.spyOn(api, "profiles").mockResolvedValue([{ id: 1, name: "Trey", email: null }]);
    vi.spyOn(api, "assistantStatus").mockResolvedValue({ email_enabled: false, email: null });
    vi.spyOn(api, "planRevisions").mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ignores a check that finishes after the answer was edited, and applies only checked text", async () => {
    let finishFirst: (p: PlanPreview) => void = () => {};
    const previewPlan = vi
      .spyOn(api, "previewPlan")
      .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)))
      .mockResolvedValueOnce(preview("Plan B"));
    const applyPlan = vi.spyOn(api, "applyPlan").mockResolvedValue({ id: 1 } as PlanRevision);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ProfileGate>
            <PlanAssistantPage />
          </ProfileGate>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const answer = await screen.findByRole("textbox", { name: /the ai's answer/i });

    fireEvent.change(answer, { target: { value: "plan A" } });
    await userEvent.click(screen.getByRole("button", { name: /check answer/i }));
    fireEvent.change(answer, { target: { value: "plan B" } }); // edited while checking
    finishFirst(preview("Plan A", 3));
    await waitFor(() => expect(screen.getByRole("button", { name: /check answer/i })).toBeEnabled());
    expect(screen.queryByText("Plan A")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /apply to/i })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /check answer/i }));
    await userEvent.click(await screen.findByRole("button", { name: /apply to trey's plan/i }));
    expect(previewPlan).toHaveBeenLastCalledWith("plan B");
    expect(applyPlan).toHaveBeenCalledWith("plan B", false);
  });

  it("builds an equipment prompt and shows what an answer adds to the gym", async () => {
    const assistantPrompt = vi.spyOn(api, "assistantPrompt").mockResolvedValue({ prompt: "the prompt" });
    vi.spyOn(api, "previewPlan").mockResolvedValue({
      ...preview("Upper A"),
      workouts: [],
      new_equipment: [{ name: "Tricep rope", details: "attachment", notes: "Attachment for Goimu WM1." }],
      new_exercises: [{ name: "Cable rope tricep pushdown", details: "Triceps", used_in: [] }],
    });
    const applyPlan = vi.spyOn(api, "applyPlan").mockResolvedValue({ id: 1 } as PlanRevision);
    renderPage("equipment");

    await userEvent.type(await screen.findByRole("textbox", { name: /what did you get/i }), "A tricep rope");
    await userEvent.click(screen.getByRole("button", { name: /create prompt/i }));
    expect(assistantPrompt).toHaveBeenCalledWith("A tricep rope", "equipment");

    fireEvent.change(screen.getByRole("textbox", { name: /the ai's answer/i }), { target: { value: "answer" } });
    await userEvent.click(screen.getByRole("button", { name: /check answer/i }));
    expect(await screen.findByText("Tricep rope")).toBeInTheDocument();
    expect(screen.getByText("Cable rope tricep pushdown")).toBeInTheDocument();
    expect(screen.getByText("Not in a workout yet")).toBeInTheDocument();
    // Nothing in the plan changes, but the additions can still be applied.
    await userEvent.click(screen.getByRole("button", { name: /add to the gym/i }));
    expect(applyPlan).toHaveBeenCalledWith("answer", false);
  });
});
