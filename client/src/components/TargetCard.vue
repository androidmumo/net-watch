<script setup>
import { computed } from 'vue';
import { fmtMs, fmtPct, fmtAgo, targetAddr, TYPE_LABEL, STATE_HINT } from '../format';
import Sparkline from './Sparkline.vue';
import StateChip from './StateChip.vue';

const props = defineProps({
	target: { type: Object, required: true },
	now: { type: Number, default: () => Date.now() },
});
const emit = defineEmits(['select', 'probe']);

const state = computed(() => props.target.state || 'unknown');
const displayRtt = computed(() => {
	const last = props.target.last;
	if (!last || !last.ok) return null;
	return last.rtt;
});
const windowStats = computed(() => props.target.window || {});
const hour = computed(() => props.target.hour || null);
</script>

<template>
	<article class="tcard card" :class="state" @click="emit('select', target)">
		<div class="head">
			<span class="state-dot" :class="state === 'disabled' ? '' : state"></span>
			<div class="title">
				<div class="name">{{ target.name }}</div>
				<div class="addr mono">{{ targetAddr(target) }}</div>
			</div>
			<span class="chip accent type">{{ TYPE_LABEL[target.type] || target.type }}</span>
		</div>

		<div class="metric">
			<div class="value mono" :class="state">
				<template v-if="displayRtt !== null">{{ fmtMs(displayRtt) }}<span class="unit">ms</span></template>
				<template v-else-if="state === 'offline'">离线</template>
				<template v-else>—</template>
			</div>
			<div class="right">
				<StateChip :state="state" dense />
				<div class="sub muted">{{ target.last ? fmtAgo(target.last.ts, now) : '等待首个样本' }}</div>
			</div>
		</div>

		<Sparkline :points="target.spark" :state="state" />

		<div class="foot">
			<div class="stat">
				<span class="k">丢包</span>
				<span class="v mono" :class="{ bad: (windowStats.lossPct || 0) > 0 }">{{ fmtPct(windowStats.lossPct) }}</span>
			</div>
			<div class="stat">
				<span class="k">最小/最大</span>
				<span class="v mono">{{ fmtMs(windowStats.minMs) }}/{{ fmtMs(windowStats.maxMs) }}</span>
			</div>
			<div class="stat">
				<span class="k">1 小时丢包</span>
				<span class="v mono">{{ hour ? fmtPct(hour.loss) : '—' }}</span>
			</div>
			<button class="btn btn-ghost probe" :title="STATE_HINT[state]" @click.stop="emit('probe', target)">探测</button>
		</div>
	</article>
</template>

<style scoped>
.tcard {
	padding: 16px 16px 12px;
	cursor: pointer;
	transition: transform 0.16s ease, border-color 0.16s ease, background 0.16s ease;
	display: flex;
	flex-direction: column;
	gap: 10px;
	position: relative;
	overflow: hidden;
}

.tcard::before {
	content: '';
	position: absolute;
	inset: 0 0 auto 0;
	height: 2px;
	background: var(--idle);
	opacity: 0.6;
}

.tcard.ok::before {
	background: linear-gradient(90deg, var(--ok), transparent);
}

.tcard.degraded::before {
	background: linear-gradient(90deg, var(--warn), transparent);
}

.tcard.offline::before {
	background: linear-gradient(90deg, var(--bad), transparent);
}

.tcard:hover {
	transform: translateY(-2px);
	background: var(--panel-hover);
	border-color: var(--border-strong);
}

.head {
	display: flex;
	align-items: flex-start;
	gap: 9px;
	margin-top: 2px;
}

.title {
	flex: 1;
	min-width: 0;
}

.name {
	font-size: 15px;
	font-weight: 600;
	letter-spacing: 0.01em;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.addr {
	font-size: 11.5px;
	color: var(--muted);
	margin-top: 2px;
}

.metric {
	display: flex;
	align-items: flex-end;
	justify-content: space-between;
	gap: 10px;
}

.value {
	font-size: 30px;
	line-height: 1;
	font-weight: 600;
	letter-spacing: -0.02em;
	display: flex;
	align-items: baseline;
	gap: 4px;
}

.value.ok {
	color: #c9fbe4;
}

.value.degraded {
	color: #ffe9a8;
}

.value.offline {
	color: #ffb9b9;
	font-size: 24px;
}

.value.unknown {
	color: #9fb2cc;
	font-size: 22px;
}

.unit {
	font-size: 12px;
	color: var(--muted);
	font-weight: 400;
}

.right {
	display: flex;
	flex-direction: column;
	align-items: flex-end;
	gap: 5px;
}

.sub {
	font-size: 11px;
}

.foot {
	display: grid;
	grid-template-columns: repeat(3, 1fr) auto;
	align-items: center;
	gap: 6px;
	border-top: 1px solid var(--border);
	padding-top: 9px;
	grid-template-columns: 1fr 1.2fr 1.2fr auto;
}

.stat {
	display: flex;
	flex-direction: column;
	gap: 2px;
	min-width: 0;
}

.stat .k {
	font-size: 10px;
	color: #93a8c6;
	letter-spacing: 0.04em;
	white-space: nowrap;
}

.stat .v {
	font-size: 12px;
	color: var(--text-soft);
	white-space: nowrap;
}

.stat .v.bad {
	color: #ffb3b3;
}

.probe {
	font-size: 11px;
	padding: 5px 9px;
}
</style>
