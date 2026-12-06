// 全局状态：轮询 /api/state + 轻量 toast
import { computed, reactive } from 'vue';
import { api } from './api';

const state = reactive({
	data: null,
	config: null,
	loading: true,
	error: null,
	lastUpdated: 0,
	toasts: [],
});

let pollTimer = null;
let toastSeq = 0;

export function useStore() {
	async function refresh() {
		if (document.hidden) return;
		try {
			const data = await api.state();
			state.data = data;
			state.config = data.config || state.config;
			state.error = null;
			state.lastUpdated = Date.now();
		} catch (err) {
			state.error = err.message;
		} finally {
			state.loading = false;
		}
	}

	function startPolling(interval = 2000) {
		if (pollTimer) return;
		refresh();
		pollTimer = setInterval(refresh, interval);
		document.addEventListener('visibilitychange', () => {
			if (!document.hidden) refresh();
		});
	}

	function toast(message, kind = 'info', ttl = 3200) {
		const id = ++toastSeq;
		state.toasts.push({ id, message, kind });
		setTimeout(() => {
			const idx = state.toasts.findIndex((t) => t.id === id);
			if (idx >= 0) state.toasts.splice(idx, 1);
		}, ttl);
	}

	const targets = computed(() => state.data?.targets || []);
	const enabledTargets = computed(() => targets.value.filter((t) => t.enabled !== false));
	const problemTargets = computed(() => targets.value.filter((t) => ['offline', 'degraded'].includes(t.state)));
	const overall = computed(() => state.data?.overall || 'unknown');
	const incidents = computed(() => state.data?.incidents || { open: 0, openList: [], last24h: 0 });

	const stats = computed(() => {
		const list = enabledTargets.value;
		const okList = list.filter((t) => t.state === 'ok').length;
		const avgSamples = list.map((t) => t.window?.avgMs).filter((v) => v !== null && v !== undefined);
		const avgMs = avgSamples.length ? avgSamples.reduce((a, b) => a + b, 0) / avgSamples.length : null;
		const losses = list.map((t) => t.hour?.loss).filter((v) => v !== null && v !== undefined);
		const lossAvg = losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : null;
		return {
			total: list.length,
			ok: okList,
			problems: list.length - okList,
			avgMs,
			lossAvg,
			probe: state.data?.probe || { total: 0, failed: 0 },
		};
	});

	return { state, refresh, startPolling, toast, targets, enabledTargets, problemTargets, overall, incidents, stats };
}
