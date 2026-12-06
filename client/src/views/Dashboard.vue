<script setup>
import { computed } from 'vue';
import { useStore } from '../store';
import { fmtMs, fmtPct, fmtDuration, fmtClock, overallLabel } from '../format';
import TargetCard from '../components/TargetCard.vue';

const props = defineProps({ busyProbe: { type: [String, null], default: null } });
const emit = defineEmits(['select', 'probe', 'add']);
const { state, targets, problemTargets, stats } = useStore();

const now = computed(() => state.data?.now || Date.now());
const note = computed(() => state.config?.ui?.note || '');
const openIncidents = computed(() => state.data?.incidents?.openList || []);

const tiles = computed(() => [
	{
		key: 'status',
		label: '网络状态',
		value: overallLabel(state.data?.overall),
		sub: `${stats.value.ok}/${stats.value.total} 个目标正常`,
		cls: state.data?.overall || 'unknown',
	},
	{
		key: 'avg',
		label: '当前平均延迟',
		value: stats.value.avgMs === null ? '—' : `${fmtMs(stats.value.avgMs)} ms`,
		sub: '按目标平均',
		cls: '',
	},
	{
		key: 'loss',
		label: '1 小时平均丢包',
		value: stats.value.lossAvg === null ? '—' : fmtPct(stats.value.lossAvg),
		sub: '越低越好',
		cls: stats.value.lossAvg > 5 ? 'degraded' : '',
	},
	{
		key: 'inc',
		label: '24 小时告警',
		value: `${state.data?.incidents?.last24h ?? 0} 次`,
		sub: `未处理 ${state.data?.incidents?.open ?? 0} 条`,
		cls: (state.data?.incidents?.last24h ?? 0) > 0 ? 'degraded' : '',
	},
]);

const probeRate = computed(() => {
	const p = state.data?.probe;
	if (!p || !p.total) return '—';
	return `${((p.failed / p.total) * 100).toFixed(1)}%`;
});
</script>

<template>
	<section class="dash">
		<div class="hero card">
			<div class="hero-left">
				<div class="hero-title">
					<span class="state-dot" :class="(state.data?.overall === 'unknown') ? '' : state.data?.overall"></span>
					{{ overallLabel(state.data?.overall) }}
				</div>
				<div class="hero-sub">{{ note || '持续探测内网链路，异常时自动通知' }}</div>
				<div class="hero-meta">
					<span class="mono">{{ stats.total }}</span> 个目标 ·
					<span class="mono">{{ fmtDuration(state.data?.uptimeSec) }}</span> 前启动 ·
					失败探测率 <span class="mono">{{ probeRate }}</span>
				</div>
			</div>
			<div class="hero-tiles">
				<div v-for="t in tiles" :key="t.key" class="tile" :class="t.cls">
					<div class="tile-label">{{ t.label }}</div>
					<div class="tile-value">{{ t.value }}</div>
					<div class="tile-sub">{{ t.sub }}</div>
				</div>
			</div>
		</div>

		<div v-if="openIncidents.length" class="alert-strip card">
			<div class="alert-head">
				<span class="pulse"></span>
				当前有 {{ openIncidents.length }} 条未处理事件（确认或删除后不再显示在首页）
			</div>
			<div class="alert-list">
				<button
					v-for="inc in openIncidents"
					:key="inc.id"
					class="alert-item"
					@click="emit('select', targets.find((t) => t.id === inc.targetId) || { id: inc.targetId })"
				>
					<span class="chip" :class="inc.kind">{{ inc.kind === 'offline' ? '离线' : '波动' }}</span>
					<span class="alert-name">{{ inc.targetName }}</span>
					<span class="mono muted">{{ inc.targetHost }}</span>
					<span class="muted">始于 {{ fmtClock(inc.startedAt) }}</span>
				</button>
			</div>
		</div>

		<div class="section-title">
			<span>监控目标</span>
			<span class="muted">{{ problemTargets.length ? `${problemTargets.length} 个异常` : '全部正常' }}</span>
		</div>

		<div v-if="!targets.length" class="card empty">
			<div style="font-size: 34px; margin-bottom: 10px">📡</div>
			<div>还没有监控目标</div>
			<div class="muted" style="margin-top: 6px">添加光猫、路由器、NAS、外网 DNS 等地址，就能开始记录网络质量。</div>
			<button class="btn btn-primary" style="margin-top: 18px" @click="emit('add')">添加第一个目标</button>
		</div>

		<div v-else class="grid">
			<TargetCard
				v-for="t in targets"
				:key="t.id"
				:target="t"
				:now="now"
				@select="emit('select', t)"
				@probe="emit('probe', t)"
			/>
		</div>
	</section>
