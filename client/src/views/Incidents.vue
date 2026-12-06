<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api';
import { fmtDuration, fmtFull, fmtMs, fmtPct } from '../format';
import { useStore } from '../store';

const emit = defineEmits(['select']);
const { toast } = useStore();

const status = ref('all');
const range = ref('7d');
const loading = ref(false);
const items = ref([]);
const openCount = ref(0);

const statusOptions = [
	{ key: 'all', label: '全部' },
	{ key: 'open', label: '未恢复' },
	{ key: 'unacked', label: '未确认' },
	{ key: 'acked', label: '已确认' },
];

const rangeOptions = [
	{ key: '24h', label: '24 小时' },
	{ key: '7d', label: '7 天' },
	{ key: '30d', label: '30 天' },
	{ key: 'all', label: '全部' },
];

async function load() {
	loading.value = true;
	try {
		const data = await api.incidents({ status: status.value, range: range.value, limit: 100 });
		items.value = data.incidents || [];
		openCount.value = data.open || 0;
	} catch (err) {
		toast(err.message, 'error');
	} finally {
		loading.value = false;
	}
}

async function ack(inc) {
	try {
		await api.ackIncident(inc.id);
		inc.ack = true;
		toast('已标记确认，已从首页移除', 'ok');
	} catch (err) {
		toast(err.message, 'error');
	}
}

async function remove(inc) {
	if (!window.confirm(`彻底删除「${inc.targetName}」这条告警？删了就找不回来了。`)) return;
	try {
		await api.deleteIncident(inc.id);
		items.value = items.value.filter((x) => x.id !== inc.id);
		toast('已删除', 'ok');
	} catch (err) {
		toast(err.message, 'error');
	}
}

const ackedCount = computed(() => items.value.filter((x) => x.ack).length);
const closedCount = computed(() => items.value.filter((x) => x.endedAt).length);

async function clear(mode) {
	const label = { acked: '所有已确认的告警', closed: '所有已恢复的告警', all: '全部告警（含未恢复）' }[mode];
	if (!window.confirm(`确定彻底删除${label}？删了就找不回来了。`)) return;
	try {
		const res = await api.clearIncidents(mode);
		toast(`已清理 ${res.removed} 条`, 'ok');
		await load();
	} catch (err) {
		toast(err.message, 'error');
	}
}

const grouped = computed(() => {
	const today = new Date();
	today.setHours(0, 0, 0, 0);
	const groups = new Map();
	for (const inc of items.value) {
		const d = new Date(inc.startedAt);
		d.setHours(0, 0, 0, 0);
		const key = d.getTime();
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(inc);
	}
	return [...groups.entries()].sort((a, b) => b[0] - a[0]);
});

