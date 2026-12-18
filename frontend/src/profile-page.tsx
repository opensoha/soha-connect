import { useEffect, useState } from 'react'
import { EditOutlined, KeyOutlined, LogoutOutlined, UserOutlined } from '@ant-design/icons'
import { Alert, App, Avatar, Button, Form, Input, Modal, Result, Select, Skeleton, Tag } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useOutletContext } from 'react-router-dom'
import { changePassword, getProfile, logoutServer, updateProfile } from '@/api'
import { useText } from '@/i18n'
import { clearHostSession } from '@/native/host'
import { Page, SettingRow, readableError } from '@/pages'
import { AccountSecuritySection } from '@/portal/account-security-section'
import { useAppStore } from '@/store'
import { avatarURL, type ProfileUpdate } from '@/types'

type ProfileOutletContext = {
  logout?: () => Promise<void>
} | null

export function ProfilePage() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const outletContext = useOutletContext<ProfileOutletContext>()
  const { message } = App.useApp()
  const text = useText()
  const [editModalOpen, setEditModalOpen] = useState(false)
  const [passwordModalOpen, setPasswordModalOpen] = useState(false)
  const session = useAppStore((state) => state.session)
  const clearSession = useAppStore((state) => state.clearSession)
  const updateSummary = useAppStore((state) => state.updateProfileSummary)

  const handleLogout = async () => {
    if (outletContext?.logout) {
      await outletContext.logout()
      return
    }
    let remoteFailed = false
    try {
      await logoutServer()
    } catch {
      remoteFailed = true
    }
    try {
      await clearHostSession()
    } catch {
      remoteFailed = true
    }
    clearSession()
    queryClient.clear()
    if (remoteFailed) message.warning(text.signOutFailed)
    navigate('/login', { replace: true })
  }
  const profileQuery = useQuery({
    queryKey: ['auth', 'profile'],
    queryFn: getProfile,
  })
  const profile = profileQuery.data
  const { hash } = useLocation()
  useEffect(() => {
    if (profile && hash === '#security') {
      document.getElementById('security')?.scrollIntoView({ block: 'start' })
    }
  }, [hash, profile])
  const updateMutation = useMutation({
    mutationFn: updateProfile,
    onSuccess: (updated) => {
      updateSummary(updated)
      queryClient.setQueryData(['auth', 'profile'], updated)
      setEditModalOpen(false)
      message.success(text.profileSaved)
    },
    onError: (error) => message.error(readableError(error, text)),
  })
  const passwordMutation = useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      changePassword(input.currentPassword, input.newPassword),
    onSuccess: () => {
      setPasswordModalOpen(false)
      message.success(text.passwordChanged)
    },
    onError: (error) => message.error(readableError(error, text)),
  })

  if (profileQuery.isLoading) {
    return (
      <Page hideHeader title={text.profile}>
        <Skeleton active paragraph={{ rows: 8 }} />
      </Page>
    )
  }
  if (profileQuery.isError || !profile) {
    return (
      <Page hideHeader title={text.profile}>
        <Result
          extra={
            <div style={{ display: 'inline-flex', gap: 8 }}>
              <Button onClick={() => void profileQuery.refetch()}>
                {text.retry}
              </Button>
              <Button
                className="profile-logout-btn"
                danger
                icon={<LogoutOutlined />}
                onClick={() => void handleLogout()}
              >
                {text.logout}
              </Button>
            </div>
          }
          status="error"
          title={text.offlineTitle}
        />
      </Page>
    )
  }

  const hasPasswordIdentity = profile.identities.some(
    (identity) => identity.providerType === 'password',
  )
  const linkedSources =
    profile.identities
      .map(
        (identity) =>
          identity.displayName || identity.providerId || identity.providerType,
      )
      .join(', ') || text.noValue

  return (
    <Page hideHeader title={text.profile}>
      <section className="profile-summary workspace-card">
        <Avatar
          icon={<UserOutlined />}
          size={64}
          src={profile.avatarUrl || avatarURL(session?.user)}
        />
        <div className="profile-summary-meta">
          <h2>{profile.displayName || profile.username}</h2>
          <p>{profile.email}</p>
          <div className="profile-summary-badges">
            <Tag color="success">{profile.status}</Tag>
            {profile.roles.map((role) => (
              <Tag key={role}>{role}</Tag>
            ))}
          </div>
        </div>
        <div className="profile-summary-actions">
          <Button
            className="profile-logout-btn"
            danger
            icon={<LogoutOutlined />}
            onClick={() => void handleLogout()}
            shape="round"
          >
            {text.logout}
          </Button>
        </div>
      </section>

      <div className="settings-group">
        <div className="settings-group-label">{text.profileAccountGroup}</div>
        <section className="settings-section settings-group-card">
          <SettingRow label={text.username}>
            <span className="settings-value-text">{profile.username}</span>
          </SettingRow>
          <SettingRow label={text.teams}>
            <span className="settings-value-text">{profile.teams.join(', ') || text.noValue}</span>
          </SettingRow>
          <SettingRow label={text.projects}>
            <span className="settings-value-text">{profile.projects.join(', ') || text.noValue}</span>
          </SettingRow>
          <SettingRow label={text.identities}>
            <span className="settings-value-text">{linkedSources}</span>
          </SettingRow>
        </section>
      </div>

      <div className="settings-group">
        <div className="settings-group-label">{text.profileManageGroup}</div>
        <section className="settings-section settings-group-card">
          <SettingRow description={profile.email} label={text.edit}>
            <Button
              icon={<EditOutlined />}
              onClick={() => setEditModalOpen(true)}
              shape="round"
            >
              {text.profileEditAction}
            </Button>
          </SettingRow>
          <SettingRow
            description={!hasPasswordIdentity ? text.externalPassword : undefined}
            label={text.changePassword}
          >
            {hasPasswordIdentity ? (
              <Button
                icon={<KeyOutlined />}
                onClick={() => setPasswordModalOpen(true)}
                shape="round"
              >
                {text.profilePasswordAction}
              </Button>
            ) : (
              <Tag>{text.externalPassword}</Tag>
            )}
          </SettingRow>
        </section>
      </div>

      <AccountSecuritySection />

      {editModalOpen ? (
        <ProfileEditModal
          onCancel={() => setEditModalOpen(false)}
          onSubmit={(values) => updateMutation.mutate(values)}
          pending={updateMutation.isPending}
          profile={profile}
        />
      ) : null}

      {passwordModalOpen ? (
        <ProfilePasswordModal
          hasPasswordIdentity={hasPasswordIdentity}
          onCancel={() => setPasswordModalOpen(false)}
          onSubmit={(values) => passwordMutation.mutate(values)}
          pending={passwordMutation.isPending}
          username={profile.username}
        />
      ) : null}
    </Page>
  )
}

