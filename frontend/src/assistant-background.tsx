import { BookOutlined, FolderOpenOutlined } from "@ant-design/icons";
import { useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Checkbox,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Typography,
} from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AIMemoryRecord,
  AIMemoryPolicy,
  WorkbenchSession,
  WorkbenchModelPreferences,
} from "@opensoha/contracts/gen/ts/sohaapi";
import { assistantApi } from "@/assistant-api";
import { useAppStore } from "@/store";

export { ModelPickerPopover as AssistantModel } from "@/assistant/model-picker-popover";
export {
  ContextUsagePopover as AssistantContextUsage,
  MessageBackground,
  TaskUsage,
} from "@/assistant/context-usage-popover";

const memoryReadEnabled = (policy?: AIMemoryPolicy) => Boolean(policy?.enabled && (policy.readEnabled ?? policy.enabled));
const memoryWriteEnabled = (policy?: AIMemoryPolicy) => Boolean(policy?.enabled && (policy.writeEnabled ?? policy.enabled));

export type AssistantBackgroundSelection = {
  modelPreferences?: WorkbenchModelPreferences;
  knowledgeBaseIds?: string[];
  memoryIds?: string[];
};

export function sessionBackground(
  metadata?: WorkbenchSession["metadata"],
): AssistantBackgroundSelection {
  const model = metadata?.modelPreferences;
  const knowledge = metadata?.knowledgeContext;
  return {
    modelPreferences:
      model && typeof model === "object"
        ? {
            ...(typeof model.publicModel === "string"
              ? { publicModel: model.publicModel.slice(0, 256) }
              : {}),
            ...(model.reasoningEffort ? { reasoningEffort: model.reasoningEffort } : {}),
          }
        : undefined,
    knowledgeBaseIds:
      knowledge &&
      typeof knowledge === "object" &&
      "enabled" in knowledge &&
      knowledge.enabled === true &&
      "knowledgeBaseIds" in knowledge &&
      Array.isArray(knowledge.knowledgeBaseIds)
        ? knowledge.knowledgeBaseIds
            .filter(
              (value): value is string =>
                typeof value === "string" && value.length <= 256,
            )
            .slice(0, 20)
        : [],
  };
}

export function AssistantBackgroundModals({
  selection,
  onChange,
  mode = "heya",
  knowledgeOpen,
  onKnowledgeOpenChange,
  memoryOpen,
  onMemoryOpenChange,
}: {
  mode?: "chat" | "heya";
  selection: AssistantBackgroundSelection;
  onChange: (value: AssistantBackgroundSelection) => void;
  knowledgeOpen: boolean;
  onKnowledgeOpenChange: (open: boolean) => void;
  memoryOpen: boolean;
  onMemoryOpenChange: (open: boolean) => void;
}) {
  const bootstrap = useAppStore((state) => state.bootstrap);
  const owner = bootstrap?.currentUser.userId;
  const permissions = bootstrap?.permissionSnapshot.permissionKeys ?? [];
  const knowledge = useQuery({
    queryKey: ["assistant-knowledge", owner],
    queryFn: assistantApi.knowledgeBases,
    enabled: knowledgeOpen && permissions.includes("ai.knowledge.view"),
  });
  const patch = (values: Partial<AssistantBackgroundSelection>) =>
    onChange({ ...selection, ...values });
  return (
    <>
      <Modal
        open={knowledgeOpen}
        title="知识库"
        onCancel={() => onKnowledgeOpenChange(false)}
        footer={<Button onClick={() => onKnowledgeOpenChange(false)}>完成</Button>}
      >
        <Typography.Paragraph type="secondary">
          选择本次对话参考的知识库，仅影响当前会话；实际使用范围以回复来源为准。
        </Typography.Paragraph>
        <Space orientation="vertical" style={{ width: "100%" }}>
          <Typography.Text strong>知识库</Typography.Text>
          <Select
            aria-label="知识库"
            mode="multiple"
            maxCount={20}
            style={{ width: "100%" }}
            value={selection.knowledgeBaseIds ?? []}
            options={(knowledge.data ?? [])
              .filter((base) => base.status === "active")
              .map((base) => ({ value: base.id, label: base.name }))}
            onChange={(knowledgeBaseIds: string[]) =>
              patch({ knowledgeBaseIds })
            }
            disabled={!permissions.includes("ai.knowledge.view")}
          />
          {knowledge.isError ? (
            <Alert type="error" title="背景读取失败，请核对权限后重新打开。" />
          ) : null}
        </Space>
      </Modal>
      {memoryOpen ? (
        <MemoryEditor
          mode={mode}
          selection={selection.memoryIds ?? []}
          onChange={(memoryIds) => patch({ memoryIds })}
          onClose={() => onMemoryOpenChange(false)}
        />
      ) : null}
    </>
  );
}

