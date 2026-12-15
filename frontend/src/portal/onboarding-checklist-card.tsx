import {
  ArrowRightOutlined,
  CheckCircleFilled,
  CheckOutlined,
  ClockCircleOutlined,
  RocketOutlined,
} from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { App, Button, Progress, Skeleton, Tag } from 'antd'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '@/api'
import { usePortalExtraText, type PortalExtraText } from '@/i18n/portal-extra-i18n'
import {
  onboardingApi,
  type PortalOnboardingStateInput,
  type PortalOnboardingStep,
} from './onboarding-api'
import './portal-extra.css'

function resolveStepCopy(
  step: PortalOnboardingStep,
  t: PortalExtraText,
): { title: string; description: string; action: string; route: string } {
  switch (step.key) {
    case 'account_mfa':
      return {
        title: t.onboardingStepAccountMfaTitle,
        description: t.onboardingStepAccountMfaDescription,
        action: t.onboardingStepAccountMfaAction,
        route: '/security',
      }
    case 'desktop_client':
      return {
        title: t.onboardingStepDesktopClientTitle,
        description: t.onboardingStepDesktopClientDescription,
        action: t.onboardingStepDesktopClientAction,
        route: '/network',
      }
    case 'launch_first_app':
      return {
        title: t.onboardingStepLaunchFirstAppTitle,
        description: t.onboardingStepLaunchFirstAppDescription,
        action: t.onboardingStepLaunchFirstAppAction,
        route: '/portal',
      }
    case 'meet_heya':
      return {
        title: t.onboardingStepMeetHeyaTitle,
        description: t.onboardingStepMeetHeyaDescription,
        action: t.onboardingStepMeetHeyaAction,
        route: '/assistant',
      }
    case 'workspace_hosting':
      return {
        title: t.onboardingStepWorkspaceHostingTitle,
        description: t.onboardingStepWorkspaceHostingDescription,
        action: t.onboardingStepWorkspaceHostingAction,
        route: '/portal?tab=my_apps',
      }
    default:
      return {
        title: step.title,
        description: step.description,
        action: step.actionLabel || t.onboardingActionLabel,
        route: '/portal',
      }
  }
}

export function OnboardingChecklistCard({ enabled }: { enabled: boolean }) {
  const t = usePortalExtraText()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { message } = App.useApp()

  const query = useQuery({
    queryKey: ['portal', 'onboarding'],
    queryFn: onboardingApi.getChecklist,
    enabled,
    staleTime: 60_000,
    retry: false,
  })

  const updateMutation = useMutation({
    mutationFn: (input: PortalOnboardingStateInput) => onboardingApi.updateState(input),
    onSuccess: (updated) => {
      queryClient.setQueryData(['portal', 'onboarding'], updated)
    },
    onError: () => {
      message.error(t.myAppsActionFailed)
    },
  })

  if (!enabled) return null
  if (query.isError) {
    const err = query.error
    if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) {
      return null
    }
    return null
  }
  if (query.isLoading) {
    return (
      <div className="onboarding-card">
        <Skeleton active paragraph={{ rows: 2 }} title={false} />
      </div>
    )
  }

  const checklist = query.data
  if (!checklist || !Array.isArray(checklist.steps) || checklist.steps.length === 0) {
    return null
  }

  if (checklist.dismissed && checklist.allCompleted) {
    return null
  }

  if (checklist.dismissed) {
    return (
      <Button
        className="onboarding-collapsed-pill"
        icon={<RocketOutlined />}
        loading={updateMutation.isPending}
        onClick={() => updateMutation.mutate({ resetDismissed: true })}
        shape="round"
        size="middle"
      >
        {`${t.onboardingTitle} · ${checklist.completedCount}/${checklist.totalCount}`}
      </Button>
    )
  }

  const percent =
    checklist.totalCount > 0
      ? Math.round((checklist.completedCount / checklist.totalCount) * 100)
      : 0

  return (
    <section aria-label={t.onboardingTitle} className="onboarding-card soha-solid-surface">
      <div className="onboarding-card-header">
        <div>
          <h2 className="onboarding-card-title">{t.onboardingTitle}</h2>
          <p className="onboarding-card-subtitle">
            {checklist.allCompleted ? t.onboardingAllCompleted : t.onboardingSubtitle}
          </p>
        </div>
        <Button
          disabled={updateMutation.isPending}
          onClick={() => updateMutation.mutate({ dismissed: true })}
          size="small"
          type="text"
        >
          {t.onboardingDismiss}
        </Button>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Progress
          percent={percent}
          showInfo={false}
          size="small"
          status={checklist.allCompleted ? 'success' : 'active'}
          style={{ flex: 1, margin: 0 }}
        />
        <span className="tabular-nums" style={{ fontSize: 12, color: 'var(--soha-text-secondary)' }}>
          {checklist.completedCount}/{checklist.totalCount}
        </span>
      </div>

      <ul className="onboarding-step-list">
        {checklist.steps.map((step) => {
          const copy = resolveStepCopy(step, t)
          return (
            <li
              className={`onboarding-step-item${step.completed ? ' is-completed' : ''}`}
              key={step.key}
            >
              <div className="onboarding-step-main">
                <span className="onboarding-step-icon" aria-hidden="true">
                  {step.completed ? <CheckCircleFilled /> : <ClockCircleOutlined />}
                </span>
                <div className="onboarding-step-copy">
                  <span className="onboarding-step-name">
                    <span>{copy.title}</span>
                    {step.completed ? (
                      <Tag color={step.verificationSource === 'system' ? 'green' : 'default'}>
                        {step.verificationSource === 'system'
                          ? t.onboardingVerifiedBySystem
                          : t.onboardingVerifiedManually}
                      </Tag>
                    ) : step.optional ? (
                      <Tag>{t.onboardingOptional}</Tag>
                    ) : null}
                  </span>
                  <span className="onboarding-step-desc">{copy.description}</span>
                </div>
              </div>
              <div className="onboarding-step-actions">
                {!step.completed && step.verificationSource === 'manual' ? (
                  <Button
                    icon={<CheckOutlined />}
                    loading={
                      updateMutation.isPending &&
                      updateMutation.variables?.markStepCompleted === step.key
                    }
                    onClick={() => updateMutation.mutate({ markStepCompleted: step.key })}
                    size="small"
                  >
                    {t.onboardingMarkComplete}
                  </Button>
                ) : null}
                {!step.completed ? (
                  <Button
                    icon={<ArrowRightOutlined />}
                    iconPlacement="end"
                    onClick={() => navigate(copy.route)}
                    size="small"
                    type="primary"
                  >
                    {copy.action}
                  </Button>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