function dayLabel(ts) {
	const d = new Date(ts);
	const t = new Date();
	t.setHours(0, 0, 0, 0);
	const diff = Math.round((t.getTime() - d.getTime()) / 86400000);
	if (diff === 0) return '今天';
	if (diff === 1) return '昨天';
	return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

watch([status, range], load);
onMounted(load);
</script>

<template>
	<section class="incidents">
		<div class="section-title">
			<span>告警事件</span>
			<span class="muted">未恢复 {{ openCount }} 条</span>
		</div>

		<div class="filters card">
			<div class="filter-group">
				<span class="filter-label">状态</span>
				<button
					v-for="o in statusOptions"
					:key="o.key"
					class="filter-btn"
					:class="{ active: status === o.key }"
					@click="status = o.key"
				>
					{{ o.label }}
				</button>
			</div>
			<div class="filter-group">
				<span class="filter-label">时间</span>
				<button
					v-for="o in rangeOptions"
					:key="o.key"
					class="filter-btn"
					:class="{ active: range === o.key }"
					@click="range = o.key"
				>
					{{ o.label }}
				</button>
			</div>
			<div class="filter-group" style="margin-left: auto">
				<button class="btn" :disabled="loading || !ackedCount" @click="clear('acked')">清理已确认{{ ackedCount ? `（${ackedCount}）` : '' }}</button>
				<button class="btn" :disabled="loading || !closedCount" @click="clear('closed')">清理已恢复{{ closedCount ? `（${closedCount}）` : '' }}</button>
				<button class="btn btn-danger" :disabled="loading" @click="clear('all')">清空全部</button>
			</div>
			<button class="btn" :disabled="loading" @click="load">
				<span v-if="loading" class="spin"></span> 刷新
			</button>
		</div>

		<div v-if="!items.length" class="card empty">
			<div style="font-size: 32px; margin-bottom: 8px">🎉</div>
			{{ loading ? '加载中…' : '这个筛选条件下没有告警事件' }}
		</div>

		<div v-else class="timeline">
			<div v-for="[day, list] in grouped" :key="day" class="day-group">
				<div class="day-label">{{ dayLabel(day) }} · {{ list.length }} 条</div>
				<div
					v-for="inc in list"
					:key="inc.id"
					class="inc card"
					:class="[inc.severity, { open: !inc.endedAt }]"
					@click="emit('select', { id: inc.targetId })"
				>
					<div class="sev-bar"></div>
					<div class="inc-main">
						<div class="inc-head">
							<span class="chip" :class="inc.kind === 'offline' ? 'offline' : 'degraded'">
								{{ inc.kind === 'offline' ? '离线' : '网络波动' }}
							</span>
							<span class="inc-name">{{ inc.targetName }}</span>
							<span class="mono muted">{{ inc.targetHost }}</span>
							<span v-if="!inc.endedAt" class="chip offline">未恢复</span>
							<span v-if="inc.ack" class="chip idle">已确认</span>
						</div>
						<div class="inc-meta">
							<span>{{ fmtFull(inc.startedAt) }}</span>
							<span v-if="inc.endedAt">→ {{ fmtFull(inc.endedAt) }}（持续 {{ fmtDuration((inc.endedAt - inc.startedAt) / 1000) }}）</span>
							<span v-else>已持续 {{ fmtDuration((Date.now() - inc.startedAt) / 1000) }}</span>
							<span v-if="inc.detail?.metrics?.avgMs">平均 {{ fmtMs(inc.detail.metrics.avgMs) }} ms</span>
							<span v-if="inc.detail?.metrics?.lossPct !== undefined">丢包 {{ fmtPct(inc.detail.metrics.lossPct) }}</span>
							<span v-if="inc.detail?.closedBy === 'config-change'" class="muted">（配置变更后关闭）</span>
						</div>
					</div>
					<div class="inc-actions">
						<button v-if="!inc.ack" class="btn" @click.stop="ack(inc)">标记确认</button>
						<button class="btn btn-danger" @click.stop="remove(inc)">删除</button>
					</div>
				</div>
			</div>
		</div>
	</section>
</template>

<style scoped>
.incidents {
	margin-top: 22px;
}

.filters {
	display: flex;
	align-items: center;
	gap: 18px;
	padding: 12px 16px;
	flex-wrap: wrap;
}

.filter-group {
	display: flex;
	align-items: center;
	gap: 6px;
}

.filter-label {
	font-size: 11.5px;
	color: var(--muted);
	margin-right: 2px;
}

.filter-btn {
	appearance: none;
	border: 1px solid transparent;
	background: rgba(255, 255, 255, 0.04);
	color: var(--muted);
	font-family: inherit;
	font-size: 12px;
	padding: 6px 11px;
	border-radius: 9px;
	cursor: pointer;
	transition: all 0.16s ease;
}

.filter-btn:hover {
	color: var(--text-soft);
	background: rgba(255, 255, 255, 0.08);
}

.filter-btn.active {
	background: rgba(56, 189, 248, 0.16);
	color: #c6efff;
	border-color: rgba(56, 189, 248, 0.3);
}

.timeline {
	margin-top: 18px;
	display: flex;
	flex-direction: column;
	gap: 22px;
}

.day-label {
	font-size: 12px;
	color: var(--muted);
	margin-bottom: 8px;
	letter-spacing: 0.04em;
}

.day-group {
	display: flex;
	flex-direction: column;
}

.inc {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 12px 14px 12px 0;
	margin-bottom: 8px;
	cursor: pointer;
	overflow: hidden;
	transition: background 0.16s ease, border-color 0.16s ease;
}

.inc:hover {
	background: var(--panel-hover);
	border-color: var(--border-strong);
}

.inc.open {
	border-color: rgba(248, 113, 113, 0.34);
}

.inc.warning {
	border-color: rgba(251, 191, 36, 0.28);
}

.sev-bar {
	width: 3px;
	align-self: stretch;
	background: var(--bad);
	border-radius: 0 3px 3px 0;
}

.inc.warning .sev-bar {
	background: var(--warn);
}

.inc-main {
	flex: 1;
	min-width: 0;
	padding-left: 2px;
}

.inc-head {
	display: flex;
	align-items: center;
	gap: 9px;
	flex-wrap: wrap;
}

.inc-name {
	font-size: 14px;
	font-weight: 600;
}

.inc-meta {
	margin-top: 6px;
	display: flex;
	gap: 14px;
	flex-wrap: wrap;
	font-size: 11.5px;
	color: var(--muted);
	padding-left: 1px;
}

.inc .btn {
	font-size: 12px;
	padding: 6px 11px;
}

.inc-actions {
	display: flex;
	gap: 8px;
	flex-shrink: 0;
	align-items: center;
}
</style>
