import { assistantRequest } from "@/api";

export type PortalOnboardingStepKey =
  | "account_mfa"
  | "desktop_client"
  | "launch_first_app"
  | "meet_heya"
  | "workspace_hosting"
  | (string & {});

export type PortalOnboardingVerificationSource = "system" | "manual";

export type PortalOnboardingStep = {
  key: PortalOnboardingStepKey;
  title: string;
  description: string;
  completed: boolean;
  verificationSource: PortalOnboardingVerificationSource;
  actionLabel: string;
  actionPath: string;
  optional: boolean;
  completedAt?: string;
};

export type PortalOnboardingChecklist = {
  dismissed: boolean;
  completedCount: number;
  totalCount: number;
  allCompleted: boolean;
  steps: PortalOnboardingStep[];
  updatedAt: string;
};

export type PortalOnboardingStateInput = {
  dismissed?: boolean;
  markStepCompleted?: PortalOnboardingStepKey;
  resetDismissed?: boolean;
};

export const onboardingApi = {
  getChecklist(): Promise<PortalOnboardingChecklist> {
    return assistantRequest<PortalOnboardingChecklist>("/portal/onboarding");
  },

  updateState(input: PortalOnboardingStateInput): Promise<PortalOnboardingChecklist> {
    return assistantRequest<PortalOnboardingChecklist>(
      "/portal/onboarding/state",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  },
};
