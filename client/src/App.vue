<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from './api';
import { fmtMs, overallLabel } from './format';
import { useStore } from './store';
import Dashboard from './views/Dashboard.vue';
import Incidents from './views/Incidents.vue';
import Settings from './views/Settings.vue';
import Targets from './views/Targets.vue';
import TargetDetail from './components/TargetDetail.vue';
import TargetDialog from './components/TargetDialog.vue';

const store = useStore();
const { state, startPolling, toast, targets } = store;

startPolling(2000);

const tab = ref('dashboard');
const detailId = ref(null);
const editing = ref(null); // null | target 对象 | { __new: true }
const busyProbe = ref(null);

const detailTarget = computed(() => (detailId.value ? targets.value.find((t) => t.id === detailId.value) : null));
const siteName = computed(() => state.config?.ui?.siteName || 'NetWatch');
const version = computed(() => state.data?.version || 'dev');
const overall = computed(() => state.data?.overall || 'unknown');
const openCount = computed(() => state.data?.incidents?.open || 0);
const generatedAt = computed(() => state.lastUpdated);
const updatedText = computed(() => {
	if (!state.lastUpdated) return '连接中…';
	const sec = Math.round((Date.now() - state.lastUpdated) / 1000);
	return sec <= 1 ? '刚刚更新' : `${sec} 秒前更新`;
});

const tabs = [
	{ key: 'dashboard', label: '概览' },
	{ key: 'targets', label: '监控目标' },
	{ key: 'incidents', label: '告警事件' },
	{ key: 'settings', label: '设置' },
];

async function probe(target) {
	if (busyProbe.value) return;
	busyProbe.value = target.id;
	try {
		const r = await api.probeTarget(target.id);
		toast(`${target.name}：${r.ok ? `${fmtMs(r.rtt)} ms` : r.error || '无响应'}`, r.ok ? 'ok' : 'error');
	} catch (err) {
		toast(err.message, 'error');
	} finally {
		busyProbe.value = null;
		store.refresh();
	}
}

function openDetail(target) {
	detailId.value = target.id;
}

function openEditor(target) {
	editing.value = target || { __new: true, type: 'icmp', enabled: true };
}

async function afterSave() {
	editing.value = null;
	await store.refresh();
	toast('已保存', 'ok');
}

function afterDelete() {
	editing.value = null;
	detailId.value = null;
	store.refresh();
}

onMounted(() => {
	// 空数据时先把配置拉一次，方便设置页展示
	api.settings().then((s) => (state.config = { ...(state.config || {}), ...s }));
});
void generatedAt;
</script>

<template>
	<div class="shell">
		<header class="topbar">
			<div class="topbar-inner">
				<div class="brand" @click="tab = 'dashboard'">
					<img class="logo" src="/net-watch.svg" alt="NetWatch" />
					<div class="brand-text">
						<div class="site-name">{{ siteName }}</div>
						<div class="brand-sub">网络质量监控</div>
					</div>
				</div>

				<nav class="tabs">
					<button
						v-for="t in tabs"
						:key="t.key"
						class="tab"
						:class="{ active: tab === t.key }"
						@click="tab = t.key"
					>
						{{ t.label }}
						<span v-if="t.key === 'incidents' && openCount" class="badge">{{ openCount }}</span>
					</button>
				</nav>

				<div class="topbar-right">
					<span class="overall" :class="overall">
						<span class="state-dot" :class="overall === 'unknown' ? '' : overall"></span>
						{{ overallLabel(overall) }}
					</span>
					<button class="btn icon-btn" title="立即刷新" @click="store.refresh()">
						<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
							<path d="M21 12a9 9 0 1 1-2.6-6.4" />
							<path d="M21 3v6h-6" />
						</svg>
					</button>
				</div>
			</div>
		</header>

		<main class="page">
			<div v-if="state.error" class="error-banner card">
				<span>⚠️ 无法连接服务：{{ state.error }}</span>
				<button class="btn" @click="store.refresh()">重试</button>
			</div>

			<Dashboard
				v-if="tab === 'dashboard'"
				:busy-probe="busyProbe"
				@select="openDetail"
				@probe="probe"
				@add="openEditor(null)"
			/>
			<Targets
				v-else-if="tab === 'targets'"
				:busy-probe="busyProbe"
				@select="openDetail"
				@probe="probe"
				@edit="openEditor"
				@add="openEditor(null)"
				@changed="store.refresh()"
			/>
			<Incidents v-else-if="tab === 'incidents'" @select="openDetail" />
			<Settings v-else-if="tab === 'settings'" @changed="store.refresh()" />

			<footer class="footer">
				<span>NetWatch v{{ version }} · {{ updatedText }}</span>
				<span class="muted">数据保留：原始 {{ state.config?.aggregate?.rawRetentionHours || 24 }} 小时 / 聚合 {{ state.config?.aggregate?.aggRetentionDays || 30 }} 天</span>
				<span class="muted">探测 {{ state.data?.probe?.total ?? 0 }} 次 · 失败 {{ state.data?.probe?.failed ?? 0 }} 次</span>
			</footer>
		</main>

		<TargetDetail
			v-if="detailTarget"
			:target="detailTarget"
			@close="detailId = null"
			@edit="openEditor(detailTarget)"
			@probe="probe(detailTarget)"
		/>

		<TargetDialog
			v-if="editing"
			:target="editing.__new ? null : editing"
			@close="editing = null"
			@saved="afterSave"
			@deleted="afterDelete"
		/>

		<div class="toast-wrap">
			<div v-for="t in state.toasts" :key="t.id" class="toast" :class="t.kind">{{ t.message }}</div>
		</div>
	</div>
