<script setup>
// 纯 SVG 迷你折线：失败点标红，正常点连线
import { computed } from 'vue';

const props = defineProps({
	points: { type: Array, default: () => [] },
	state: { type: String, default: 'unknown' },
	height: { type: Number, default: 46 },
});

const W = 240;
const H = 46;
const PAD = 3;

const view = computed(() => {
	const pts = props.points || [];
	if (!pts.length) return null;
	const t0 = pts[0].ts;
	const t1 = pts[pts.length - 1].ts;
	const span = Math.max(1, t1 - t0);
	const okRtts = pts.filter((p) => p.ok && p.rtt !== null && p.rtt !== undefined).map((p) => p.rtt);
	const max = Math.max(1, ...(okRtts.length ? okRtts : [1]));
	const min = Math.min(...(okRtts.length ? okRtts : [0]));
	const spanY = Math.max(1, max - min);
	const x = (ts) => PAD + ((ts - t0) / span) * (W - PAD * 2);
	const y = (rtt) => H - PAD - ((rtt - min) / spanY) * (H - PAD * 2);

	// 正常样本按连续段断线
	const segs = [];
	let cur = [];
	for (const p of pts) {
		if (p.ok && p.rtt !== null && p.rtt !== undefined) {
			cur.push([x(p.ts), y(p.rtt)]);
		} else {
			if (cur.length) segs.push(cur);
			cur = [];
		}
	}
	if (cur.length) segs.push(cur);

	const fails = pts.filter((p) => !p.ok).map((p) => x(p.ts));

	return { segs, fails, max, min, last: pts[pts.length - 1] };
});

const color = computed(() => {
	if (props.state === 'offline') return 'var(--bad)';
	if (props.state === 'degraded') return 'var(--warn)';
	if (props.state === 'unknown') return 'var(--idle)';
	return 'var(--ok)';
});
</script>

<template>
	<div class="spark" :style="{ height: height + 'px' }">
		<svg v-if="view" :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none">
			<polyline
				v-for="(seg, i) in view.segs"
				:key="i"
				:points="seg.map((p) => p.join(',')).join(' ')"
				:stroke="color"
				stroke-width="1.6"
				fill="none"
				stroke-linejoin="round"
				vector-effect="non-scaling-stroke"
			/>
			<line
				v-for="(fx, i) in view.fails"
				:key="'f' + i"
				:x1="fx"
				:x2="fx"
				:y1="H - 1"
				:y2="H - 9"
				stroke="var(--bad)"
				stroke-width="1.5"
				opacity="0.9"
				vector-effect="non-scaling-stroke"
			/>
		</svg>
		<div v-else class="spark-empty">暂无数据</div>
	</div>
</template>

<style scoped>
.spark {
	width: 100%;
	position: relative;
	overflow: hidden;
}

.spark svg {
	width: 100%;
	height: 100%;
	display: block;
}

.spark-empty {
	font-size: 12px;
	color: #7d90ad;
	display: flex;
	align-items: center;
	height: 100%;
}
</style>
