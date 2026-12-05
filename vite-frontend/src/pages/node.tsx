import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import toast from "react-hot-toast";
import { useNavigate } from "react-router-dom";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  LayoutGrid,
  List,
  Table2,
} from "lucide-react";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  type DragEndEvent,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";

import { Alert } from "@/shadcn-bridge/heroui/alert";
import { Progress } from "@/shadcn-bridge/heroui/progress";
import {
  createNode,
  getNodeList,
  getInboundList,
  getTunnelList,
  updateNode,
  deleteNode,
  getNodeInstallCommands,
  updateNodeOrder,
  batchDeleteNodes,
  upgradeNode,
  batchUpgradeNodes,
  getNodeReleases,
  rollbackNode,
  getPeerRemoteUsageList,
  dismissNodeExpiryReminder,
  probeNodeLatency,
  getNodeMonthTraffic,
  type ReleaseChannel,
} from "@/api";
import { RouteModal } from "@/components/route-modal";
import { LatencyTrendModal } from "@/components/lazy-charts";
import { LatencyTargetsModal } from "@/pages/node/latency-targets-modal";
import { PageLoadingState } from "@/components/page-state";
import { ActionSheet } from "@/components/action-sheet";
import { useI18n } from "@/i18n";
import {
  EmptyHint,
  FilterPills,
  PageHeader,
  PageShell,
  PageTabs,
  PageToolbar,
  ToolbarButton,
  ToolbarSelect,
  SelectionBar,
  ViewModeSwitch,
} from "@/components/page-kit";
import { GroupHeader, groupItems, useCollapsed } from "@/pages/inbound/group";
import { getRemoteSyncErrorMessage } from "@/pages/node/display";
import { NodeTuneModal } from "@/pages/node/tune-modal";
import { NodeBillingModal } from "@/pages/node/billing-modal";
import { NodePortMuxModal } from "@/pages/node/port-mux-modal";
import { copyWithToast } from "@/utils/clipboard";
import {
  formatNodeRenewalTime,
  getNodeRenewalCycleLabel,
} from "@/pages/node/renewal";
import { useNodeOfflineTimers } from "@/pages/node/use-node-offline-timers";
import { applyNodeRealtimeBatch } from "@/pages/node/realtime-state";
import {
  useNodeRealtime,
  type NodeRealtimeMessage,
} from "@/pages/node/use-node-realtime";
import {
  markPageCached,
  pageCached,
  useCachedState,
} from "@/hooks/use-cached-state";
import { useVisiblePolling } from "@/hooks/use-visible-polling";
import { latestProbe } from "@/utils/latest-probe";
import { useLocalStorageState } from "@/hooks/use-local-storage-state";
import { loadStoredOrder, saveOrder } from "@/utils/order-storage";
import {
  Node,
  NodeForm,
  NodeTab,
  RemoteUsageNode,
  NodeFilterMode,
} from "@/pages/node/types";
import {
  getNodeReminderEnabled,
  getNodeExpiryMeta,
  mergeNodeRealtimeState,
} from "@/pages/node/helpers";
import { NodeFormModal } from "@/pages/node/node-form-modal";
import {
  BatchDeleteNodesModal,
  DeleteNodeModal,
  RollbackNodeModal,
} from "@/pages/node/confirm-modals";
import {
  InstallCommandModal,
  type InstallCommands,
  UpgradeNodeModal,
} from "@/pages/node/agent-modals";
import { NodeFilterModal } from "@/pages/node/filter-modal";
import { NodeRow } from "@/pages/node/node-row";
import {
  NodeCard,
  NodeTable,
  getNodeMonthBytes,
  getNodePrimaryLatencyMs,
  nodeNeedsAttention,
  type NodeBizCount,
  type NodeGroupMode,
  type NodeSortMode,
  type NodeStatusFilter,
  type NodeViewCallbacks,
  type NodeViewMode,
} from "@/pages/node/node-views";
import { nodeRegionLabel } from "@/pages/node/region";
import { formatSpeed, formatUptime, formatFlow } from "@/pages/node/format";
import { useWideNodeLayout } from "@/pages/node/use-wide-node-layout";