</template>

<style scoped>
.shell {
	min-height: 100vh;
	display: flex;
	flex-direction: column;
}

.topbar {
	position: sticky;
	top: 0;
	z-index: 20;
	backdrop-filter: blur(18px) saturate(140%);
	background: rgba(7, 11, 20, 0.72);
	border-bottom: 1px solid var(--border);
}

.topbar-inner {
	max-width: 1280px;
	margin: 0 auto;
	padding: 12px 24px;
	display: flex;
	align-items: center;
	gap: 20px;
}

.brand {
	display: flex;
	align-items: center;
	gap: 10px;
	cursor: pointer;
	flex: none;
}

.logo {
	width: 32px;
	height: 32px;
	filter: drop-shadow(0 4px 12px rgba(56, 189, 248, 0.35));
}

.brand-text .site-name {
	font-size: 15px;
	font-weight: 700;
	letter-spacing: 0.02em;
}

.brand-text .brand-sub {
	font-size: 10.5px;
	color: var(--muted);
	letter-spacing: 0.14em;
}

.tabs {
	display: flex;
	gap: 4px;
	padding: 4px;
	border-radius: 12px;
	background: rgba(255, 255, 255, 0.04);
	border: 1px solid var(--border);
	margin-left: 8px;
}

.tab {
	appearance: none;
	border: 0;
	background: transparent;
	color: var(--muted);
	font-size: 13px;
	font-family: inherit;
	padding: 7px 14px;
	border-radius: 9px;
	cursor: pointer;
	display: inline-flex;
	align-items: center;
	gap: 6px;
	transition: background 0.16s ease, color 0.16s ease;
	white-space: nowrap;
}

.tab:hover {
	color: var(--text-soft);
	background: rgba(255, 255, 255, 0.05);
}

.tab.active {
	background: rgba(56, 189, 248, 0.16);
	color: #c6efff;
	box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.28);
}

.badge {
	min-width: 17px;
	height: 17px;
	padding: 0 5px;
	border-radius: 999px;
	background: rgba(248, 113, 113, 0.85);
	color: #2a0808;
	font-size: 10.5px;
	font-weight: 700;
	display: inline-flex;
	align-items: center;
	justify-content: center;
}

.topbar-right {
	margin-left: auto;
	display: flex;
	align-items: center;
	gap: 10px;
}

.overall {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	padding: 7px 13px;
	border-radius: 999px;
	font-size: 12.5px;
	border: 1px solid var(--border);
	background: rgba(255, 255, 255, 0.04);
	color: var(--text-soft);
}

.overall.ok {
	border-color: rgba(52, 211, 153, 0.34);
	background: var(--ok-soft);
	color: #b6f6dd;
}

.overall.degraded {
	border-color: rgba(251, 191, 36, 0.34);
	background: var(--warn-soft);
	color: #ffe6a3;
}

.overall.offline {
	border-color: rgba(248, 113, 113, 0.38);
	background: var(--bad-soft);
	color: #ffc9c9;
}

.error-banner {
	margin-top: 18px;
	padding: 12px 16px;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	font-size: 13px;
	color: #ffcfcf;
	border-color: rgba(248, 113, 113, 0.4);
	background: rgba(60, 17, 17, 0.5);
}

.footer {
	margin-top: 34px;
	padding-top: 18px;
	border-top: 1px solid var(--border);
	display: flex;
	flex-wrap: wrap;
	gap: 8px 22px;
	font-size: 11.5px;
	color: #6b7f9c;
}

@media (max-width: 860px) {
	.topbar-inner {
		flex-wrap: wrap;
		gap: 10px;
		padding: 10px 14px;
	}
	.tabs {
		order: 3;
		width: 100%;
		margin-left: 0;
		overflow-x: auto;
	}
	.topbar-right {
		gap: 6px;
	}
	.brand-sub {
		display: none;
	}
}
</style>