</template>

<style scoped>
.dash {
	margin-top: 22px;
}

.hero {
	margin-top: 22px;
	display: flex;
	align-items: center;
	gap: 28px;
	padding: 22px 24px;
	flex-wrap: wrap;
}

.hero-left {
	min-width: 230px;
	flex: 1;
}

.hero-title {
	display: flex;
	align-items: center;
	gap: 10px;
	font-size: 26px;
	font-weight: 700;
	letter-spacing: -0.01em;
}

.hero-sub {
	margin-top: 8px;
	font-size: 13px;
	color: var(--muted);
}

.hero-meta {
	margin-top: 12px;
	font-size: 12px;
	color: #7f93b1;
	display: flex;
	gap: 6px;
	flex-wrap: wrap;
}

.hero-tiles {
	display: grid;
	grid-template-columns: repeat(4, minmax(120px, 1fr));
	gap: 12px;
	flex: 2;
	min-width: 320px;
}

.tile {
	padding: 12px 14px;
	border-radius: 13px;
	border: 1px solid var(--border);
	background: rgba(255, 255, 255, 0.03);
}

.tile.ok {
	border-color: rgba(52, 211, 153, 0.3);
	background: rgba(52, 211, 153, 0.07);
}

.tile.degraded {
	border-color: rgba(251, 191, 36, 0.3);
	background: rgba(251, 191, 36, 0.07);
}

.tile.offline {
	border-color: rgba(248, 113, 113, 0.32);
	background: rgba(248, 113, 113, 0.07);
}

.tile-label {
	font-size: 11px;
	color: #8ea3c1;
	letter-spacing: 0.04em;
}

.tile-value {
	margin-top: 6px;
	font-size: 19px;
	font-weight: 600;
	letter-spacing: -0.01em;
}

.tile-sub {
	margin-top: 4px;
	font-size: 11px;
	color: #8ea3c1;
}

.alert-strip {
	margin-top: 16px;
	padding: 14px 16px;
	border-color: rgba(248, 113, 113, 0.32);
	background: rgba(60, 17, 17, 0.42);
}

.alert-head {
	display: flex;
	align-items: center;
	gap: 9px;
	font-size: 13px;
	color: #ffc9c9;
	font-weight: 600;
}

.pulse {
	width: 8px;
	height: 8px;
	border-radius: 50%;
	background: var(--bad);
	animation: pulse-bad 1.6s ease-in-out infinite;
}

.alert-list {
	margin-top: 10px;
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.alert-item {
	appearance: none;
	border: 0;
	background: rgba(255, 255, 255, 0.03);
	border-radius: 10px;
	padding: 9px 12px;
	display: flex;
	align-items: center;
	gap: 10px;
	font-family: inherit;
	font-size: 12.5px;
	color: var(--text-soft);
	cursor: pointer;
	text-align: left;
	transition: background 0.16s ease;
}

.alert-item:hover {
	background: rgba(255, 255, 255, 0.07);
}

.alert-name {
	font-weight: 600;
	color: var(--text);
}

.grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
	gap: 14px;
}

@media (max-width: 860px) {
	.hero {
		padding: 16px;
		gap: 16px;
		flex-direction: column;
		align-items: stretch;
	}
	.hero-left {
		min-width: 0;
	}
	.hero-tiles {
		grid-template-columns: repeat(2, minmax(0, 1fr));
		min-width: 0;
		width: 100%;
		flex: none;
	}
	.grid {
		grid-template-columns: 1fr;
	}
}
</style>
