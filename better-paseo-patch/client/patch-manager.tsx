import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, SettingsCard, SettingsRow, SettingsSection, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { checkPatches, runPatch } from "../shared/patches-rpc";

const changes = [
  { title: "LaTeX 公式渲染", detail: "支持已完成回复的行内、块级和表格公式。" },
  { title: "回复底栏间距", detail: "在回复底栏与下一条提问之间留出空间。" },
  { title: "增强提问气泡", detail: "桌面端和网页端常驻操作栏，有记录时显示 Token 明细，并保留原生附件预览。" },
  { title: "回复图片复制", detail: "桌面端和网页端右键复制图片，可粘贴为 PNG。" },
];
const status = {
  applied: "已应用",
  unapplied: "未应用",
  overwritten: "官方安装已替换",
  changed: "安装文件有其他改动",
  outdated: "检测到旧补丁或未完成的切换",
};

export function PatchSettings({ theme: { colors }, host, layout }: PluginSurfaceProps) {
  const check = useRpc(checkPatches);
  const run = useRpc(runPatch);
  const toast = useToast();
  const inventory = useQuery({
    queryKey: ["better-paseo-patch-package", host.id],
    queryFn: () => check({}),
    refetchInterval: (query) => query.state.data?.result?.outcome === "running" ? 2_000 : false,
    retry: false,
  });
  const operation = useMutation({
    mutationFn: async (input: Parameters<typeof run>[0]) => {
      const reply = await run(input);
      if (!reply.accepted) throw new Error(reply.reason ?? "无法执行补丁操作。");
    },
    onError: (error) => toast.error(error.message),
    onSettled: async () => { await inventory.refetch(); },
  });
  const data = inventory.data;
  const busy = operation.isPending || data?.result?.outcome === "running";
  const revision = data?.installedRevision;
  const canApply = !!data?.compatible && data.state !== "applied" && data.state !== "changed";
  const installed = data?.installedVersion && revision ? `${data.installedVersion} (${revision.slice(0, 7)})` : "未安装";
  const statusColor = busy ? colors.accent : data?.state === "applied" ? colors.statusSuccess : colors.foregroundMuted;
  const refreshColor = inventory.isFetching ? colors.foregroundMuted : colors.foreground;
  const refresh = (
    <Pressable accessibilityRole="button" disabled={inventory.isFetching}
      onPress={() => { void inventory.refetch(); }} testID="patch-check-all"
      style={({ pressed }) => [styles.button, styles.refresh, { borderColor: colors.border,
        backgroundColor: pressed ? colors.surface2 : colors.surface1 }]}>
      {inventory.isFetching
        ? <ActivityIndicator size="small" color={refreshColor} />
        : <Icon name="RefreshCw" size={14} color={refreshColor} />}
      <Text style={[styles.buttonLabel, { color: refreshColor }]}>{inventory.isFetching ? "检查中…" : "检查状态"}</Text>
    </Pressable>
  );

  return (
    <SettingsSection title="Better Paseo 补丁包" trailing={refresh}>
      <View style={styles.sectionContent}>
        {inventory.error && <SettingsCard><SettingsRow label="状态检查失败" error={inventory.error.message} /></SettingsCard>}
        {!data && !inventory.error && <ActivityIndicator color={colors.foregroundMuted} accessibilityLabel="正在检查补丁包" />}
        {data && (
          <SettingsCard>
            <View style={[styles.body, layout.compact && styles.compactBody]}>
              <View style={styles.summary}>
                <View style={styles.version}>
                  <Text style={[styles.title, { color: colors.foreground }]}>
                    {data.packageVersion ? `补丁包 ${data.packageVersion}` : "当前安装没有匹配的补丁包"}
                  </Text>
                  <Text style={[styles.detail, { color: colors.foregroundMuted }]}>本机 Better Paseo {installed}</Text>
                </View>
                <View style={[styles.status, { backgroundColor: colors.surface2 }]}>
                  <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
                  <Text style={[styles.statusLabel, { color: colors.foreground }]} accessibilityLiveRegion="polite">
                    {busy ? "处理中…" : status[data.state]}
                  </Text>
                </View>
              </View>

              <View style={[styles.features, styles.divider, { borderColor: colors.border },
                layout.compact && styles.compactStack]}>
                {changes.map(({ title, detail }) => (
                  <View key={title} style={[styles.feature, !layout.compact && styles.featureColumn]}>
                    <Text style={[styles.featureTitle, { color: colors.foreground }]}>{title}</Text>
                    <Text style={[styles.detail, { color: colors.foregroundMuted }]}>{detail}</Text>
                  </View>
                ))}
              </View>

              <View style={[styles.footer, styles.divider, { borderColor: colors.border },
                layout.compact && styles.compactStack]}>
                <Text style={[styles.detail, { color: colors.foregroundMuted }]}>可用版本 {data.versions.join(" · ")}</Text>
                {revision && (
                  <View style={[styles.actions, !layout.compact && styles.alignRight]}>
                    {([{ action: "apply", label: "应用补丁包", allowed: canApply },
                      { action: "restore", label: "回退补丁包", allowed: data.canRestore }] as const)
                      .map(({ action, label, allowed }) => {
                        const disabled = !allowed || busy || !!inventory.error;
                        const primary = action === "apply" && !disabled;
                        const borderColor = disabled ? colors.border : primary ? colors.accent : colors.statusDanger;
                        const color = disabled ? colors.foregroundMuted : primary ? colors.accentForeground : colors.statusDanger;
                        return (
                          <Pressable key={action} accessibilityRole="button" disabled={disabled}
                            onPress={() => operation.mutate({ action, revision })}
                            style={({ pressed }) => [styles.button,
                              { borderColor, backgroundColor: primary ? colors.accent : colors.surface1 },
                              pressed && styles.pressed, disabled && styles.disabled]}>
                            <Text style={[styles.buttonLabel, { color }]}>{label}</Text>
                          </Pressable>
                        );
                      })}
                  </View>
                )}
              </View>
              {data.result?.outcome === "failure" &&
                <Text style={[styles.detail, { color: colors.statusDanger }]}>{data.result.detail}</Text>}
            </View>
          </SettingsCard>
        )}
      </View>
    </SettingsSection>
  );
}

const styles = StyleSheet.create({
  sectionContent: { marginTop: 12, gap: 8 },
  body: { padding: 20, gap: 16 },
  compactBody: { padding: 16 },
  summary: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 12 },
  version: { flexGrow: 1, flexShrink: 1, gap: 4 },
  title: { fontSize: 17, fontWeight: "600" },
  detail: { fontSize: 13, lineHeight: 19, flexShrink: 1 },
  status: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6,
    borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5, maxWidth: "100%" },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusLabel: { fontSize: 12, fontWeight: "500", flexShrink: 1 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14 },
  features: { flexDirection: "row", flexWrap: "wrap", gap: 14 },
  compactStack: { flexDirection: "column", alignItems: "stretch" },
  feature: { gap: 3 },
  featureColumn: { flexBasis: 160, flexGrow: 1 },
  featureTitle: { fontSize: 14, fontWeight: "500" },
  footer: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  alignRight: { marginLeft: "auto" },
  button: { alignItems: "center", justifyContent: "center", minHeight: 40, borderWidth: 1,
    borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  refresh: { flexDirection: "row", gap: 7 },
  buttonLabel: { fontSize: 13, fontWeight: "500" },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.65 },
});
