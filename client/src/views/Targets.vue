<script setup>
import { computed, ref } from 'vue';
import { api } from '../api';
import { fmtMs, fmtPct, fmtAgo, targetAddr, TYPE_LABEL } from '../format';
import { useStore } from '../store';
import Sparkline from '../components/Sparkline.vue';
import StateChip from '../components/StateChip.vue';

const props = defineProps({ busyProbe: { type: [String, null], default: null } });
const emit = defineEmits(['select', 'probe', 'edit', 'add', 'changed']);
const { state, targets, toast } = useStore();
const now = computed(() => state.data?.now || Date.now());
const saving = ref(false);

async function toggle(target) {
	saving.value = true;
	try {
		await api.updateTarget(target.id, { enabled: !target.enabled });
		toast(`${target.name} 已${target.enabled ? '停用' : '启用'}`, 'ok');
		emit('changed');
	} catch (err) {
		toast(err.message, 'error');
	} finally {
		saving.value = false;
	}
}

async function move(target, dir) {
	const list = targets.value.slice();
	const idx = list.findIndex((t) => t.id === target.id);
	const to = idx + dir;
	if (to < 0 || to >= list.length) return;
	const ids = list.map((t) => t.id);
	ids.splice(idx, 1);
	ids.splice(to, 0, target.id);
	try {
		await api.reorderTargets(ids);
		emit('changed');
	} catch (err) {
		toast(err.message, 'error');
	}
}

async function remove(target) {
	if (!confirm(`确定删除「${target.name}」？历史数据会一并删除（告警记录保留）`)) return;
	try {
		await api.deleteTarget(target.id);
		toast('已删除', 'ok');
		emit('changed');
	} catch (err) {
		toast(err.message, 'error');
	}
}

void props;
</script>

<template>
	<section class="targets">
		<div class="section-title">
			<span>监控目标（{{ targets.length }}）</span>
			<button class="btn btn-primary" @click="emit('add')">+ 新增目标</button>
		</div>

		<div v-if="!targets.length" class="card empty">
			<div style="font-size: 34px; margin-bottom: 10px">📡</div>
			<div>还没有监控目标</div>
			<button class="btn btn-primary" style="margin-top: 16px" @click="emit('add')">添加第一个目标</button>
		</div>

		<div v-else class="list card">
			<div v-for="(t, i) in targets" :key="t.id" class="row" :class="t.state">
				<div class="order">
					<button class="btn btn-ghost tiny" :disabled="i === 0" title="上移" @click="move(t, -1)">↑</button>
					<button class="btn btn-ghost tiny" :disabled="i === targets.length - 1" title="下移" @click="move(t, 1)">↓</button>
				</div>

				<div class="main" @click="emit('select', t)">
					<div class="title-line">
						<span class="state-dot" :class="t.state === 'disabled' ? '' : t.state"></span>
						<span class="name">{{ t.name }}</span>
						<span class="chip accent type">{{ TYPE_LABEL[t.type] || t.type }}</span>
						<StateChip :state="t.state" dense />
					</div>
					<div class="meta mono">{{ targetAddr(t) }} · 每 {{ (t.interval / 1000).toFixed(t.interval % 1000 ? 1 : 0) }}s 探测 · 超时 {{ t.timeout }}ms · {{ t.last ? '最后 ' + fmtAgo(t.last.ts, now) : '等待样本' }}</div>
				</div>

				<div class="spark"><Sparkline :points="t.spark" :state="t.state" :height="36" /></div>

				<div class="numbers">
					<div class="num mono">{{ t.last && t.last.ok ? fmtMs(t.last.rtt) + ' ms' : t.state === 'offline' ? '离线' : '—' }}</div>
					<div class="sub mono muted">丢包 {{ fmtPct(t.window?.lossPct) }} · 1h {{ t.hour ? fmtPct(t.hour.loss) : '—' }}</div>
				</div>

				<div class="actions">
					<button class="btn" :disabled="busyProbe === t.id || !t.enabled" @click="emit('probe', t)">探测</button>
					<button class="btn" @click="emit('edit', t)">编辑</button>
					<label class="switch" :title="t.enabled ? '点击停用' : '点击启用'">
						<input type="checkbox" :checked="t.enabled" :disabled="saving" @change="toggle(t)" />
						<span class="track"></span>
					</label>
					<button class="btn btn-danger" @click="remove(t)">删除</button>
				</div>
			</div>
		</div>

		<div class="tip muted">
			提示：修改目标地址、类型或探测间隔后状态会重新判定；「探测」按钮只做一次即时测试，不影响统计数据。
		</div>
	</section>
</template>

<style scoped>
.targets {
	margin-top: 22px;
}

.list {
	padding: 6px;
}

.row {
	display: grid;
	grid-template-columns: 44px minmax(180px, 1.6fr) 130px 130px auto;
	align-items: center;
	gap: 12px;
	padding: 12px 12px;
	border-radius: 12px;
	transition: background 0.16s ease;
}

.row + .row {
	border-top: 1px solid var(--border);
}

.row:hover {
	background: rgba(255, 255, 255, 0.035);
}

.row.disabled {
	opacity: 0.55;
}

.order {
	display: flex;
	gap: 2px;
}

.tiny {
	font-size: 11px;
	padding: 3px 6px;
	line-height: 1;
}

.main {
	min-width: 0;
	cursor: pointer;
}

.title-line {
	display: flex;
	align-items: center;
	gap: 8px;
	flex-wrap: wrap;
}

.name {
	font-size: 14px;
	font-weight: 600;
}

.meta {
	margin-top: 5px;
	font-size: 11.5px;
	color: var(--muted);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.spark {
	height: 36px;
}

.numbers {
	text-align: right;
}

.num {
	font-size: 15px;
	font-weight: 600;
}

.row.ok .num {
	color: #c9fbe4;
}

.row.offline .num {
	color: #ffb9b9;
}

.sub {
	font-size: 11px;
	margin-top: 3px;
}

.actions {
	display: flex;
	align-items: center;
	gap: 6px;
	justify-content: flex-end;
}

.actions .btn {
	font-size: 12px;
	padding: 6px 10px;
}

.tip {
	margin-top: 12px;
	font-size: 11.5px;
}

@media (max-width: 1000px) {
	.row {
		grid-template-columns: 40px 1fr auto;
		grid-template-areas:
			'order main actions'
			'spark numbers numbers';
	}
	.row .order {
		grid-area: order;
	}
	.row .main {
		grid-area: main;
	}
	.row .spark {
		grid-area: spark;
	}
	.row .numbers {
		grid-area: numbers;
		text-align: left;
	}
	.row .actions {
		grid-area: actions;
	}
	.meta {
		white-space: normal;
	}
}
</style>
