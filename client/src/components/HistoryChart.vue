<script setup>
// 历史曲线：平均延迟折线 + 最小/最大包络 + 丢包柱（echarts）
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { LineChart, BarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { init, use } from 'echarts/core';
import { fmtClock, fmtShort } from '../format';

use([LineChart, BarChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer]);

const props = defineProps({
	points: { type: Array, default: () => [] },
	mode: { type: String, default: 'agg' },
	range: { type: String, default: '1h' },
	height: { type: Number, default: 260 },
});

const el = ref(null);
let chart = null;

function buildOption() {
	const pts = props.points || [];
	const labels = pts.map((p) => (props.range === '7d' || props.range === '24h' ? fmtShort(p.t) : fmtClock(p.t)));
	const avg = pts.map((p) => p.avg ?? null);
	const min = pts.map((p) => p.min ?? null);
	const max = pts.map((p) => p.max ?? null);
	const loss = pts.map((p) => (p.loss === null || p.loss === undefined ? null : Number(p.loss)));
	const rawMode = props.mode === 'raw';

	return {
		animation: false,
		backgroundColor: 'transparent',
		grid: { left: 46, right: 46, top: 30, bottom: 34 },
		tooltip: {
			trigger: 'axis',
			backgroundColor: 'rgba(11,18,32,0.94)',
			borderColor: 'rgba(122,152,199,0.32)',
			borderWidth: 1,
			textStyle: { color: '#e8eefb', fontSize: 12 },
			axisPointer: { type: 'line', lineStyle: { color: 'rgba(122,152,199,0.4)' } },
			formatter: (params) => {
				if (!params?.length) return '';
				const idx = params[0].dataIndex;
			 const p = pts[idx];
				if (!p) return '';
				const t = props.range === '7d' || props.range === '24h' ? fmtShort(p.t) : fmtClock(p.t);
				if (rawMode) {
					return `<b>${t}</b><br/>延迟：${p.avg === null ? '超时' : p.avg + ' ms'}`;
				}
				return `<b>${t}</b><br/>平均：${p.avg === null ? '—' : p.avg + ' ms'}<br/>最小/最大：${p.min ?? '—'} / ${p.max ?? '—'} ms<br/>丢包：${p.loss ?? 0}%（${(p.samples || 0) - (p.ok || 0)}/${p.samples || 0}）`;
			},
		},
		legend: {
			show: !rawMode,
			top: 0,
			right: 0,
			itemWidth: 10,
			itemHeight: 8,
			textStyle: { color: '#8296b4', fontSize: 11 },
			data: ['平均延迟', '最大', '最小', '丢包率'],
		},
		xAxis: {
			type: 'category',
			data: labels,
			boundaryGap: false,
			axisLine: { lineStyle: { color: 'rgba(122,152,199,0.24)' } },
			axisTick: { show: false },
			axisLabel: { color: '#9db1cd', fontSize: 11, interval: labels.length > 20 ? Math.ceil(labels.length / 10) : 0, hideOverlap: true },
		},
		yAxis: [
			{
				type: 'value',
				name: 'ms',
				nameTextStyle: { color: '#6b7f9c', fontSize: 10, padding: [0, 0, 0, -28] },
				axisLine: { show: false },
				axisTick: { show: false },
				splitLine: { lineStyle: { color: 'rgba(122,152,199,0.12)' } },
				axisLabel: { color: '#6b7f9c', fontSize: 10.5 },
			},
			{
				type: 'value',
				name: '%',
				min: 0,
				max: 100,
				show: !rawMode,
				nameTextStyle: { color: '#6b7f9c', fontSize: 10, padding: [0, -22, 0, 0] },
				axisLine: { show: false },
				axisTick: { show: false },
				splitLine: { show: false },
				axisLabel: { color: '#6b7f9c', fontSize: 10.5 },
			},
		],
		series: [
			{
				name: rawMode ? '延迟' : '平均延迟',
				type: 'line',
				symbol: 'circle',
				symbolSize: rawMode ? 4 : 0,
				showSymbol: rawMode,
				smooth: false,
				connectNulls: false,
				lineStyle: { width: 1.8, color: '#38bdf8' },
				itemStyle: { color: '#38bdf8' },
				areaStyle: { color: 'rgba(56,189,248,0.10)' },
				data: avg,
			},
			{
				name: '最大',
				type: 'line',
				showSymbol: false,
				lineStyle: { width: 1, color: 'rgba(148,163,184,0.55)', type: 'dashed' },
				data: max,
			},
			{
				name: '最小',
				type: 'line',
				showSymbol: false,
				lineStyle: { width: 1, color: 'rgba(148,163,184,0.35)', type: 'dashed' },
				data: min,
			},
			{
				name: '丢包率',
				type: 'bar',
				yAxisIndex: 1,
				barWidth: '60%',
				itemStyle: { color: 'rgba(248,113,113,0.55)', borderRadius: [3, 3, 0, 0] },
				data: loss,
			},
		],
	};
}

function render() {
	if (!el.value) return;
	if (!chart) chart = init(el.value, null, { renderer: 'canvas' });
	chart.setOption(buildOption(), true);
	chart.resize();
}

onMounted(() => {
	render();
	window.addEventListener('resize', render);
	window.addEventListener('orientationchange', render);
});

onBeforeUnmount(() => {
	window.removeEventListener('resize', render);
	window.removeEventListener('orientationchange', render);
	chart?.dispose();
	chart = null;
});

watch(() => [props.points, props.range, props.mode], render, { deep: true });
</script>

<template>
	<div class="chart-wrap" :style="{ height: height + 'px' }">
		<div ref="el" class="chart"></div>
		<div v-if="!points.length" class="chart-empty">这个时间段还没有数据</div>
	</div>
</template>

<style scoped>
.chart-wrap {
	position: relative;
	width: 100%;
}

.chart {
	width: 100%;
	height: 100%;
}

.chart-empty {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	color: #7d90ad;
	font-size: 13px;
	pointer-events: none;
}
</style>
