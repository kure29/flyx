import { useEffect, useState } from "react";
import toast from "react-hot-toast";

import {
  getTunnelEntryFailover,
  saveTunnelEntryFailover,
  type TunnelEntryFailoverConfig,
} from "@/api";
import { extractApiErrorMessage } from "@/api/error-message";
import { useI18n } from "@/i18n";
import { Button } from "@/shadcn-bridge/heroui/button";
import { Input } from "@/shadcn-bridge/heroui/input";
import {
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
} from "@/shadcn-bridge/heroui/modal";

export function EntryFailoverModal({
  tunnelId,
  onClose,
}: {
  tunnelId: number;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [config, setConfig] = useState<TunnelEntryFailoverConfig>();
  const [form, setForm] = useState({
    domain: "",
    zoneId: "",
    apiToken: "",
    port: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState({ resetForm: true });
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;

    getTunnelEntryFailover(tunnelId)
      .then((res) => {
        if (!current) return;
        if (res.code !== 0 || !res.data) {
          setError(res.msg || t("读取入口切换配置失败"));

          return;
        }
        setConfig(res.data);
        if (reload.resetForm) {
          setForm({
            domain: res.data.domain ?? "",
            zoneId: res.data.zoneId ?? "",
            apiToken: "",
            port: res.data.port ? String(res.data.port) : "",
          });
        }
      })
      .catch((err) => {
        if (current) {
          setError(extractApiErrorMessage(err, t("读取入口切换配置失败")));
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });

    return () => {
      current = false;
    };
  }, [tunnelId, reload, t]);

  const refresh = (resetForm: boolean) => {
    setError("");
    setLoading(true);
    setReload({ resetForm });
  };

  const save = async (enabled: boolean) => {
    setError("");
    setSaving(true);
    try {
      const res = await saveTunnelEntryFailover(
        enabled
          ? { tunnelId, enabled, ...form, port: Number(form.port) }
          : { tunnelId, enabled },
      );

      if (res.code === 0) {
        toast.success(t("保存成功"));
        refresh(true);
      } else {
        setError(res.msg || t("保存失败"));
      }
    } catch (err) {
      setError(extractApiErrorMessage(err, t("保存失败")));
    } finally {
      setSaving(false);
    }
  };

  const state = config?.state;
  const port = Number(form.port);
  const setField = (key: keyof typeof form, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const valid =
    form.domain.trim() &&
    form.zoneId.trim() &&
    (form.apiToken.trim() ||
      (config?.enabled &&
        config.zoneId === form.zoneId.trim().toLowerCase())) &&
    Number.isInteger(port) &&
    port > 0 &&
    port <= 65535;

  return (
    <Modal
      isOpen
      scrollBehavior="inside"
      size="lg"
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <ModalContent>
        <ModalHeader>{t("入口自动切换")}</ModalHeader>
        <ModalBody>
          <p className="text-sm text-default-600">
            {t(
              "使用一条专用的 Cloudflare DNS-only A 记录。当前入口连续两次 TCP 探测失败后，才切换到健康的备用入口。",
            )}
          </p>
          {error && (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          )}
          {config && (
            <>
              <Input
                isDisabled={loading || saving}
                label={t("入口域名")}
                placeholder="entry.example.com"
                value={form.domain}
                onChange={(event) => setField("domain", event.target.value)}
              />
              <Input
                isDisabled={loading || saving}
                label="Cloudflare Zone ID"
                value={form.zoneId}
                onChange={(event) => setField("zoneId", event.target.value)}
              />
              <Input
                description={
                  config.enabled ? t("留空保留已保存的令牌") : undefined
                }
                isDisabled={loading || saving}
                label="Cloudflare API Token"
                type="password"
                value={form.apiToken}
                onChange={(event) => setField("apiToken", event.target.value)}
              />
              <Input
                description={t("填写在所有入口使用相同端口的一条启用转发规则")}
                isDisabled={loading || saving}
                label={t("TCP 探测端口")}
                max={65535}
                min={1}
                type="number"
                value={form.port}
                onChange={(event) => setField("port", event.target.value)}
              />
            </>
          )}
          {config?.enabled && (
            <div className="space-y-1 border-t border-divider pt-3 text-sm">
              <p>
                {t("当前 DNS 入口")} {state?.activeIP ?? "–"}
              </p>
              {state?.lastCheckAt && (
                <p>
                  {t("最近检查")} {new Date(state.lastCheckAt).toLocaleString()}
                </p>
              )}
              {state?.lastSwitchAt && (
                <p>
                  {t("最近切换")}{" "}
                  {new Date(state.lastSwitchAt).toLocaleString()}
                </p>
              )}
              {state?.entries?.map((entry) => (
                <div key={entry.nodeId} className="flex justify-between gap-3">
                  <span>
                    {entry.name} · {entry.ip}
                  </span>
                  <span
                    className={entry.reachable ? "text-success" : "text-danger"}
                  >
                    {entry.reachable ? t("可达") : t("不可达")}
                  </span>
                </div>
              ))}
              {state?.error && <p className="text-warning">{state.error}</p>}
            </div>
          )}
        </ModalBody>
        <ModalFooter className="flex-wrap">
          <Button
            isDisabled={loading || saving}
            variant="light"
            onPress={() => refresh(config === undefined)}
          >
            {t("刷新状态")}
          </Button>
          {config?.enabled && (
            <Button
              color="danger"
              isDisabled={loading || saving}
              variant="light"
              onPress={() => void save(false)}
            >
              {t("停用")}
            </Button>
          )}
          <Button
            color="primary"
            isDisabled={!config || !valid || loading}
            isLoading={saving}
            onPress={() => void save(true)}
          >
            {t("保存")}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