function ProfileEditModal({
  profile,
  pending,
  onCancel,
  onSubmit,
}: {
  profile: NonNullable<Awaited<ReturnType<typeof getProfile>>>
  pending: boolean
  onCancel: () => void
  onSubmit: (values: ProfileUpdate) => void
}) {
  const text = useText()
  const [form] = Form.useForm<ProfileUpdate>()
  useEffect(() => {
    form.setFieldsValue({
      displayName: profile.displayName,
      email: profile.email,
      phone: profile.phone,
      avatarUrl: profile.avatarUrl,
      avatarFit: profile.avatarFit || 'cover',
    })
  }, [form, profile])

  return (
    <Modal
      cancelText={text.cancel}
      confirmLoading={pending}
      okText={text.save}
      onCancel={onCancel}
      onOk={() => form.submit()}
      open
      title={text.profileEditModalTitle}
    >
      <Form form={form} layout="vertical" onFinish={onSubmit} requiredMark={false}>
        <div className="form-grid">
          <Form.Item
            label={text.displayName}
            name="displayName"
            rules={[{ required: true, message: text.displayName }]}
          >
            <Input autoComplete="name" />
          </Form.Item>
          <Form.Item
            label={text.email}
            name="email"
            rules={[{ required: true, type: 'email', message: text.email }]}
          >
            <Input autoComplete="email" type="email" />
          </Form.Item>
          <Form.Item label={text.phone} name="phone">
            <Input autoComplete="tel" />
          </Form.Item>
          <Form.Item label={text.avatarFit} name="avatarFit">
            <Select
              options={[
                { label: text.avatarCover, value: 'cover' },
                { label: text.avatarContain, value: 'contain' },
              ]}
            />
          </Form.Item>
          <Form.Item className="span-two" label={text.avatarUrl} name="avatarUrl">
            <Input autoComplete="photo" type="url" />
          </Form.Item>
        </div>
      </Form>
    </Modal>
  )
}

function ProfilePasswordModal({
  username,
  hasPasswordIdentity,
  pending,
  onCancel,
  onSubmit,
}: {
  username: string
  hasPasswordIdentity: boolean
  pending: boolean
  onCancel: () => void
  onSubmit: (values: { currentPassword: string; newPassword: string }) => void
}) {
  const text = useText()
  const [form] = Form.useForm<{
    currentPassword: string
    newPassword: string
    confirmPassword: string
  }>()

  return (
    <Modal
      cancelText={text.cancel}
      confirmLoading={pending}
      okButtonProps={{ disabled: !hasPasswordIdentity }}
      okText={text.changePassword}
      onCancel={onCancel}
      onOk={() => form.submit()}
      open
      title={text.profilePasswordModalTitle}
    >
      {!hasPasswordIdentity ? (
        <Alert showIcon title={text.externalPassword} type="info" />
      ) : (
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) =>
            onSubmit({
              currentPassword: values.currentPassword,
              newPassword: values.newPassword,
            })
          }
          requiredMark={false}
        >
          <input
            autoComplete="username"
            hidden
            name="username"
            readOnly
            type="text"
            value={username}
          />
          <Form.Item
            label={text.currentPassword}
            name="currentPassword"
            rules={[{ required: true, message: text.currentPassword }]}
          >
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Form.Item
            label={text.newPassword}
            name="newPassword"
            rules={[{ required: true, min: 8, message: text.newPassword }]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            dependencies={['newPassword']}
            label={text.confirmPassword}
            name="confirmPassword"
            rules={[
              { required: true, message: text.confirmPassword },
              ({ getFieldValue }) => ({
                validator: (_, value) =>
                  !value || getFieldValue('newPassword') === value
                    ? Promise.resolve()
                    : Promise.reject(new Error(text.passwordMismatch)),
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      )}
    </Modal>
  )
}
