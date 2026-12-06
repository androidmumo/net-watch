<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api';
import { fmtMs, fmtPct, fmtDuration, fmtFull, targetAddr, TYPE_LABEL } from '../format';
import { useStore } from '../store';
import HistoryChart from './HistoryChart.vue';
import StateChip from './StateChip.vue';

const props = defineProps({ target: { type: Object, required: true } });
const emit = defineEmits(['close', 'edit', 'probe']);
const { toast } = useStore();

const ranges = [
	{ key: '5m', label: '5 分钟' },
	{ key: '1h', label: '1 小时' },
	{ key: '6h', label: '6 小时' },
	{ key: '24h', label: '24 小时' },
	{ key: '7d', label: '7 天' },
];
const range = ref('1h');
const history = ref({ points: [], mode: 'agg' });
const incidents = ref([]);
const loading = ref(false);

async function loadHistory() {
	loading.value = true;
	try {
		history.value = await api.history(props.target.id, range.value);
	} catch (err) {
		toast(err.message, 'error');
	} finally {
		loading.value = false;
	}
}

async function loadIncidents() {
	try {
		const data = await api.incidents({ targetId: props.target.id, limit: 8, range: '30d' });
		incidents.value = data.incidents || [];
	} catch {
		incidents.value = [];
	}
}

const summary = computed(() => {
	const t = props.target;
	return [
		{ k: '当前延迟', v: t.last && t.last.ok ? `${fmtMs(t.last.rtt)} ms` : '—' },
		{ k: '窗口丢包', v: fmtPct(t.window?.lossPct), bad: (t.window?.lossPct || 0) > 5 },
		{ k: '窗口平均', v: t.window?.avgMs ? `${fmtMs(t.window.avgMs)} ms` : '—' },
		{ k: '抖动', v: t.window?.jitterMs !== null && t.window?.jitterMs !== undefined ? `${fmtMs(t.window.jitterMs)} ms` : '—' },
		{ k: '1 小时丢包', v: t.hour ? fmtPct(t.hour.loss) : '—', bad: (t.hour?.loss || 0) > 5 },
		{ k: '24 小时丢包', v: t.day ? fmtPct(t.day.loss) : '—', bad: (t.day?.loss || 0) > 5 },
		{ k: '探测间隔', v: `${(t.interval / 1000).toFixed(t.interval % 1000 ? 1 : 0)} s` },
		{ k: '状态持续', v: t.stateSince ? fmtDuration((Date.now() - t.stateSince) / 1000) : '—' },
	];
});

watch(range, loadHistory);
watch(
	() => props.target.id,
	() => {
		loadHistory();
		loadIncidents();
	},
);
onMounted(() => {
	loadHistory();
	loadIncidents();
});
</script>

<template>
	<div class="overlay" @click.self="emit('close')">
		<div class="detail card">
			<header class="dhead">
				<div class="dtitle">
					<span class="state-dot" :class="target.state === 'disabled' ? '' : target.state"></span>
					<span class="name">{{ target.name }}</span>
					<span class="chip accent">{{ TYPE_LABEL[target.type] || target.type }}</span>
					<StateChip :state="target.state" dense />
				</div>
				<div class="daddr mono">{{ targetAddr(target) }}<span v-if="target.note" class="note"> · {{ target.note }}</span></div>
				<button class="btn icon-btn close" @click="emit('close')">✕</button>
			</header>

			<div class="stats">
				<div v-for="s in summary" :key="s.k" class="stat" :class="{ bad: s.bad }">
					<div class="k">{{ s.k }}</div>
					<div class="v mono">{{ s.v }}</div>
				</div>
			</div>

			<div class="chart-head">
				<div class="ranges">
					<button v-for="r in ranges" :key="r.key" class="range-btn" :class="{ active: range === r.key }" @click="range = r.key">
						{{ r.label }}
					</button>
				</div>
				<div class="chart-actions">
					<span v-if="loading" class="spin"></span>
					<span class="muted small">{{ history.points.length }} 个数据点</span>
					<button class="btn" @click="emit('probe')">立即探测</button>
					<button class="btn" @click="emit('edit')">编辑</button>
				</div>
			</div>

			<HistoryChart :points="history.points" :mode="history.mode" :range="range" :height="280" />

			<div class="inc-head">
				<span>最近事件</span>
				<a class="muted small" :href="api.exportUrl({ targetId: target.id, range: '24h' })" download>导出 24h CSV</a>
			</div>
			<div v-if="!incidents.length" class="muted small pad">近 30 天没有告警事件 🎉</div>
			<div v-else class="inc-list">
				<div v-for="inc in incidents" :key="inc.id" class="inc-row" :class="inc.severity">
					<span class="chip" :class="inc.kind === 'offline' ? 'offline' : 'degraded'">{{ inc.kind === 'offline' ? '离线' : '波动' }}</span>
					<span class="mono muted small">{{ fmtFull(inc.startedAt) }}</span>
					<span class="small">
						{{ inc.endedAt ? `持续 ${fmtDuration((inc.endedAt - inc.startedAt) / 1000)}` : '未恢复' }}
					</span>
				</div>
			</div>
		</div>
	</div>