// IPv4/IPv6 格式验证（仅用于判定地址族）
const ipv4Regex =
  /^(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
const ipv6Regex =
  /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/;

const validateIpv4Literal = (ip: string): boolean => ipv4Regex.test(ip.trim());
const validateIpv6Literal = (ip: string): boolean => ipv6Regex.test(ip.trim());

// Hostname/domain validation (no scheme/port)
const hostnameRegex =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(?:\.(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?))*$/;

// The 分组 filter value for servers without a group.
const NO_GROUP = "\u0000";

const PAGE = "node";
const MOUSE_SENSOR_OPTIONS = { activationConstraint: { distance: 8 } };
const TOUCH_SENSOR_OPTIONS = {
  activationConstraint: { delay: 250, tolerance: 8 },
};
const KEYBOARD_SENSOR_OPTIONS = {
  coordinateGetter: sortableKeyboardCoordinates,
};

export default function NodePage({
  embedded = false,
  active = true,
  addRequest = 0,
  onOpenMonitor,
}: {
  embedded?: boolean;
  /** Pause work while the mounted list is hidden behind monitor details. */
  active?: boolean;
  /** Bumped by the 节点 page header's 新建节点 when embedded. */
  addRequest?: number;
  /** Opens a node's history charts and service monitors. */
  onOpenMonitor?: (nodeId: number) => void;
}) {
  const { t: tr } = useI18n();
  // A revisit shows the last data at once and reloads in the background;
  // live metrics then arrive over the WebSocket as usual.
  const [nodeList, setNodeList] = useCachedState<Node[]>(PAGE, "nodes", []);
  const [nodeOrder, setNodeOrder] = useCachedState<number[]>(PAGE, "order", []);
  const [loading, setLoading] = useState(() => !pageCached(PAGE));
  const [localSearchKeyword, setLocalSearchKeyword] = useLocalStorageState(
    "node-search-keyword-local",
    "",
  );
  const [remoteSearchKeyword, setRemoteSearchKeyword] = useLocalStorageState(
    "node-search-keyword-remote",
    "",
  );
  const [activeTab, setActiveTab] = useLocalStorageState<NodeTab>(
    "node-active-tab",
    "local",
  );

  // Backward-compat: older versions stored extra tab values.
  useEffect(() => {
    if (activeTab !== "local" && activeTab !== "remote") {
      setActiveTab("local");
    }
  }, [activeTab, setActiveTab]);
  const [remoteUsageMap, setRemoteUsageMap] = useState<
    Record<number, RemoteUsageNode>
  >({});
  const [nodeFilterMode, setNodeFilterMode, resetNodeFilterMode] =
    useLocalStorageState<NodeFilterMode>("node-expiry-filter-mode", "all");
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);
  const [dialogVisible, setDialogVisible] = useState(false);
  const [dialogTitle, setDialogTitle] = useState("");
  const [isEdit, setIsEdit] = useState(false);
  const [submitLoading, setSubmitLoading] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [rollbackModalOpen, setRollbackModalOpen] = useState(false);
  const [tuneNode, setTuneNode] = useState<Node | null>(null);
  const [billingNode, setBillingNode] = useState<Node | null>(null);
  const [portMuxNode, setPortMuxNode] = useState<Node | null>(null);
  // The 分组 chip picked above the list ("" = all, "\u0000" = no group).
  const [groupFilter, setGroupFilter] = useState("");
  const [nodeToRollback, setNodeToRollback] = useState<Node | null>(null);
  const [nodeToDelete, setNodeToDelete] = useState<Node | null>(null);
  const [protocolDisabled, setProtocolDisabled] = useState(false);
  const [protocolDisabledReason, setProtocolDisabledReason] = useState("");
  const [form, setForm] = useState<NodeForm>({
    id: null,
    name: "",
    remark: "",
    notifyEvents: {},
    expiryTime: 0,
    renewalCycle: "",
    region: "",
    regionDetected: "",
    group: "",
    publicNote: "",
    statusVisible: true,
    price: "",
    currency: "",
    trafficQuotaGb: "",
    trafficCalc: "",
    trafficResetDay: "",
    correctUpGb: "",
    correctDownGb: "",
    serverHost: "",
    serverIpV4: "",
    serverIpV6: "",
    port: "10000-65535",
    tcpListenAddr: "[::]",
    udpListenAddr: "[::]",
    interfaceName: "",
    extraIPs: "",
    forwardMode: "agent",
    sshHost: "",
    sshPort: "22",
    sshUsername: "",
    sshAuthType: "private_key",
    sshPassword: "",
    sshPrivateKey: "",
    sshPassphrase: "",
    sshSudoMode: "none",
    http: 0,
    tls: 0,
    socks: 0,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const isNftablesMode = form.forwardMode === "nftables";
  const protocolControlsDisabled = protocolDisabled || isNftablesMode;
  const protocolControlsReason = isNftablesMode
    ? "nftables 模式不支持 agent 协议开关"
    : protocolDisabledReason || "等待服务器上线后再设置";

  const [selectMode, setSelectMode] = useState(false);
  const [sheetNodeId, setSheetNodeId] = useState<number | null>(null);
  const [probingIds, setProbingIds] = useState<Set<number>>(new Set());
  const [routeNode, setRouteNode] = useState<Node | null>(null);
  const [trendNode, setTrendNode] = useState<Node | null>(null);
  const [targetNodes, setTargetNodes] = useState<Node[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [batchDeleteModalOpen, setBatchDeleteModalOpen] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);

  // 安装命令相关状态
  const [installCommandModal, setInstallCommandModal] = useState(false);
  const [installCommands, setInstallCommands] = useState<InstallCommands>({
    script: "",
    docker: "",
    dockerPrivileged: "",
    dockerCompose: "",
    dockerComposePrivileged: "",
  });
  const [currentNodeName, setCurrentNodeName] = useState("");

  // 升级相关状态
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [upgradeTarget, setUpgradeTarget] = useState<"single" | "batch">(
    "single",
  );
  const [upgradeTargetNodeId, setUpgradeTargetNodeId] = useState<number | null>(
    null,
  );
  const [releases, setReleases] = useState<
    Array<{
      version: string;
      name: string;
      publishedAt: string;
      prerelease: boolean;
      channel: ReleaseChannel;
    }>
  >([]);
  const [releasesLoading, setReleasesLoading] = useState(false);
  const [releaseChannel, setReleaseChannel] =
    useState<ReleaseChannel>("stable");
  const [selectedVersion, setSelectedVersion] = useState("");
  const [batchUpgradeLoading, setBatchUpgradeLoading] = useState(false);
  // This month's traffic per node, for the rows.
  const [monthTraffic, setMonthTraffic] = useState<
    Record<string, [number, number]>
  >({});

  const monthLoading = useRef(false);
  const loadMonthTraffic = useCallback(async () => {
    if (monthLoading.current) return;
    monthLoading.current = true;
    try {
      const res = await getNodeMonthTraffic();

      if (res.code === 0 && res.data) setMonthTraffic(res.data);
    } catch {
      // Retain the last known totals until the next refresh.
    } finally {
      monthLoading.current = false;
    }
  }, []);

  useEffect(() => {
    if (active) void loadMonthTraffic();
  }, [active, loadMonthTraffic]);
  useVisiblePolling(loadMonthTraffic, 60_000, active);

  const navigate = useNavigate();
  const [viewMode, setViewMode] = useLocalStorageState<NodeViewMode>(
    "node-view-mode",
    "cards",
  );
  const [groupMode, setGroupMode] = useLocalStorageState<NodeGroupMode>(
    "node-group-mode",
    "none",
  );
  const [statusFilter, setStatusFilter] = useState<NodeStatusFilter>("all");
  const [sortMode, setSortMode] = useLocalStorageState<NodeSortMode>(
    "node-sort-mode",
    "manual",
  );
  const [isGroupCollapsed, toggleGroupCollapsed, setManyGroupsCollapsed] =
    useCollapsed();
  const [bizCounts, setBizCounts] = useState<Map<number, NodeBizCount>>(
    () => new Map(),
  );
  const bizLoading = useRef(false);
  const loadBizCounts = useCallback(async () => {
    if (bizLoading.current) return;
    bizLoading.current = true;
    try {
      const [inRes, tunRes] = await Promise.all([
        getInboundList().catch(() => null),
        getTunnelList().catch(() => null),
      ]);
      const next = new Map<number, NodeBizCount>();
      const bump = (id: number, key: "inbounds" | "tunnels") => {
        if (!id) return;
        const cur = next.get(id) ?? { inbounds: 0, tunnels: 0 };

        cur[key] += 1;
        next.set(id, cur);
      };

      if (inRes?.code === 0 && Array.isArray(inRes.data)) {
        for (const item of inRes.data) {
          if (!item.external && item.nodeId) bump(item.nodeId, "inbounds");
        }
      }
      if (tunRes?.code === 0 && Array.isArray(tunRes.data)) {
        for (const tun of tunRes.data) {
          const seen = new Set<number>();

          if (tun.entryNodeId) seen.add(tun.entryNodeId);
          if (tun.exitNodeId) seen.add(tun.exitNodeId);
          for (const n of tun.inNodeId ?? []) {
            if (n.nodeId) seen.add(n.nodeId);
          }
          for (const n of tun.outNodeId ?? []) {
            if (n.nodeId) seen.add(n.nodeId);
          }
          for (const hop of tun.chainNodes ?? []) {
            for (const n of hop) {
              if (n.nodeId) seen.add(n.nodeId);
            }
          }
          for (const id of seen) bump(id, "tunnels");
        }
      }
      setBizCounts(next);
    } finally {
      bizLoading.current = false;
    }
  }, []);

  useEffect(() => {
    if (active) void loadBizCounts();
  }, [active, loadBizCounts]);
  useVisiblePolling(loadBizCounts, 60_000, active);

  // The groups servers use, most used first, offered when editing.
  const nodeGroups = useMemo(() => {
    const count = new Map<string, number>();

    for (const n of nodeList) {
      const g = n.group?.trim();

      if (g) count.set(g, (count.get(g) ?? 0) + 1);
    }

    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  }, [nodeList]);

  const [upgradeProgress, setUpgradeProgress] = useState<
    Record<number, { stage: string; percent: number; message: string }>
  >({});

  const handleNodeOffline = useCallback((nodeId: number) => {
    setNodeList((prev) =>
      prev.map((node) => {
        if (node.id !== nodeId) return node;
        if (node.connectionStatus === "offline" && node.systemInfo === null) {
          return node;
        }

        return { ...node, connectionStatus: "offline", systemInfo: null };
      }),
    );
  }, []);

  const { clearOfflineTimer, scheduleNodeOffline, clearAllOfflineTimers } =
    useNodeOfflineTimers({
      delayMs: 3000,
      onNodeOffline: handleNodeOffline,
    });

  const loadRemoteUsage = useCallback(async () => {
    try {
      const res = await getPeerRemoteUsageList();

      if (res.code === 0 && Array.isArray(res.data)) {
        const nextMap: Record<number, RemoteUsageNode> = {};

        (res.data as unknown as RemoteUsageNode[]).forEach((item) => {
          if (!item || typeof item.nodeId !== "number") return;
          nextMap[item.nodeId] = item;
        });

        setRemoteUsageMap(nextMap);
      }
    } catch {
      // ignore remote usage errors in node page
    }
  }, []);

  // 加载节点列表
  const nodesLoadingRef = useRef(false);
  // A reload asked for during a silent poll (after an edit) runs after it.
  const nodesReloadRef = useRef(false);
  const loadNodes = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false;

    if (nodesLoadingRef.current) {
      if (!silent) nodesReloadRef.current = true;

      return;
    }
    nodesLoadingRef.current = true;

    if (!silent) {
      setLoading(true);
    }

    try {
      const res = await getNodeList();

      if (res.code === 0) {
        const nodesData: Node[] = (res.data || []).map((node: any) => ({
          ...node,
          inx: node.inx ?? 0,
          connectionStatus: node.syncError
            ? "offline"
            : node.status === 1
              ? "online"
              : "offline",
          syncError: node.syncError || undefined,
          systemInfo: null,
          copyLoading: false,
        }));

        markPageCached(PAGE);
        setNodeList((prev) => {
          const previousById = new Map(prev.map((node) => [node.id, node]));

          return nodesData.map((node) =>
            mergeNodeRealtimeState(node, previousById.get(node.id)),
          );
        });

        // 优先使用数据库中的 inx 字段进行排序，否则回退到本地排序
        const hasDbOrdering = nodesData.some(
          (n) => n.inx !== undefined && n.inx !== 0,
        );

        if (hasDbOrdering) {
          const dbOrder = [...nodesData]
            .sort((a, b) => (a.inx ?? 0) - (b.inx ?? 0))
            .map((n) => n.id);

          setNodeOrder(dbOrder);
        } else {
          setNodeOrder(
            loadStoredOrder(
              "node-order",
              nodesData.map((n) => n.id),
            ),
          );
        }
      } else {
        if (!silent) {
          toast.error(res.msg || "加载服务器列表失败");
        }
      }
    } catch {
      if (!silent) {
        toast.error("网络错误，请重试");
      }
    } finally {
      nodesLoadingRef.current = false;
      if (!silent) {
        setLoading(false);
      }
      if (nodesReloadRef.current) {
        nodesReloadRef.current = false;
        void loadNodes({ silent: true });
      }
    }
  }, []);

  const handleWebSocketMessages = useCallback(
    (messages: NodeRealtimeMessage[]) => {
      const progressUpdates: typeof upgradeProgress = {};

      for (const { id, type, data } of messages) {
        const nodeId = Number(id);

        if (!Number.isFinite(nodeId)) continue;
        if (type === "status" && data !== 1) {
          scheduleNodeOffline(nodeId);
        } else if (type === "status" || type === "info" || type === "metric") {
          clearOfflineTimer(nodeId);
        } else if (type === "upgrade_progress") {
          try {
            const progress = typeof data === "string" ? JSON.parse(data) : data;

            if (progress?.data) {
              progressUpdates[nodeId] = {
                stage: progress.data.stage || "",
                percent: progress.data.percent || 0,
                message: progress.message || "",
              };
            }
          } catch {
            // A malformed update must not discard the rest of the delivery.
          }
        }
      }
      setNodeList((prev) => applyNodeRealtimeBatch(prev, messages));
      if (Object.keys(progressUpdates).length > 0) {
        setUpgradeProgress((prev) => ({ ...prev, ...progressUpdates }));
      }
    },
    [clearOfflineTimer, scheduleNodeOffline],
  );

  const { wsConnected, wsConnecting, wsStarting, usingPollingFallback } =
    useNodeRealtime({ onMessages: handleWebSocketMessages, enabled: active });

  useEffect(() => {
    if (!active) {
      clearAllOfflineTimers();

      return;
    }
    // With cached data on screen, reload without the loading state.
    loadNodes({ silent: pageCached(PAGE) });
    loadRemoteUsage();
  }, [active, clearAllOfflineTimers, loadNodes, loadRemoteUsage]);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [activeTab]);

  // Metrics arrive over WebSocket, but cached latency is only in node/list.
  useVisiblePolling(
    useCallback(() => loadNodes({ silent: true }), [loadNodes]),
    15_000,
    active,
  );

  const validateHostname = (host: string): boolean => {
    const v = host.trim();

    if (!v) return false;
    if (v === "localhost") return true;

    return hostnameRegex.test(v);
  };

  // 验证端口格式：支持 80,443,100-600
  const validatePort = (
    portStr: string,
  ): { valid: boolean; error?: string } => {
    if (!portStr || !portStr.trim()) {
      return { valid: false, error: "请输入端口" };
    }

    const trimmed = portStr.trim();
    const parts = trimmed
      .split(",")
      .map((p) => p.trim())
      .filter((p) => p);

    if (parts.length === 0) {
      return { valid: false, error: "请输入有效的端口" };
    }

    for (const part of parts) {
      // 检查是否是端口范围 (如 100-600)
      if (part.includes("-")) {
        const range = part.split("-").map((p) => p.trim());

        if (range.length !== 2) {
          return { valid: false, error: `端口范围格式错误: ${part}` };
        }

        const start = parseInt(range[0]);
        const end = parseInt(range[1]);

        if (isNaN(start) || isNaN(end)) {
          return { valid: false, error: `端口必须是数字: ${part}` };
        }

        if (start < 1 || start > 65535 || end < 1 || end > 65535) {
          return {
            valid: false,
            error: `端口范围必须在 1-65535 之间: ${part}`,
          };
        }

        if (start >= end) {
          return { valid: false, error: `起始端口必须小于结束端口: ${part}` };
        }
      } else {
        // 单个端口
        const port = parseInt(part);

        if (isNaN(port)) {
          return { valid: false, error: `端口必须是数字: ${part}` };
        }

        if (port < 1 || port > 65535) {
          return { valid: false, error: `端口必须在 1-65535 之间: ${part}` };
        }
      }
    }

    return { valid: true };
  };

  // 表单验证
  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!form.name.trim()) {
      newErrors.name = "请输入服务器名称";
    } else if (form.name.trim().length < 2) {
      newErrors.name = "服务器名称长度至少2位";
    } else if (form.name.trim().length > 50) {
      newErrors.name = "服务器名称长度不能超过50位";
    }

    if (
      (form.renewalCycle && !form.expiryTime) ||
      (!form.renewalCycle && form.expiryTime)
    ) {
      newErrors.expiryTime = "付款周期和到期时间要一起填";
    }
    if (form.price.trim() && !(Number(form.price) >= 0)) {
      newErrors.price = "请填写数字";
    }
    const resetDay = Number(form.trafficResetDay || 1);

    if (!(resetDay >= 1 && resetDay <= 31)) {
      newErrors.trafficResetDay = "填 1 到 31";
    }
    for (const key of ["correctUpGb", "correctDownGb"] as const) {
      if (form[key].trim() && !(Number(form[key]) >= 0)) {
        newErrors[key] = "请填写数字";
      }
    }

    const v4 = form.serverIpV4.trim();
    const v6 = form.serverIpV6.trim();
    const host = form.serverHost.trim();

    if (!v4 && !v6 && !host) {
      const msg = "请至少填写一个 IPv4/IPv6 地址或域名";

      newErrors.serverIpV4 = msg;
      newErrors.serverIpV6 = msg;
      newErrors.serverHost = msg;
    } else {
      if (v4 && !validateIpv4Literal(v4)) {
        newErrors.serverIpV4 = "请输入有效的IPv4地址";
      }
      if (v6 && !validateIpv6Literal(v6)) {
        newErrors.serverIpV6 = "请输入有效的IPv6地址";
      }
      if (host && !validateHostname(host)) {
        newErrors.serverHost = "请输入有效的域名/主机名";
      }
    }

    const portValidation = validatePort(form.port);

    if (!portValidation.valid) {
      newErrors.port = portValidation.error || "端口格式错误";
    }

    if (form.forwardMode === "nftables") {
      if (!form.sshHost.trim()) {
        newErrors.sshHost = "请输入 SSH 主机";
      }
      const sshPort = Number(form.sshPort);

      if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) {
        newErrors.sshPort = "SSH 端口必须为 1-65535";
      }
      if (!form.sshUsername.trim()) {
        newErrors.sshUsername = "请输入 SSH 用户名";
      }
      if (form.sshAuthType === "password") {
        if (!isEdit && !form.sshPassword.trim()) {
          newErrors.sshPassword = "请输入 SSH 密码";
        }
      } else if (!isEdit && !form.sshPrivateKey.trim()) {
        newErrors.sshPrivateKey = "请输入 SSH 私钥";
      }
    }

    setErrors(newErrors);

    return Object.keys(newErrors).length === 0;
  };

  // 新增节点
  const handleAdd = () => {
    setDialogTitle("新增服务器");
    setIsEdit(false);
    setDialogVisible(true);
    resetForm();
    setProtocolDisabled(true);
    setProtocolDisabledReason("服务器未在线，等待服务器上线后再设置");
  };

  useEffect(() => {
    if (addRequest > 0) handleAdd();
    // Only a new request opens the dialog.
  }, [addRequest]);

  // 编辑节点
  const handleEdit = useCallback((node: Node) => {
    setDialogTitle("编辑服务器");
    setIsEdit(true);

    const legacy = (node.serverIp || "").trim();
    const normalizedV4 =
      node.serverIpV4?.trim() || (validateIpv4Literal(legacy) ? legacy : "");
    const normalizedV6 =
      node.serverIpV6?.trim() || (validateIpv6Literal(legacy) ? legacy : "");
    const normalizedHost =
      !normalizedV4 && !normalizedV6 && legacy ? legacy : "";

    setForm({
      id: node.id,
      name: node.name,
      remark: node.remark || "",
      notifyEvents: { ...node.notifyEvents },
      expiryTime: node.expiryTime || 0,
      renewalCycle: node.renewalCycle || "",
      region: node.region || "",
      regionDetected: node.regionDetected || "",
      group: node.group || "",
      publicNote: node.publicNote || "",
      statusVisible: node.statusVisible !== false,
      price: node.price ? String(node.price) : "",
      currency: node.currency || "",
      trafficQuotaGb: node.trafficQuotaGb ? String(node.trafficQuotaGb) : "",
      trafficCalc: node.trafficCalc || "",
      trafficResetDay:
        node.trafficResetDay && node.trafficResetDay > 1
          ? String(node.trafficResetDay)
          : "",
      correctUpGb: "",
      correctDownGb: "",
      serverHost: normalizedHost,
      serverIpV4: normalizedV4,
      serverIpV6: normalizedV6,
      port: node.port || "10000-65535",
      tcpListenAddr: node.tcpListenAddr || "[::]",
      udpListenAddr: node.udpListenAddr || "[::]",
      interfaceName: (node as any).interfaceName || "",
      extraIPs: node.extraIPs || "",
      forwardMode: node.forwardMode === "nftables" ? "nftables" : "agent",
      sshHost: node.sshConfig?.host || normalizedHost || legacy,
      sshPort: String(node.sshConfig?.port || 22),
      sshUsername: node.sshConfig?.username || "",
      sshAuthType: node.sshConfig?.authType || "private_key",
      sshPassword: node.sshConfig?.password || "",
      sshPrivateKey: node.sshConfig?.privateKey || "",
      sshPassphrase: node.sshConfig?.passphrase || "",
      sshSudoMode: node.sshConfig?.sudoMode || "none",
      http: typeof node.http === "number" ? node.http : 1,
      tls: typeof node.tls === "number" ? node.tls : 1,
      socks: typeof node.socks === "number" ? node.socks : 1,
    });
    const offline = node.connectionStatus !== "online";

    setProtocolDisabled(offline || node.forwardMode === "nftables");
    setProtocolDisabledReason(
      node.forwardMode === "nftables"
        ? "nftables 模式不支持 agent 协议开关"
        : offline
          ? "服务器未在线，等待服务器上线后再设置"
          : "",
    );
    setDialogVisible(true);
  }, []);

  const showDeleteWarnings = (warnings?: string[]) => {
    if (warnings?.length) {
      toast(warnings.join("\n"), { icon: "⚠️", duration: 10000 });
    }
  };

  // 删除节点
  const handleDelete = useCallback((node: Node) => {
    setNodeToDelete(node);
    setDeleteModalOpen(true);
  }, []);

  const confirmDelete = async (uninstall: boolean) => {
    if (!nodeToDelete) return;

    setDeleteLoading(true);
    try {
      const res = await deleteNode(nodeToDelete.id, uninstall);

      if (res.code === 0) {
        if (res.data?.uninstall === "done") {
          toast.success("已删除，服务器上的 agent 正在卸载");
        } else if (res.data?.uninstall === "pending") {
          toast.success(
            "已删除。服务器当前离线，agent 会在下次连接面板时自动卸载",
            { duration: 6000 },
          );
        } else {
          toast.success("删除成功");
        }
        showDeleteWarnings(res.data?.warnings);
        setNodeList((prev) => prev.filter((n) => n.id !== nodeToDelete.id));
        setDeleteModalOpen(false);
        setNodeToDelete(null);
      } else {
        toast.error(res.msg || "删除失败");
      }
    } catch {
      toast.error("网络错误，请重试");
    } finally {
      setDeleteLoading(false);
    }
  };

  const handleDismissExpiryReminder = useCallback(async (nodeId: number) => {
    try {
      const res = await dismissNodeExpiryReminder(nodeId);

      if (res.code === 0) {
        setNodeList((prev) =>
          prev.map((n) =>
            n.id === nodeId ? { ...n, expiryReminderDismissed: 1 } : n,
          ),
        );
      } else {
        toast.error(res.msg || "操作失败");
      }
    } catch {
      toast.error("网络错误，请重试");
    }
  }, []);

  // Only the stable channel is published, so there is nothing to choose.

  // 复制安装命令
  const handleCopyInstallCommand = useCallback(
    async (node: Node, channel: ReleaseChannel) => {
      setNodeList((prev) =>
        prev.map((n) => (n.id === node.id ? { ...n, copyLoading: true } : n)),
      );

      try {
        const res = await getNodeInstallCommands(node.id, channel);

        if (res.code === 0 && res.data) {
          setInstallCommands(res.data);
          setCurrentNodeName(node.name);
          setInstallCommandModal(true);
        } else {
          toast.error(res.msg || "获取安装命令失败");
        }
      } catch {
        toast.error("获取安装命令失败");
      } finally {
        setNodeList((prev) =>
          prev.map((n) =>
            n.id === node.id ? { ...n, copyLoading: false } : n,
          ),
        );
      }
    },
    [],
  );

  const openInstallSelector = useCallback(
    (node: Node) => handleCopyInstallCommand(node, "stable"),
    [handleCopyInstallCommand],
  );

  const handleCopyCommand = async (command: string) =>
    copyWithToast(command, "安装命令已复制到剪贴板");

  const loadReleasesByChannel = useCallback(async (channel: ReleaseChannel) => {
    setReleasesLoading(true);
    try {
      const res = await getNodeReleases(channel);

      if (res.code === 0 && Array.isArray(res.data)) {
        setReleases(res.data);
      } else {
        toast.error(res.msg || "获取版本列表失败");
      }
    } catch {
      toast.error("获取版本列表失败");
    } finally {
      setReleasesLoading(false);
    }
  }, []);

  // 打开版本选择弹窗
  const openUpgradeModal = useCallback(
    async (target: "single" | "batch", nodeId?: number) => {
      const defaultChannel: ReleaseChannel = "stable";

      setUpgradeTarget(target);
      setUpgradeTargetNodeId(nodeId || null);
      setReleaseChannel(defaultChannel);
      setSelectedVersion("");
      setUpgradeModalOpen(true);
      await loadReleasesByChannel(defaultChannel);
    },
    [loadReleasesByChannel],
  );

  // 确认升级（从版本弹窗）
  const handleConfirmUpgrade = async () => {
    const version = selectedVersion || undefined;

    if (upgradeTarget === "single" && upgradeTargetNodeId) {
      setUpgradeModalOpen(false);
      // Find the node
      const node = nodeList.find((n) => n.id === upgradeTargetNodeId);

      if (!node) return;
      setNodeList((prev) =>
        prev.map((n) =>
          n.id === upgradeTargetNodeId ? { ...n, upgradeLoading: true } : n,
        ),
      );
      try {
        const res = await upgradeNode(
          upgradeTargetNodeId,
          version,
          releaseChannel,
        );

        if (res.code === 0) {
          toast.success(`服务器升级命令已发送，服务器将自动重启`);
        } else {
          toast.error(res.msg || "升级失败");
        }
      } catch {
        toast.error("网络错误，请重试");
      } finally {
        setNodeList((prev) =>
          prev.map((n) =>
            n.id === upgradeTargetNodeId ? { ...n, upgradeLoading: false } : n,
          ),
        );
      }
    } else if (upgradeTarget === "batch") {
      const selectedLocalIds = Array.from(selectedIds).filter((id) => {
        const matchedNode = nodeList.find((node) => node.id === id);

        return matchedNode?.isRemote !== 1;
      });

      if (selectedLocalIds.length === 0) {
        toast.error("请选择本地服务器进行升级");
        setUpgradeModalOpen(false);

        return;
      }

      setBatchUpgradeLoading(true);
      setUpgradeModalOpen(false);
      try {
        const res = await batchUpgradeNodes(
          selectedLocalIds,
          version,
          releaseChannel,
        );

        if (res.code === 0) {
          toast.success(
            `批量升级命令已发送到 ${selectedLocalIds.length} 个服务器`,
          );
        } else {
          toast.error(res.msg || "批量升级失败");
        }
      } catch {
        toast.error("网络错误，请重试");
      } finally {
        setBatchUpgradeLoading(false);
      }
    }
  };

  // 回退节点
  const handleRollbackNode = useCallback((node: Node) => {
    setNodeToRollback(node);
    setRollbackModalOpen(true);
  }, []);

  const confirmRollback = async () => {
    if (!nodeToRollback) return;
    const node = nodeToRollback;

    setRollbackModalOpen(false);
    setNodeList((prev) =>
      prev.map((n) => (n.id === node.id ? { ...n, rollbackLoading: true } : n)),
    );
    try {
      const res = await rollbackNode(node.id);

      if (res.code === 0) {
        toast.success(`服务器 ${node.name} 回退命令已发送，服务器将自动重启`);
      } else {
        toast.error(res.msg || "回退失败");
      }
    } catch {
      toast.error("网络错误，请重试");
    } finally {
      setNodeList((prev) =>
        prev.map((n) =>
          n.id === node.id ? { ...n, rollbackLoading: false } : n,
        ),
      );
      setNodeToRollback(null);
    }
  };

  // 提交表单
  const handleSubmit = async () => {
    if (!validateForm()) return;

    setSubmitLoading(true);

    try {
      const apiCall = isEdit ? updateNode : createNode;
      const { serverHost, correctUpGb, correctDownGb, ...rest } = form;
      const correction =
        correctUpGb.trim() || correctDownGb.trim()
          ? {
              ...(correctUpGb.trim() ? { upGb: Number(correctUpGb) } : {}),
              ...(correctDownGb.trim()
                ? { downGb: Number(correctDownGb) }
                : {}),
            }
          : undefined;
      const sshConfig =
        form.forwardMode === "nftables"
          ? {
              host: form.sshHost.trim(),
              port: Number(form.sshPort || 22),
              username: form.sshUsername.trim(),
              authType: form.sshAuthType,
              password:
                form.sshAuthType === "password"
                  ? form.sshPassword.trim()
                  : undefined,
              privateKey:
                form.sshAuthType === "private_key"
                  ? form.sshPrivateKey
                  : undefined,
              passphrase: form.sshPassphrase,
              sudoMode: form.sshSudoMode,
            }
          : null;
      const data = {
        ...rest,
        remark: form.remark.trim(),
        expiryTime: form.expiryTime,
        renewalCycle: form.renewalCycle,
        region: form.region,
        group: form.group.trim(),
        publicNote: form.publicNote.trim(),
        statusVisible: form.statusVisible,
        price: Number(form.price) || 0,
        currency: form.currency,
        trafficQuotaGb: Number(form.trafficQuotaGb) || 0,
        trafficCalc: form.trafficCalc,
        trafficResetDay: Number(form.trafficResetDay) || 0,
        ...(correction ? { trafficCorrection: correction } : {}),
        extraIPs: form.extraIPs,
        forwardMode: form.forwardMode,
        sshConfig,
        serverIp:
          form.serverIpV4?.trim() ||
          form.serverIpV6?.trim() ||
          serverHost?.trim() ||
          "",
      };

      const res = await apiCall(data);

      if (res.code === 0) {
        toast.success(isEdit ? "更新成功" : "创建成功");
        if (correction || isEdit) void loadMonthTraffic();
        setDialogVisible(false);

        if (isEdit) {
          setNodeList((prev) =>
            prev.map((n) =>
              n.id === form.id
                ? {
                    ...n,
                    name: form.name,
                    remark: form.remark.trim(),
                    notifyEvents: { ...form.notifyEvents },
                    expiryTime: form.expiryTime,
                    renewalCycle: form.renewalCycle,
                    region: form.region,
                    group: form.group.trim(),
                    publicNote: form.publicNote.trim(),
                    statusVisible: form.statusVisible,
                    price: Number(form.price) || 0,
                    currency: form.currency,
                    trafficQuotaGb: Number(form.trafficQuotaGb) || 0,
                    trafficCalc: form.trafficCalc,
                    trafficResetDay: Number(form.trafficResetDay) || 0,
                    serverIp:
                      form.serverIpV4?.trim() ||
                      form.serverIpV6?.trim() ||
                      form.serverHost?.trim() ||
                      "",
                    serverIpV4: form.serverIpV4,
                    serverIpV6: form.serverIpV6,
                    port: form.port,
                    tcpListenAddr: form.tcpListenAddr,
                    udpListenAddr: form.udpListenAddr,
                    interfaceName: form.interfaceName,
                    forwardMode: form.forwardMode,
                    sshConfig,
                    http: form.http,
                    tls: form.tls,
                    socks: form.socks,
                  }
                : n,
            ),
          );
        } else {
          loadNodes();
        }
      } else {
        toast.error(res.msg || (isEdit ? "更新失败" : "创建失败"));
      }
    } catch {
      toast.error("网络错误，请重试");
    } finally {
      setSubmitLoading(false);
    }
  };

  // 重置表单
  const resetForm = () => {
    setForm({
      id: null,
      name: "",
      remark: "",
      notifyEvents: {},
      expiryTime: 0,
      renewalCycle: "",
      region: "",
      regionDetected: "",
      group: "",
      publicNote: "",
      statusVisible: true,
      price: "",
      currency: "",
      trafficQuotaGb: "",
      trafficCalc: "",
      trafficResetDay: "",
      correctUpGb: "",
      correctDownGb: "",
      serverHost: "",
      serverIpV4: "",
      serverIpV6: "",
      port: "10000-65535",
      tcpListenAddr: "[::]",
      udpListenAddr: "[::]",
      interfaceName: "",
      extraIPs: "",
      forwardMode: "agent",
      sshHost: "",
      sshPort: "22",
      sshUsername: "",
      sshAuthType: "password",
      sshPassword: "",
      sshPrivateKey: "",
      sshPassphrase: "",
      sshSudoMode: "none",
      http: 0,
      tls: 0,
      socks: 0,
    });
    setErrors({});
  };

  // 处理拖拽结束
  // Probes one node's latency again and patches its result in place.
  const probeNode = useCallback(async (id: number) => {
    setProbingIds((prev) => new Set(prev).add(id));
    try {
      const res = await probeNodeLatency([id]);
      const latency = res.code === 0 ? res.data?.[String(id)] : undefined;

      if (!latency) {
        toast.error(res.msg || "检测失败");

        return;
      }
      setNodeList((prev) =>
        prev.map((n) =>
          n.id === id ? { ...n, latency: latestProbe(latency, n.latency) } : n,
        ),
      );
    } catch {
      toast.error("检测失败");
    } finally {
      setProbingIds((prev) => {
        const next = new Set(prev);

        next.delete(id);

        return next;
      });
    }
  }, []);

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;

    if (!active || !over || active.id === over.id) return;
    if (!nodeOrder || nodeOrder.length === 0) return;

    const activeId = Number(active.id);
    const overId = Number(over.id);

    if (isNaN(activeId) || isNaN(overId)) return;

    const displayNodeIds = displayNodes.map((node) => node.id);
    const oldIndex = displayNodeIds.indexOf(activeId);
    const newIndex = displayNodeIds.indexOf(overId);

    if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;

    const reorderedDisplayIds = arrayMove(displayNodeIds, oldIndex, newIndex);
    const displayIdSet = new Set(displayNodeIds);
    let reorderedDisplayIndex = 0;

    const newOrder = nodeOrder.map((id) => {
      if (!displayIdSet.has(id)) {
        return id;
      }

      const nextId = reorderedDisplayIds[reorderedDisplayIndex];

      reorderedDisplayIndex += 1;

      return nextId;
    });

    setNodeOrder(newOrder);

    saveOrder("node-order", newOrder);

    // 持久化到数据库
    try {
      const nodesToUpdate = newOrder.map((id, index) => ({ id, inx: index }));
      const response = await updateNodeOrder({ nodes: nodesToUpdate });

      if (response.code === 0) {
        setNodeList((prev) =>
          prev.map((node) => {
            const updated = nodesToUpdate.find((n) => n.id === node.id);

            return updated ? { ...node, inx: updated.inx } : node;
          }),
        );
      } else {
        toast.error("保存排序失败：" + (response.msg || "未知错误"));
      }
    } catch {
      toast.error("保存排序失败，请重试");
    }
  };

  // 批量操作处理函数
  const toggleSelectMode = () => {
    setSelectMode((prev) => {
      if (prev) {
        setSelectedIds(new Set());
      }

      return !prev;
    });
  };

  const toggleSelect = useCallback((id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  }, []);

  const selectAll = () => {
    setSelectedIds(new Set(displayNodes.map((n) => n.id)));
  };

  const deselectAll = () => {
    setSelectedIds(new Set());
  };

  const handleBatchDelete = async (uninstall: boolean) => {
    if (selectedIds.size === 0) return;
    setBatchLoading(true);
    try {
      const res = await batchDeleteNodes(Array.from(selectedIds), uninstall);

      if (res.code === 0) {
        const r = res.data;
        const parts = [`已删除 ${r?.deleted ?? selectedIds.size} 个服务器`];

        if (r?.uninstalled) parts.push(`${r.uninstalled} 个正在卸载 agent`);
        if (r?.pending)
          parts.push(`${r.pending} 个离线，将在下次连接面板时卸载`);
        toast.success(parts.join("，"), { duration: 6000 });
        if (r?.failed) toast.error(`${r.failed} 个服务器删除失败`);
        showDeleteWarnings(r?.warnings);
        setNodeList((prev) => prev.filter((n) => !selectedIds.has(n.id)));
        setSelectedIds(new Set());
        setBatchDeleteModalOpen(false);
        setSelectMode(false);
      } else {
        toast.error(res.msg || "删除失败");
      }
    } catch {
      toast.error("网络错误，请重试");
    } finally {
      setBatchLoading(false);
    }
  };

  const sensors = useSensors(
    useSensor(MouseSensor, MOUSE_SENSOR_OPTIONS),
    useSensor(TouchSensor, TOUCH_SENSOR_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR_OPTIONS),
  );

  const nodeExpiryStats = useMemo(() => {
    return nodeList.reduce(
      (acc, node) => {
        if (node.isRemote === 1) {
          return acc;
        }

        const meta = getNodeExpiryMeta(node.expiryTime, node.renewalCycle);

        if (meta.state === "expired") acc.expired += 1;
        if (meta.state === "expiringSoon") acc.expiringSoon += 1;
        if (getNodeReminderEnabled(node)) {
          acc.withExpiry += 1;
        }

        return acc;
      },
      { expired: 0, expiringSoon: 0, withExpiry: 0 },
    );
  }, [nodeList]);

  // 根据排序顺序获取节点列表
  const sortedNodes = useMemo((): Node[] => {
    if (!nodeList || nodeList.length === 0) return [];

    const sortedByDb = [...nodeList].sort((a, b) => {
      const aInx = a.inx ?? 0;
      const bInx = b.inx ?? 0;

      return aInx - bInx;
    });

    // 如果数据库中没有排序信息，则使用本地存储的顺序
    if (
      nodeOrder &&
      nodeOrder.length > 0 &&
      sortedByDb.every((n) => n.inx === undefined || n.inx === 0)
    ) {
      const nodeMap = new Map(nodeList.map((n) => [n.id, n] as const));
      const localSorted: Node[] = [];

      nodeOrder.forEach((id) => {
        const node = nodeMap.get(id);

        if (node) localSorted.push(node);
      });

      nodeList.forEach((node) => {
        if (!nodeOrder.includes(node.id)) {
          localSorted.push(node);
        }
      });

      return localSorted;
    }

    return sortedByDb;
  }, [nodeList, nodeOrder]);

  const filterNodesByKeyword = useCallback((nodes: Node[], keyword: string) => {
    const normalizedKeyword = keyword.trim().toLowerCase();

    if (!normalizedKeyword) {
      return nodes;
    }

    return nodes.filter(
      (node) =>
        (node.name && node.name.toLowerCase().includes(normalizedKeyword)) ||
        (node.remark &&
          node.remark.toLowerCase().includes(normalizedKeyword)) ||
        (node.serverIp &&
          node.serverIp.toLowerCase().includes(normalizedKeyword)) ||
        (node.serverIpV4 &&
          node.serverIpV4.toLowerCase().includes(normalizedKeyword)) ||
        (node.serverIpV6 &&
          node.serverIpV6.toLowerCase().includes(normalizedKeyword)),
    );
  }, []);

  const localNodes = useMemo(
    () => sortedNodes.filter((node) => node.isRemote !== 1),
    [sortedNodes],
  );

  const remoteNodes = useMemo(
    () => sortedNodes.filter((node) => node.isRemote === 1),
    [sortedNodes],
  );

  const filteredLocalNodes = useMemo(() => {
    const keywordFiltered = filterNodesByKeyword(
      localNodes,
      localSearchKeyword,
    ).filter((n) => {
      if (
        groupFilter &&
        (groupFilter === NO_GROUP
          ? Boolean(n.group?.trim())
          : n.group?.trim() !== groupFilter)
      ) {
        return false;
      }
      if (statusFilter === "online" && n.connectionStatus !== "online") {
        return false;
      }
      if (statusFilter === "offline" && n.connectionStatus === "online") {
        return false;
      }
      if (
        statusFilter === "attention" &&
        !nodeNeedsAttention(n, monthTraffic[String(n.id)])
      ) {
        return false;
      }

      return true;
    });

    if (nodeFilterMode === "all") {
      return keywordFiltered;
    }

    return keywordFiltered.filter((node) => {
      const expiryMeta = getNodeExpiryMeta(node.expiryTime, node.renewalCycle);

      switch (nodeFilterMode) {
        case "expiringSoon":
          return expiryMeta.state === "expiringSoon";
        case "expired":
          return expiryMeta.state === "expired";
        case "withExpiry":
          return getNodeReminderEnabled(node);
        default:
          return true;
      }
    });
  }, [
    filterNodesByKeyword,
    localNodes,
    localSearchKeyword,
    nodeFilterMode,
    groupFilter,
    statusFilter,
    monthTraffic,
  ]);

  const filteredRemoteNodes = useMemo(
    () => filterNodesByKeyword(remoteNodes, remoteSearchKeyword),
    [filterNodesByKeyword, remoteNodes, remoteSearchKeyword],
  );

  const currentSearchKeyword =
    activeTab === "remote" ? remoteSearchKeyword : localSearchKeyword;

  const setCurrentSearchKeyword =
    activeTab === "remote" ? setRemoteSearchKeyword : setLocalSearchKeyword;

  const displayNodes = useMemo(() => {
    const base =
      activeTab === "remote" ? filteredRemoteNodes : filteredLocalNodes;

    if (sortMode === "manual") return base;
    const copy = [...base];

    copy.sort((a, b) => {
      switch (sortMode) {
        case "cpu_desc":
          return (
            (b.connectionStatus === "online"
              ? (b.systemInfo?.cpuUsage ?? -1)
              : -2) -
            (a.connectionStatus === "online"
              ? (a.systemInfo?.cpuUsage ?? -1)
              : -2)
          );
        case "mem_desc":
          return (
            (b.connectionStatus === "online"
              ? (b.systemInfo?.memoryUsage ?? -1)
              : -2) -
            (a.connectionStatus === "online"
              ? (a.systemInfo?.memoryUsage ?? -1)
              : -2)
          );
        case "traffic_desc":
          return (
            getNodeMonthBytes(monthTraffic[String(b.id)]) -
            getNodeMonthBytes(monthTraffic[String(a.id)])
          );
        case "latency_asc": {
          const la = getNodePrimaryLatencyMs(a) ?? Number.POSITIVE_INFINITY;
          const lb = getNodePrimaryLatencyMs(b) ?? Number.POSITIVE_INFINITY;

          return la - lb;
        }
        case "expiry_asc": {
          const ea =
            a.expiryTime && a.expiryTime > 0
              ? (getNodeExpiryMeta(a.expiryTime, a.renewalCycle).nextDueTime ??
                Number.POSITIVE_INFINITY)
              : Number.POSITIVE_INFINITY;
          const eb =
            b.expiryTime && b.expiryTime > 0
              ? (getNodeExpiryMeta(b.expiryTime, b.renewalCycle).nextDueTime ??
                Number.POSITIVE_INFINITY)
              : Number.POSITIVE_INFINITY;

          return ea - eb;
        }
        case "name_asc":
          return a.name.localeCompare(b.name, "zh-CN");
        default:
          return 0;
      }
    });

    return copy;
  }, [
    activeTab,
    filteredLocalNodes,
    filteredRemoteNodes,
    sortMode,
    monthTraffic,
  ]);

  const localSummary = useMemo(() => {
    let online = 0;
    let offline = 0;
    let attention = 0;
    let totalUp = 0;
    let totalDown = 0;
    let totalMonthBytes = 0;
    let totalInbounds = 0;
    let totalTunnels = 0;

    for (const n of localNodes) {
      const m = monthTraffic[String(n.id)];

      if (n.connectionStatus === "online") {
        online++;
        const info = n.systemInfo;

        if (info) {
          totalUp += info.netOutSpeed ?? info.uploadSpeed ?? 0;
          totalDown += info.netInSpeed ?? info.downloadSpeed ?? 0;
        }
      } else {
        offline++;
      }
      if (nodeNeedsAttention(n, m)) attention++;
      totalMonthBytes += getNodeMonthBytes(m);
      const biz = bizCounts.get(n.id);

      if (biz) {
        totalInbounds += biz.inbounds;
        totalTunnels += biz.tunnels;
      }
    }

    return {
      total: localNodes.length,
      online,
      offline,
      attention,
      totalUp,
      totalDown,
      totalMonthBytes,
      totalInbounds,
      totalTunnels,
    };
  }, [localNodes, monthTraffic, bizCounts]);

  const canBatchUpgrade = activeTab === "local";
  const canUseExpiryFilter = activeTab === "local";
  const hasKeywordSearch = currentSearchKeyword.trim().length > 0;
  const hasActiveFilters =
    nodeFilterMode !== "all" ||
    (activeTab === "local" && statusFilter !== "all");
  const isDisplayFiltered =
    hasKeywordSearch ||
    (canUseExpiryFilter && hasActiveFilters) ||
    (activeTab === "local" && groupFilter !== "") ||
    sortMode !== "manual" ||
    (activeTab === "local" && groupMode !== "none");

  const nodeDisplayGroups = useMemo(() => {
    if (activeTab !== "local" || groupMode === "none") return [];

    return groupItems(
      displayNodes,
      (n) => {
        if (groupMode === "region") {
          const code = (n.region || n.regionDetected || "").trim();

          return code || "__unknown__";
        }

        return n.group?.trim() || "__ungrouped__";
      },
      (key) => {
        if (groupMode === "region") {
          return key === "__unknown__"
            ? tr("未设置地区")
            : nodeRegionLabel(key);
        }

        return key === "__ungrouped__" ? tr("未分组") : key;
      },
    ).sort((a, b) => {
      const aEmpty = a.key.startsWith("__") ? 1 : 0;
      const bEmpty = b.key.startsWith("__") ? 1 : 0;

      return aEmpty - bEmpty || a.title.localeCompare(b.title, "zh-CN");
    });
  }, [activeTab, displayNodes, groupMode, tr]);

  const isGroupedDisplay =
    activeTab === "local" &&
    groupMode !== "none" &&
    viewMode !== "table" &&
    nodeDisplayGroups.length > 0;

  const nodeGroupCollapseIds = nodeDisplayGroups.map(
    (g) => `node:${groupMode}:${g.key}`,
  );
  const allNodeGroupsCollapsed =
    nodeGroupCollapseIds.length > 0 &&
    nodeGroupCollapseIds.every((id) => isGroupCollapsed(id));

  const sortableNodeIds = useMemo(
    () => displayNodes.map((n) => n.id),
    [displayNodes],
  );

  const wide = useWideNodeLayout();
  const handleOpenInbounds = useCallback(
    (nodeId: number) => {
      navigate("/inbound", { state: { nodeId } });
    },
    [navigate],
  );
  const handleOpenTunnels = useCallback(
    (nodeName: string) => {
      navigate("/relay", { state: { tab: "tunnels", query: nodeName } });
    },
    [navigate],
  );
  const rowActions = useMemo<NodeViewCallbacks>(
    () => ({
      toggleSelect,
      probeNode,
      setTargetNodes,
      setSheetNodeId,
      setRouteNode,
      setTrendNode,
      onOpenInbounds: handleOpenInbounds,
      onOpenTunnels: handleOpenTunnels,
    }),
    [
      toggleSelect,
      probeNode,
      setTargetNodes,
      setSheetNodeId,
      setRouteNode,
      setTrendNode,
      handleOpenInbounds,
      handleOpenTunnels,
    ],
  );

  const renderNodeCardItem = (node: Node, sortable: boolean) => (
    <NodeCard
      key={node.id}
      actions={rowActions}
      biz={bizCounts.get(node.id)}
      month={monthTraffic[String(node.id)]}
      node={node}
      probing={probingIds.has(node.id)}
      progress={upgradeProgress[node.id]}
      remoteUsage={remoteUsageMap[node.id]}
      selectMode={selectMode}
      selected={selectedIds.has(node.id)}
      sortable={sortable}
    />
  );

  const renderNodeRowItem = (node: Node) => (
    <NodeRow
      key={node.id}
      actions={rowActions}
      isDisplayFiltered={isDisplayFiltered}
      month={monthTraffic[String(node.id)]}
      node={node}
      probing={probingIds.has(node.id)}
      progress={upgradeProgress[node.id]}
      selectMode={selectMode}
      selected={selectedIds.has(node.id)}
      wide={wide}
    />
  );

  return (
    <PageShell embedded={embedded}>
      {!embedded && (
        <PageHeader
          description={tr("装了 agent 的机器：搭建节点和中转、看状态和监控")}
          primary={{ key: "add", label: tr("新建服务器"), onPress: handleAdd }}
          title={tr("服务器")}
        />
      )}
      {remoteNodes.length > 0 && (
        <PageTabs
          tabs={[
            {
              key: "local",
              label: tr("本地服务器"),
              badge: localNodes.length,
            },
            {
              key: "remote",
              label: tr("远程服务器"),
              badge: remoteNodes.length,
            },
          ]}
          value={activeTab}
          onChange={setActiveTab}
        />
      )}

      {selectMode ? (
        <SelectionBar
          actions={[
            {
              key: "upgrade",
              label: tr("升级"),
              disabled: !canBatchUpgrade || batchUpgradeLoading,
              onPress: () => openUpgradeModal("batch"),
            },
            {
              key: "targets",
              label: tr("测试点"),
              disabled: !displayNodes.some(
                (n) => selectedIds.has(n.id) && n.isRemote !== 1,
              ),
              onPress: () =>
                setTargetNodes(
                  displayNodes.filter(
                    (n) => selectedIds.has(n.id) && n.isRemote !== 1,
                  ),
                ),
            },
            {
              key: "delete",
              label: tr("删除"),
              danger: true,
              onPress: () => setBatchDeleteModalOpen(true),
            },
          ]}
          allSelected={
            displayNodes.length > 0 &&
            displayNodes.every((n) => selectedIds.has(n.id))
          }
          count={selectedIds.size}
          onExit={toggleSelectMode}
          onToggleAll={() =>
            displayNodes.every((n) => selectedIds.has(n.id))
              ? deselectAll()
              : selectAll()
          }
        />
      ) : (
        <PageToolbar
          // Inside the 服务器 hub the action sits here, as on the other
          // tabbed pages; standalone, it is in the header.
          more={[
            {
              key: "batch",
              label: tr("批量操作"),
              disabled: displayNodes.length === 0,
              onPress: toggleSelectMode,
            },
          ]}
          placeholder={
            activeTab === "remote"
              ? tr("搜索远程服务器名称或 IP")
              : tr("搜索名称或 IP")
          }
          primary={
            embedded
              ? { key: "add", label: tr("新建服务器"), onPress: handleAdd }
              : undefined
          }
          search={currentSearchKeyword}
          onSearch={setCurrentSearchKeyword}
        >
          {activeTab === "local" && viewMode !== "table" && (
            <ToolbarSelect
              ariaLabel={tr("分组方式")}
              className="max-w-[7.5rem]"
              options={[
                { value: "none", label: tr("不分组") },
                { value: "group", label: tr("按分组") },
                { value: "region", label: tr("按地区") },
              ]}
              value={groupMode}
              onChange={(v) => setGroupMode(v as NodeGroupMode)}
            />
          )}
          <ToolbarSelect
            ariaLabel={tr("排序方式")}
            className="max-w-[8rem]"
            options={[
              { value: "manual", label: tr("手动排序") },
              { value: "traffic_desc", label: tr("流量最高") },
              { value: "cpu_desc", label: tr("CPU 最高") },
              { value: "mem_desc", label: tr("内存最高") },
              { value: "latency_asc", label: tr("延迟最低") },
              { value: "expiry_asc", label: tr("最快到期") },
              { value: "name_asc", label: tr("按名称") },
            ]}
            value={sortMode}
            onChange={(v) => setSortMode(v as NodeSortMode)}
          />
          {canUseExpiryFilter && (
            <ToolbarButton
              active={nodeFilterMode !== "all"}
              onPress={() => setIsFilterModalOpen(true)}
            >
              {nodeFilterMode !== "all" ? tr("到期已筛") : tr("到期")}
            </ToolbarButton>
          )}
          <ViewModeSwitch
            ariaLabel={tr("视图模式")}
            options={[
              {
                key: "cards",
                label: tr("卡片"),
                icon: <LayoutGrid className="h-3.5 w-3.5" />,
              },
              {
                key: "table",
                label: tr("表格"),
                icon: <Table2 className="h-3.5 w-3.5" />,
              },
              {
                key: "list",
                label: tr("列表"),
                icon: <List className="h-3.5 w-3.5" />,
              },
            ]}
            value={viewMode}
            onChange={setViewMode}
          />
        </PageToolbar>
      )}

      {activeTab === "local" && localNodes.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-1.5">
            <FilterPills
              ariaLabel={tr("按状态筛选")}
              className="mb-0"
              items={[
                { key: "all", label: tr("全部"), count: localSummary.total },
                {
                  key: "online",
                  label: tr("在线"),
                  count: localSummary.online,
                  tone: "success",
                },
                ...(localSummary.offline > 0
                  ? [
                      {
                        key: "offline" as const,
                        label: tr("离线"),
                        count: localSummary.offline,
                        tone: "danger" as const,
                      },
                    ]
                  : []),
                ...(localSummary.attention > 0
                  ? [
                      {
                        key: "attention" as const,
                        label: tr("需关注"),
                        count: localSummary.attention,
                        tone: "warning" as const,
                      },
                    ]
                  : []),
              ]}
              value={statusFilter}
              onChange={setStatusFilter}
            />
            {nodeGroups.length > 0 && (
              <>
                <span className="hidden text-divider sm:inline">|</span>
                <nav
                  aria-label={tr("按分组筛选")}
                  className="flex flex-wrap gap-1.5"
                >
                  {[
                    ["", tr("全部分组"), localNodes.length] as const,
                    ...nodeGroups.map(
                      (g) =>
                        [
                          g,
                          g,
                          localNodes.filter((n) => n.group?.trim() === g)
                            .length,
                        ] as const,
                    ),
                    [
                      NO_GROUP,
                      tr("未分组"),
                      localNodes.filter((n) => !n.group?.trim()).length,
                    ] as const,
                  ]
                    .filter(([key, , count]) => key === "" || count > 0)
                    .map(([key, label, count]) => (
                      <button
                        key={key || "all"}
                        aria-pressed={groupFilter === key}
                        className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                          groupFilter === key
                            ? "border-foreground bg-foreground text-background dark:border-default-300 dark:bg-default-200 dark:text-foreground"
                            : "border-dashed border-divider text-default-600 hover:bg-default-100"
                        }`}
                        type="button"
                        onClick={() => setGroupFilter(key)}
                      >
                        {label}
                        <span className="tabular-nums opacity-60">{count}</span>
                      </button>
                    ))}
                </nav>
              </>
            )}
          </div>
          {(!loading || (isGroupedDisplay && nodeDisplayGroups.length > 1)) && (
            <div
              className={`${
                isGroupedDisplay && nodeDisplayGroups.length > 1
                  ? "flex"
                  : "hidden md:flex"
              } items-center gap-2.5`}
            >
              {!loading && (
                <span className="hidden items-center gap-1.5 text-xs tabular-nums text-default-400 md:inline-flex">
                  <span>↑ {formatSpeed(localSummary.totalUp)}</span>
                  <span>↓ {formatSpeed(localSummary.totalDown)}</span>
                  <span className="text-divider">·</span>
                  <span>
                    {tr("本月")} {formatFlow(localSummary.totalMonthBytes)}
                  </span>
                </span>
              )}
              {isGroupedDisplay && nodeDisplayGroups.length > 1 && (
                <ToolbarButton
                  onPress={() =>
                    setManyGroupsCollapsed(
                      nodeGroupCollapseIds,
                      !allNodeGroupsCollapsed,
                    )
                  }
                >
                  {allNodeGroupsCollapsed ? (
                    <ChevronsUpDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronsDownUp className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {allNodeGroupsCollapsed ? tr("全部展开") : tr("全部折叠")}
                  </span>
                </ToolbarButton>
              )}
            </div>
          )}
        </div>
      )}

      {/* A connection that comes up within a moment needs no notice. */}
      {!wsConnected && !wsStarting && (
        <Alert
          className="mb-3"
          color="warning"
          description={
            wsConnecting
              ? tr("监控连接中...")
              : usingPollingFallback
                ? tr("监控连接已断开，已切换为列表自动刷新兜底模式。")
                : tr("监控连接已断开，正在重连...")
          }
          variant="flat"
        />
      )}

      {loading ? (
        <PageLoadingState message="正在加载..." />
      ) : nodeList.length === 0 ? (
        <EmptyHint
          action={{ key: "add", label: tr("新建服务器"), onPress: handleAdd }}
          text={tr(
            "还没有服务器。新建后在服务器上运行安装命令，服务器就会连上面板",
          )}
        />
      ) : displayNodes.length === 0 ? (
        <EmptyHint
          text={
            isDisplayFiltered
              ? tr("没有匹配的服务器")
              : activeTab === "remote"
                ? tr("暂无远程服务器")
                : tr("暂无本地服务器")
          }
        />
      ) : viewMode === "table" ? (
        <NodeTable
          actions={rowActions}
          bizCounts={bizCounts}
          monthTraffic={monthTraffic}
          nodes={displayNodes}
          probingIds={probingIds}
          selectMode={selectMode}
          selectedIds={selectedIds}
          upgradeProgress={upgradeProgress}
        />
      ) : isGroupedDisplay ? (
        <div className="space-y-2">
          {nodeDisplayGroups.map((g) => {
            const id = `node:${groupMode}:${g.key}`;
            const folded = isGroupCollapsed(id);
            const offCount = g.items.filter(
              (n) => n.connectionStatus !== "online",
            ).length;

            return (
              <div key={g.key}>
                <GroupHeader
                  collapsed={folded}
                  count={g.items.length}
                  extra={
                    offCount > 0 ? (
                      <span className="rounded bg-danger/10 px-1.5 py-0.5 text-[11px] text-danger">
                        {tr("{count} 离线", { count: offCount })}
                      </span>
                    ) : undefined
                  }
                  title={g.title}
                  unit={tr("台")}
                  onToggle={() => toggleGroupCollapsed(id)}
                />
                {!folded &&
                  (viewMode === "cards" ? (
                    <div className="mt-2.5 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {g.items.map((node) => renderNodeCardItem(node, false))}
                    </div>
                  ) : (
                    <div className="flex flex-col">
                      {g.items.map(renderNodeRowItem)}
                    </div>
                  ))}
              </div>
            );
          })}
        </div>
      ) : viewMode === "cards" ? (
        <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
          <SortableContext
            items={sortableNodeIds}
            strategy={rectSortingStrategy}
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {displayNodes.map((node) =>
                renderNodeCardItem(node, !isDisplayFiltered),
              )}
            </div>
          </SortableContext>
        </DndContext>
      ) : (
        <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
          <SortableContext
            items={sortableNodeIds}
            strategy={rectSortingStrategy}
          >
            <div className="flex flex-col">
              {displayNodes.map(renderNodeRowItem)}
            </div>
          </SortableContext>
        </DndContext>
      )}

      {(() => {
        const node = nodeList.find((n) => n.id === sheetNodeId) ?? null;
        const isRemoteNode = node?.isRemote === 1;
        const online = node?.connectionStatus === "online";
        const usage = node ? remoteUsageMap[node.id] : undefined;
        const progress = node ? upgradeProgress[node.id] : undefined;
        const expiryMeta = node
          ? getNodeExpiryMeta(node.expiryTime, node.renewalCycle)
          : null;
        const close = () => setSheetNodeId(null);
        const rows: Array<[string, React.ReactNode]> = node
          ? isRemoteNode
            ? [
                [
                  "IP",
                  [node.serverIpV4?.trim(), node.serverIpV6?.trim()]
                    .filter(Boolean)
                    .join(" / ") ||
                    node.serverIp.trim() ||
                    "-",
                ],
                ["地址", usage?.remoteUrl || node.remoteUrl || "-"],
                ...(usage
                  ? ([
                      ["流量", formatFlow(usage.currentFlow)],
                      [
                        "流量上限",
                        usage.maxBandwidth > 0
                          ? formatFlow(usage.maxBandwidth)
                          : "不限",
                      ],
                      [
                        "占用端口",
                        `${usage.usedPorts.length} / ${Math.max(
                          usage.portRangeEnd - usage.portRangeStart + 1,
                          0,
                        )}`,
                      ],
                      ["绑定", `${usage.activeBindingNum} 条`],
                    ] as Array<[string, React.ReactNode]>)
                  : []),
              ]
            : [
                [
                  "IP",
                  [node.serverIpV4?.trim(), node.serverIpV6?.trim()]
                    .filter(Boolean)
                    .join(" / ") || node.serverIp.trim(),
                ],
                ["版本", node.version || "未知"],
                ...(online && node.systemInfo
                  ? ([
                      ["已运行", formatUptime(node.systemInfo.uptime)],
                    ] as Array<[string, React.ReactNode]>)
                  : []),
                ...(node.expiryTime && node.renewalCycle && expiryMeta
                  ? ([
                      [
                        "续费",
                        `${expiryMeta.label} · ${formatNodeRenewalTime(
                          expiryMeta.nextDueTime,
                        )}（${getNodeRenewalCycleLabel(node.renewalCycle)}）`,
                      ],
                    ] as Array<[string, React.ReactNode]>)
                  : []),
              ]
          : [];

        return (
          <ActionSheet
            actions={
              !node
                ? []
                : isRemoteNode
                  ? [
                      {
                        key: "edit",
                        label: "编辑",
                        onPress: () => handleEdit(node),
                      },
                      {
                        key: "delete",
                        label: "删除",
                        color: "danger" as const,
                        onPress: () => handleDelete(node),
                      },
                    ]
                  : [
                      ...(onOpenMonitor
                        ? [
                            {
                              key: "monitor",
                              label: "监控",
                              color: "primary" as const,
                              onPress: () => onOpenMonitor(node.id),
                            },
                          ]
                        : []),
                      {
                        key: "install",
                        label: "安装命令",
                        color: "primary" as const,
                        onPress: () => openInstallSelector(node),
                      },
                      {
                        key: "tune",
                        label: "调优",
                        disabled: !online,
                        onPress: () => setTuneNode(node),
                      },
                      ...(node.forwardMode !== "nftables"
                        ? [
                            {
                              key: "port-mux",
                              label: "443 端口复用",
                              onPress: () => setPortMuxNode(node),
                            },
                          ]
                        : []),
                      {
                        key: "edit",
                        label: "编辑",
                        onPress: () => handleEdit(node),
                      },
                      {
                        key: "billing",
                        label: "价格与到期",
                        onPress: () => setBillingNode(node),
                      },
                      {
                        key: "targets",
                        label: "测试点",
                        onPress: () => setTargetNodes([node]),
                      },
                      {
                        key: "upgrade",
                        label: "升级",
                        disabled: !online,
                        onPress: () => openUpgradeModal("single", node.id),
                      },
                      {
                        key: "rollback",
                        label: "回退",
                        disabled: !online,
                        onPress: () => handleRollbackNode(node),
                      },
                      ...(node.expiryTime &&
                      node.renewalCycle &&
                      !node.expiryReminderDismissed &&
                      expiryMeta?.isHighlighted
                        ? [
                            {
                              key: "dismiss",
                              label: "关闭到期提醒",
                              onPress: () =>
                                handleDismissExpiryReminder(node.id),
                            },
                          ]
                        : []),
                      {
                        key: "delete",
                        label: "删除",
                        color: "danger" as const,
                        onPress: () => handleDelete(node),
                      },
                    ]
            }
            isOpen={Boolean(node)}
            subtitle={
              node &&
              (isRemoteNode
                ? "远程服务器"
                : online
                  ? "在线"
                  : "离线 · agent 没有连上面板")
            }
            title={node?.name ?? ""}
            onClose={close}
          >
            {node && (
              <div className="space-y-2 text-sm">
                {isRemoteNode && node.syncError && (
                  <p className="rounded-lg bg-warning-50 px-2 py-1.5 text-xs text-warning-700 dark:bg-warning-100/10 dark:text-warning-400">
                    {getRemoteSyncErrorMessage(node.syncError)}
                  </p>
                )}
                {rows.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3">
                    <span className="shrink-0 text-default-500">{k}</span>
                    <span className="min-w-0 break-all text-right tabular-nums text-xs leading-5">
                      {v}
                    </span>
                  </div>
                ))}
                {progress && progress.percent < 100 && (
                  <Progress
                    showValueLabel
                    aria-label="升级进度"
                    color="warning"
                    label={progress.message}
                    size="sm"
                    value={progress.percent}
                  />
                )}
                {node.remark?.trim() && (
                  <p className="whitespace-pre-wrap break-all text-xs text-default-500">
                    {node.remark.trim()}
                  </p>
                )}
              </div>
            )}
          </ActionSheet>
        );
      })()}
      {/* 新增/编辑节点对话框 */}
      <NodeFormModal
        dialogTitle={dialogTitle}
        dialogVisible={dialogVisible}
        errors={errors}
        form={form}
        groups={nodeGroups}
        handleSubmit={handleSubmit}
        protocolControlsDisabled={protocolControlsDisabled}
        protocolControlsReason={protocolControlsReason}
        setDialogVisible={setDialogVisible}
        setForm={setForm}
        submitLoading={submitLoading}
      />

      <NodeTuneModal node={tuneNode} onClose={() => setTuneNode(null)} />
      <NodePortMuxModal
        node={portMuxNode}
        onClose={() => setPortMuxNode(null)}
      />
      <NodeBillingModal
        node={billingNode}
        onClose={() => setBillingNode(null)}
        onSaved={(id, value) =>
          setNodeList((prev) =>
            prev.map((n) => (n.id === id ? { ...n, ...value } : n)),
          )
        }
      />

      {/* 回退确认模态框 */}
      <RollbackNodeModal
        confirmRollback={confirmRollback}
        nodeToRollback={nodeToRollback}
        rollbackModalOpen={rollbackModalOpen}
        setRollbackModalOpen={setRollbackModalOpen}
      />

      {/* 删除确认模态框 */}
      <DeleteNodeModal
        confirmDelete={confirmDelete}
        deleteLoading={deleteLoading}
        deleteModalOpen={deleteModalOpen}
        nodeToDelete={nodeToDelete}
        setDeleteModalOpen={setDeleteModalOpen}
      />

      {/* 安装命令模态框 */}
      <InstallCommandModal
        currentNodeName={currentNodeName}
        handleCopyCommand={handleCopyCommand}
        installCommandModal={installCommandModal}
        installCommands={installCommands}
        setInstallCommandModal={setInstallCommandModal}
      />

      {/* 版本选择升级模态框 */}
      <UpgradeNodeModal
        handleConfirmUpgrade={handleConfirmUpgrade}
        releases={releases}
        releasesLoading={releasesLoading}
        selectedIds={selectedIds}
        selectedVersion={selectedVersion}
        setSelectedVersion={setSelectedVersion}
        setUpgradeModalOpen={setUpgradeModalOpen}
        upgradeModalOpen={upgradeModalOpen}
        upgradeTarget={upgradeTarget}
      />

      {/* 批量删除确认模态框 */}
      <BatchDeleteNodesModal
        batchDeleteModalOpen={batchDeleteModalOpen}
        batchLoading={batchLoading}
        handleBatchDelete={handleBatchDelete}
        selectedIds={selectedIds}
        setBatchDeleteModalOpen={setBatchDeleteModalOpen}
      />

      <NodeFilterModal
        isFilterModalOpen={isFilterModalOpen}
        nodeExpiryStats={nodeExpiryStats}
        nodeFilterMode={nodeFilterMode}
        resetNodeFilterMode={resetNodeFilterMode}
        setIsFilterModalOpen={setIsFilterModalOpen}
        setNodeFilterMode={setNodeFilterMode}
      />
      <RouteModal
        nodeId={routeNode?.id ?? null}
        nodeName={routeNode?.name}
        onClose={() => setRouteNode(null)}
      />
      <LatencyTrendModal
        nodeId={trendNode?.id ?? null}
        nodeName={trendNode?.name}
        onClose={() => setTrendNode(null)}
      />
      <LatencyTargetsModal
        nodes={targetNodes}
        onClose={() => setTargetNodes([])}
        onSaved={() => loadNodes({ silent: true })}
      />
    </PageShell>
  );
}