export function AssistantBackground({
  selection,
  onChange,
  mode = "heya",
}: {
  mode?: "chat" | "heya";
  selection: AssistantBackgroundSelection;
  onChange: (value: AssistantBackgroundSelection) => void;
}) {
  const bootstrap = useAppStore((state) => state.bootstrap);
  const permissions = bootstrap?.permissionSnapshot.permissionKeys ?? [];
  const [open, setOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  return (
    <>
      <Button
        type="text"
        icon={<FolderOpenOutlined />}
        onClick={() => setOpen(true)}
      >
        知识库
      </Button>
      {permissions.includes("ai.memory.view") ? (
        <Button
          type="text"
          icon={<BookOutlined />}
          onClick={() => setMemoryOpen(true)}
        >
          个人记忆
          {selection.memoryIds?.length
            ? ` · ${selection.memoryIds.length}`
            : ""}
        </Button>
      ) : null}
      <AssistantBackgroundModals
        knowledgeOpen={open}
        memoryOpen={memoryOpen}
        mode={mode}
        onChange={onChange}
        onKnowledgeOpenChange={setOpen}
        onMemoryOpenChange={setMemoryOpen}
        selection={selection}
      />
    </>
  );
}

export function hasMemoryDegradation(value: unknown): boolean {
  const record = (input: unknown): Record<string, unknown> => input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const root = record(value);
  return [root, record(root.metadata), record(root.output), record(root.sessionPatch)].some(item =>
    item.memoryStatus === "degraded" || [item, record(item.contextSnapshot), record(item.contextEnvelope)].some(snapshot =>
      Array.isArray(snapshot.truncations) && snapshot.truncations.includes("memory_unavailable"),
    ),
  );
}

export function MemoryEditor({
  selection,
  onChange,
  onClose,
  initial,
  mode = "heya",
}: {
  mode?: "chat" | "heya";
  selection: string[];
  onChange: (ids: string[]) => void;
  onClose: () => void;
  initial?: { fact: string; refs: string[] };
}) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const bootstrap = useAppStore((state) => state.bootstrap);
  const owner = bootstrap?.currentUser.userId;
  const canWrite =
    bootstrap?.permissionSnapshot.permissionKeys.includes("ai.memory.update") ??
    false;
  const [fact, setFact] = useState(initial?.fact.slice(0, 2000) ?? "");
  const [editing, setEditing] = useState<AIMemoryRecord>();
  const [policyKey, setPolicyKey] = useState<string>();
  const records = useQuery({
    queryKey: ["assistant-memory", owner],
    queryFn: assistantApi.memories,
    refetchInterval: 3000,
  });
  useEffect(() => {
    const quarantined = new Set(records.data?.filter(record => record.quarantined).map(record => record.id));
    const allowed = selection.filter(id => !quarantined.has(id));
    if (allowed.length !== selection.length) onChange(allowed);
  }, [records.data, selection, onChange]);
  const policies = useQuery({
    queryKey: ["assistant-memory-policies", owner],
    queryFn: assistantApi.memoryPolicies,
  });
  const activePolicies = (policies.data ?? []).filter(
    (policy) =>
      (!policies.data?.some(item => item.ownerId === owner && item.mode === mode) || (policy.ownerId === owner && policy.mode === mode)) &&
      memoryWriteEnabled(policy) &&
      (!policy.mode || policy.mode === mode) &&
      (!policy.ownerId || policy.ownerId === owner) &&
      policy.ownerTypes.includes("user"),
  );
  const policy =
    activePolicies.find((item) => `${item.id}:${item.version}` === policyKey) ??
    activePolicies[0];
  const personalPolicy = policies.data?.find(item => item.ownerId === owner && item.mode === mode);
  const effectivePolicy = personalPolicy ?? policies.data?.find(item => !item.ownerId && (!item.mode || item.mode === mode) && item.enabled);
  const changePolicy = useMutation({
    mutationFn: (change: {readEnabled?: boolean; writeEnabled?: boolean; automatic?: boolean}) => assistantApi.saveMemoryPolicy({
      id: personalPolicy?.id ?? `personal-${mode}`, name: `${mode} 个人记忆`, mode,
      ttlDays: Math.max(1, Math.round((personalPolicy?.defaultTtl ?? 30 * 864e11) / 864e11)),
      consentMode: change.automatic === true ? "automatic" : change.automatic === false ? "explicit" : personalPolicy?.explicitWriteOnly === false ? "automatic" : "explicit",
      readEnabled: change.readEnabled ?? memoryReadEnabled(effectivePolicy),
      writeEnabled: change.writeEnabled ?? memoryWriteEnabled(effectivePolicy),
    }),
    onSuccess: async (_, change) => {
      if (change.readEnabled === false) onChange([]);
      await client.invalidateQueries({queryKey: ["assistant-memory-policies", owner]});
      message.success("授权已更新；关闭后停止后续使用，历史对话保留。");
    },
  });
  const save = useMutation({
    mutationFn: async () => {
      if (!owner || !policy || !fact.trim() || !canWrite ||
          (editing && records.data?.find(record => record.id === editing.id)?.quarantined))
        throw new Error("需要有效个人记忆策略与写入权限。");
      const now = new Date();
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(`user:${owner}`),
      );
      const scopeHash =
        "sha256:" +
        Array.from(new Uint8Array(digest), (value) =>
          value.toString(16).padStart(2, "0"),
        ).join("");
      return assistantApi.saveMemory({
        policyId: policy.id,
        policyVersion: policy.version,
        record: {
          id: editing?.id ?? crypto.randomUUID(),
          ownerType: "user",
          ownerId: owner,
          scopeHash,
          fact: fact.trim(),
          sourceType: "explicit_user",
          sourceRefs: editing?.sourceRefs ?? initial?.refs ?? [],
          confidence: 1,
          validFrom: now.toISOString(),
          expiresAt: new Date(
            now.getTime() + policy.defaultTtl / 1e6,
          ).toISOString(),
          policyVersion: policy.version,
          status: "active",
          createdAt: editing?.createdAt ?? now.toISOString(),
        },
      });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["assistant-memory", owner] });
      setEditing(undefined);
      setFact("");
      message.success("个人记忆已接收；同步状态以列表为准。");
    },
  });
  const remove = useMutation({
    mutationFn: assistantApi.deleteMemory,
    onSuccess: async (_, id) => {
      onChange(selection.filter((item) => item !== id));
      if (editing?.id === id) { setEditing(undefined); setFact(""); }
      await client.invalidateQueries({ queryKey: ["assistant-memory", owner] });
    },
  });
  const recordMode = (record: AIMemoryRecord) => policies.data?.find(item => item.id === record.policyId)?.mode;
  return (
    <Modal
      open
      title="个人记忆"
      onCancel={onClose}
      footer={<Space><Button disabled={!selection.length} onClick={() => onChange([])}>清空本次选择</Button><Button onClick={onClose}>完成</Button></Space>}
    >
      <Typography.Paragraph type="secondary">
        Chat 仅显式保存；Heya 自动记忆需主动启用。勾选本人另一入口的记忆后，共享至本次会话；默认不跨入口选择。删除或撤权立即停止后续使用，后台传播状态如下，历史对话保留。关闭记忆不影响普通聊天。
      </Typography.Paragraph>
      {canWrite ? <Space orientation="vertical">
        <Typography.Text>{mode === "chat" ? "Chat" : "Heya"} 记忆授权</Typography.Text>
        <Space>允许读取<Switch aria-label="允许读取记忆" checked={memoryReadEnabled(effectivePolicy)} disabled={changePolicy.isPending || policies.isError} onChange={readEnabled => changePolicy.mutate({readEnabled})} /></Space>
        <Space>允许写入<Switch aria-label="允许写入记忆" checked={memoryWriteEnabled(effectivePolicy)} disabled={changePolicy.isPending || policies.isError} onChange={writeEnabled => changePolicy.mutate({writeEnabled})} /></Space>
        {mode === "heya" ? <Space>自动记忆（主动授权）<Switch aria-label="Heya 自动记忆" checked={Boolean(personalPolicy?.enabled && personalPolicy.explicitWriteOnly === false)} disabled={changePolicy.isPending || policies.isError} onChange={automatic => changePolicy.mutate({automatic})} /></Space> : null}
      </Space> : null}
      {records.isError || policies.isError ? (
        <Alert type="error" title="记忆读取失败或当前不可用。" />
      ) : null}
      {(records.data ?? [])
        .filter(
          (record) =>
            record.ownerType === "user" &&
            record.ownerId === owner,
        )
        .map((record) => (
          <div key={record.id} style={{ marginBottom: 16 }}>
            <Typography.Text type="secondary">{recordMode(record) === "chat" ? "Chat" : recordMode(record) === "heya" ? "Heya" : "历史共享"} · 同步状态：{({pending: "保存中", synced: "已同步", delete_pending: "已禁用，删除传播中", deleted: "已删除", error: "外部同步失败，使用前仍校验权限与来源", disabled: "未同步至外部记忆"} as Record<string, string>)[record.syncStatus ?? ""] ?? "历史记录"}</Typography.Text>
            {record.quarantined ? <Alert type="warning" title="已隔离，待核对" description={record.quarantineReason || "此条记忆暂不可引用或改正，请核对来源；可删除。"} /> : null}
            {record.status === "deleted" || record.deletedAt ? <Typography.Paragraph>已停止使用此条记忆。</Typography.Paragraph> : <>
            <Checkbox
              checked={selection.includes(record.id)}
              disabled={
                record.quarantined === true || record.status !== "active" || Boolean(record.deletedAt) || !record.expiresAt || Date.parse(record.expiresAt) <= Date.now() || Date.parse(record.validFrom) > Date.now() || (personalPolicy !== undefined && !memoryReadEnabled(personalPolicy)) ||
                !(policies.data ?? []).some(
                  (policy) =>
                    memoryReadEnabled(policy) &&
                    policy.id === record.policyId &&
                    policy.version === record.policyVersion,
                )
              }
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...new Set([...selection, record.id])].slice(0, 20)
                    : selection.filter((id) => id !== record.id),
                )
              }
            >
              {record.fact}
            </Checkbox>
            <Typography.Paragraph type="secondary">
              有效期至{" "}
              {record.expiresAt
                ? new Date(record.expiresAt).toLocaleString()
                : "未知"}
            </Typography.Paragraph>
            <Typography.Paragraph type="secondary">来源：{record.sourceRefs?.length ? record.sourceRefs.join(" · ") : "用户明确提供"}</Typography.Paragraph>
            {Object.entries(record.sourceHashes ?? {}).map(([source, hash]) => <Typography.Paragraph key={source} type="secondary">来源校验：{source} · {hash}</Typography.Paragraph>)}
            {recordMode(record) && recordMode(record) !== mode ? <Typography.Paragraph type="secondary">请到 {recordMode(record) === "heya" ? "Heya" : "Chat"} 入口改正，保留原记忆范围。</Typography.Paragraph> : null}
            {canWrite ? (
              <Space>
                <Button
                  size="small"
                  disabled={record.quarantined === true || Boolean(recordMode(record) && recordMode(record) !== mode)}
                  title={recordMode(record) && recordMode(record) !== mode ? `请到 ${recordMode(record) === "heya" ? "Heya" : "Chat"} 入口改正，保留原记忆范围` : undefined}
                  onClick={() => {
                    setEditing(record);
                    setFact(record.fact);
                    setPolicyKey(`${record.policyId}:${record.policyVersion}`);
                  }}
                >
                  改正
                </Button>
                <Popconfirm
                  title="删除这条个人记忆？"
                  onConfirm={() => remove.mutateAsync(record.id)}
                >
                  <Button size="small" danger disabled={remove.isPending}>
                    删除
                  </Button>
                </Popconfirm>
              </Space>
            ) : null}
            </>}
          </div>
        ))}
      {canWrite ? (
        <Space orientation="vertical" style={{ width: "100%" }}>
          <Input.TextArea
            aria-label="记忆内容"
            value={fact}
            maxLength={2000}
            rows={4}
            onChange={(event) => setFact(event.target.value)}
          />
          <Select
            aria-label="记忆保留策略"
            style={{ width: "100%" }}
            value={policy ? `${policy.id}:${policy.version}` : undefined}
            onChange={setPolicyKey}
            options={activePolicies.map((policy) => ({
              value: `${policy.id}:${policy.version}`,
              label: `${policy.id} · ${Math.round(policy.defaultTtl / 864e11)} 天`,
            }))}
          />
          <Button
            type="primary"
            disabled={
              !policy || !fact.trim() || records.isError || policies.isError || Boolean(editing && records.data?.find(record => record.id === editing.id)?.quarantined)
            }
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            确认保存个人记忆
          </Button>
        </Space>
      ) : null}
      {save.isError || remove.isError || changePolicy.isError ? (
        <Alert
          type="error"
          title="记忆变更未确认，请核对最新状态；输入已保留。"
        />
      ) : null}
    </Modal>
  );
}