</template>

<style scoped>
.overlay {
	position: fixed;
	inset: 0;
	z-index: 60;
	background: rgba(4, 8, 16, 0.72);
	backdrop-filter: blur(6px);
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 20px;
	animation: fade 0.16s ease-out;
}

@keyframes fade {
	from {
		opacity: 0;
	}
	to {
		opacity: 1;
	}
}

.detail {
	width: min(920px, 100%);
	max-height: 92vh;
	overflow-y: auto;
	padding: 18px 20px 22px;
	animation: pop 0.18s ease-out;
}

@keyframes pop {
	from {
		transform: translateY(10px) scale(0.99);
		opacity: 0;
	}
	to {
		transform: none;
		opacity: 1;
	}
}

.dhead {
	display: flex;
	align-items: center;
	gap: 10px;
	flex-wrap: wrap;
}

.dtitle {
	display: flex;
	align-items: center;
	gap: 8px;
	flex: 1;
	min-width: 0;
}

.name {
	font-size: 18px;
	font-weight: 700;
}

.daddr {
	width: 100%;
	font-size: 12px;
	color: var(--muted);
}

.note {
	color: #7f93b1;
}

.close {
	margin-left: auto;
}

.stats {
	margin-top: 16px;
	display: grid;
	grid-template-columns: repeat(4, minmax(0, 1fr));
	gap: 10px;
}

.stat {
	padding: 10px 12px;
	border-radius: 11px;
	background: rgba(255, 255, 255, 0.035);
	border: 1px solid var(--border);
}

.stat.bad {
	border-color: rgba(248, 113, 113, 0.32);
	background: rgba(248, 113, 113, 0.07);
}

.stat .k {
	font-size: 10.5px;
	color: #93a8c6;
}

.stat .v {
	margin-top: 4px;
	font-size: 14px;
	font-weight: 600;
	color: var(--text-soft);
}

.chart-head {
	margin-top: 18px;
	display: flex;
	align-items: center;
	gap: 12px;
	flex-wrap: wrap;
}

.ranges {
	display: flex;
	gap: 4px;
	padding: 3px;
	border-radius: 10px;
	background: rgba(255, 255, 255, 0.04);
	border: 1px solid var(--border);
}

.range-btn {
	appearance: none;
	border: 0;
	background: transparent;
	color: var(--muted);
	font-family: inherit;
	font-size: 12px;
	padding: 6px 11px;
	border-radius: 8px;
	cursor: pointer;
}

.range-btn:hover {
	color: var(--text-soft);
}

.range-btn.active {
	background: rgba(56, 189, 248, 0.16);
	color: #c6efff;
}

.chart-actions {
	margin-left: auto;
	display: flex;
	align-items: center;
	gap: 10px;
}

.small {
	font-size: 11.5px;
}

.inc-head {
	margin-top: 20px;
	display: flex;
	align-items: center;
	justify-content: space-between;
	font-size: 12px;
	color: var(--muted);
	letter-spacing: 0.03em;
}

.inc-list {
	margin-top: 10px;
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.inc-row {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 8px 12px;
	border-radius: 10px;
	background: rgba(255, 255, 255, 0.03);
	border-left: 2px solid var(--bad);
}

.inc-row.warning {
	border-left-color: var(--warn);
}

.inc-row.info {
	border-left-color: var(--ok);
}

.pad {
	padding: 14px 2px;
}

@media (max-width: 720px) {
	.stats {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.detail {
		padding: 14px;
		max-height: 96vh;
	}
}
</style>
