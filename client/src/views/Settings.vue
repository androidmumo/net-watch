<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '../api';
import { fmtBytes, fmtDuration, fmtShort } from '../format';
import { useStore } from '../store';

const emit = defineEmits(['changed']);
const { state, toast } = useStore();

const loading = ref(true);
const saving = ref(false);
const testing = ref(false);
const testResults = ref(null);
const notifyLog = ref([]);
const health = ref(null);

const form = reactive({});

function assign(target, src) {
	for (const k of Object.keys(target)) delete target[k];
	Object.assign(target, JSON.parse(JSON.stringify(src)));
}

async function loadSettings() {
	loading.value = true;
	try {
		const data = await api.settings();
		assign(form, data);
		state.config = { ...(state.config || {}), ...data };
	} catch (err) {
		toast(err.message, 'error');
	} finally {
		loading.value = false;
	}
}

async function loadExtras() {
	try {
		notifyLog.value = await api.notifyLog();
	} catch {
		notifyLog.value = [];
	}
	try {
		health.value = await api.health();
	} catch {
		health.value = null;
	}
}

async function save() {
	saving.value = true;
	try {
		const data = await api.saveSettings(form);
		assign(form, data);
		toast('设置已保存', 'ok');
		emit('changed');
		loadExtras();
	} catch (err) {
		toast(err.message, 'error');
	} finally {
		saving.value = false;
	}
}

async function testNotify() {
	testing.value = true;
	testResults.value = null;
	try {
		const data = await api.testNotify();
		testResults.value = data.results || [];
		const ok = (data.results || []).some((r) => r.ok);
		toast(ok ? '测试通知已发出，请查收' : '测试通知未发出，检查通道配置', ok ? 'ok' : 'error');
		loadExtras();
	} catch (err) {
		toast(err.message, 'error');
	} finally {
		testing.value = false;
	}
}

const channelStatus = computed(() => {
	const channels = form.notify?.channels || {};
	return [
		{
			key: 'hermes',
			label: 'Hermes Agent webhook',
			desc: '推给阿尼亚，由她分析后再通知主人（推荐）',
			...channels.hermes,
		},
		{
			key: 'telegram',
			label: 'Telegram Bot',
			desc: '直连 Bot 发消息，保底通道',
			...channels.telegram,
		},
		{
			key: 'generic',
			label: '通用 webhook',
			desc: 'POST JSON 到任意地址（企业微信/钉钉需自行加转换）',
			...channels.generic,
		},
	];
});

const dbInfo = computed(() => health.value?.db || null);

onMounted(async () => {
	await loadSettings();
	loadExtras();
});
</script>

<template>
	<section class="settings">
		<div class="section-title">
			<span>设置</span>
			<div class="head-actions">
				<button class="btn" :disabled="testing" @click="testNotify">
					<span v-if="testing" class="spin"></span> 发送测试通知
				</button>
				<button class="btn btn-primary" :disabled="saving" @click="save">
					<span v-if="saving" class="spin"></span> 保存设置
				</button>
			</div>
		</div>

		<div v-if="loading" class="card empty">加载配置中…</div>

		<template v-else>
			<div class="card panel-pad">
				<h3>基本</h3>
				<div class="form-grid">
					<div class="field">
						<label>站点名称</label>
						<input v-model="form.ui.siteName" maxlength="30" />
					</div>
					<div class="field">
						<label>顶部说明文字</label>
						<input v-model="form.ui.note" maxlength="60" />
					</div>
				</div>
				<div class="form-grid" style="margin-top: 14px">
					<div class="field">
						<label>面板地址（写进通知里方便点开）</label>
						<input v-model="form.dashboard.url" placeholder="http://192.168.2.100:8000" />
						<span class="hint">留空则不附带链接</span>
					</div>
				</div>
			</div>

			<div class="card panel-pad">
				<h3>探测</h3>
				<div class="form-grid-3">
					<div class="field">
						<label>默认探测间隔（毫秒）</label>
						<input v-model.number="form.probe.interval" type="number" />
						<span class="hint">目标未单独设置时生效，500–600000</span>
					</div>
					<div class="field">
						<label>默认超时（毫秒）</label>
						<input v-model.number="form.probe.timeout" type="number" />
						<span class="hint">超时视为一次失败</span>
					</div>
					<div class="field">
						<label>判定窗口（样本数）</label>
						<input v-model.number="form.windows.statusWindow" type="number" />
						<span class="hint">用最近多少次探测判断状态</span>
					</div>
				</div>
			</div>

			<div class="card panel-pad">
				<h3>告警判定</h3>
				<div class="form-grid-3">
					<div class="field">
						<label>连续失败多少次算离线</label>
						<input v-model.number="form.thresholds.alertAfterFails" type="number" />
					</div>
					<div class="field">
						<label>连续成功多少次算恢复</label>
						<input v-model.number="form.thresholds.recoverAfterOk" type="number" />
					</div>
					<div class="field">
						<label>窗口丢包率告警阈值（%）</label>
						<input v-model.number="form.thresholds.lossPctWarn" type="number" />
					</div>
					<div class="field">
						<label>平均延迟告警阈值（ms，0 = 不启用）</label>
						<input v-model.number="form.thresholds.latencyWarnMs" type="number" />
					</div>
				</div>
			</div>

			<div class="card panel-pad">
				<h3>通知</h3>
				<div class="notify-row">
					<label class="switch">
						<input type="checkbox" v-model="form.notify.enabled" />
						<span class="track"></span>
						<span>启用告警通知</span>
					</label>
					<label class="switch">
						<input type="checkbox" v-model="form.notify.notifyOnDegraded" />
						<span class="track"></span>
						<span>网络波动也通知</span>
					</label>
					<label class="switch">
						<input type="checkbox" v-model="form.notify.notifyOnRecover" />
						<span class="track"></span>
						<span>恢复时通知</span>
					</label>
				</div>
				<div class="form-grid" style="margin-top: 14px">
					<div class="field">
						<label>同一事件最短通知间隔（秒）</label>
						<input v-model.number="form.notify.cooldownSeconds" type="number" />
						<span class="hint">防止抖动连发；0 = 不限制</span>
					</div>
					<div class="field">
						<label>持续离线重复提醒（分钟，0 = 只发一次）</label>
						<input v-model.number="form.notify.renotifyMinutes" type="number" />
					</div>
				</div>

				<div class="channel">
					<div class="ch-head">
						<span class="ch-title">Hermes Agent webhook</span>
						<span class="chip" :class="channelStatus[0].configured ? 'ok' : 'idle'">
							{{ channelStatus[0].configured ? '已配置' : '未配置' }}
						</span>
						<label class="switch" style="margin-left: auto">
							<input type="checkbox" v-model="form.notify.hermes.enabled" />
							<span class="track"></span>
						</label>
					</div>
					<div class="form-grid">
						<div class="field">
							<label>Webhook 地址</label>
							<input v-model="form.notify.hermes.url" placeholder="http://192.168.2.200:8644/webhooks/net-watch" />
						</div>
						<div class="field">
							<label>HMAC 密钥</label>
							<input v-model="form.notify.hermes.secret" placeholder="留 *** 表示不修改" />
							<span class="hint">{{ form.notify.hermes.secretHint || form.notify.hermes.secret || '未设置' }}</span>
						</div>
					</div>
				</div>

				<div class="channel">
					<div class="ch-head">
						<span class="ch-title">Telegram Bot</span>
						<span class="chip" :class="channelStatus[1].configured ? 'ok' : 'idle'">
							{{ channelStatus[1].configured ? '已配置' : '未配置' }}
						</span>
						<label class="switch" style="margin-left: auto">
							<input type="checkbox" v-model="form.notify.telegram.enabled" />
							<span class="track"></span>
						</label>
					</div>
					<div class="form-grid">
						<div class="field">
							<label>Bot Token</label>
							<input v-model="form.notify.telegram.botToken" placeholder="留 *** 表示不修改" />
						</div>
						<div class="field">
							<label>Chat ID</label>
							<input v-model="form.notify.telegram.chatId" placeholder="例如 2014773042" />
						</div>
					</div>
				</div>

				<div class="channel">
					<div class="ch-head">
						<span class="ch-title">通用 webhook</span>
						<span class="chip" :class="channelStatus[2].configured ? 'ok' : 'idle'">
							{{ channelStatus[2].configured ? '已配置' : '未配置' }}
						</span>
						<label class="switch" style="margin-left: auto">
							<input type="checkbox" v-model="form.notify.generic.enabled" />
							<span class="track"></span>
						</label>
					</div>
					<div class="field">
						<label>地址</label>
						<input v-model="form.notify.generic.url" placeholder="https://example.com/hook" />
					</div>
				</div>

				<div v-if="testResults" class="test-out">
					<div v-for="r in testResults" :key="r.channel" class="test-line" :class="r.ok ? 'ok' : r.skipped ? 'skip' : 'bad'">
						{{ r.channel }}：{{ r.skipped ? '跳过（' + r.reason + '）' : r.ok ? '发送成功' : `失败 ${r.status || ''} ${r.message || ''}` }}
					</div>
				</div>

				<div v-if="notifyLog.length" class="log">
					<div class="log-title">最近通知记录</div>
					<div v-for="l in notifyLog.slice(0, 8)" :key="l.id" class="log-line">
						<span class="mono">{{ fmtShort(l.ts) }}</span>
						<span class="chip" :class="l.ok ? 'ok' : 'offline'">{{ l.ok ? '成功' : '失败' }}</span>
						<span class="muted">{{ l.channel }}</span>
						<span class="muted">{{ l.kind || '' }}</span>
						<span class="muted ellipsis">{{ l.message }}</span>
					</div>
				</div>
			</div>

			<div class="card panel-pad">
				<h3>数据保留</h3>
				<div class="form-grid-3">
					<div class="field">
						<label>原始样本保留（小时）</label>
						<input v-model.number="form.aggregate.rawRetentionHours" type="number" />
						<span class="hint">用于 5 分钟实时曲线</span>
					</div>
					<div class="field">
						<label>分钟聚合保留（天）</label>
						<input v-model.number="form.aggregate.aggRetentionDays" type="number" />
						<span class="hint">用于 1 小时~7 天曲线</span>
					</div>
					<div class="field">
						<label>告警记录保留（天）</label>
						<input v-model.number="form.aggregate.incidentRetentionDays" type="number" />
					</div>
				</div>
			</div>

			<div class="card panel-pad">
				<h3>系统信息</h3>
				<div class="sys-grid">
					<div class="sys"><span class="k">版本</span><span class="v mono">{{ state.data?.version || 'dev' }}</span></div>
					<div class="sys"><span class="k">已运行</span><span class="v mono">{{ fmtDuration(state.data?.uptimeSec) }}</span></div>
					<div class="sys"><span class="k">探测次数</span><span class="v mono">{{ state.data?.probe?.total ?? 0 }}</span></div>
					<div class="sys"><span class="k">失败次数</span><span class="v mono">{{ state.data?.probe?.failed ?? 0 }}</span></div>
					<div class="sys"><span class="k">数据库大小</span><span class="v mono">{{ dbInfo ? fmtBytes(dbInfo.dbBytes) : '—' }}</span></div>
					<div class="sys"><span class="k">样本/聚合行数</span><span class="v mono">{{ dbInfo ? `${dbInfo.counts.samples} / ${dbInfo.counts.agg}` : '—' }}</span></div>
				</div>
				<div class="export">
					<a class="btn" :href="api.exportUrl({ range: '24h' })" download>导出 24 小时 CSV</a>
					<a class="btn" :href="api.exportUrl({ range: '7d' })" download>导出 7 天 CSV</a>
				</div>
			</div>
		</template>
	</section>
</template>

<style scoped>
.settings {
	margin-top: 22px;
	display: flex;
	flex-direction: column;
	gap: 14px;
}

.head-actions {
	display: flex;
	gap: 8px;
}

.card h3 {
	margin: 0 0 14px;
	font-size: 13px;
	font-weight: 600;
	letter-spacing: 0.06em;
	color: var(--text-soft);
	text-transform: uppercase;
}

.notify-row {
	display: flex;
	gap: 22px;
	flex-wrap: wrap;
}

.channel {
	margin-top: 16px;
	padding-top: 14px;
	border-top: 1px dashed var(--border);
}

.ch-head {
	display: flex;
	align-items: center;
	gap: 10px;
	margin-bottom: 12px;
}

.ch-title {
	font-size: 13px;
	font-weight: 600;
	color: var(--text);
}

.test-out {
	margin-top: 14px;
	padding: 10px 12px;
	border-radius: 10px;
	background: rgba(255, 255, 255, 0.03);
	border: 1px solid var(--border);
	display: flex;
	flex-direction: column;
	gap: 5px;
	font-size: 12px;
}

.test-line.ok {
	color: #b9f4de;
}

.test-line.bad {
	color: #ffc4c4;
}

.test-line.skip {
	color: var(--muted);
}

.log {
	margin-top: 16px;
}

.log-title {
	font-size: 11.5px;
	color: var(--muted);
	margin-bottom: 8px;
}

.log-line {
	display: flex;
	align-items: center;
	gap: 10px;
	font-size: 11.5px;
	padding: 5px 0;
	border-bottom: 1px solid rgba(122, 152, 199, 0.08);
}

.ellipsis {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	max-width: 40%;
}

.sys-grid {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
	gap: 10px;
}

.sys {
	display: flex;
	flex-direction: column;
	gap: 3px;
	padding: 10px 12px;
	border-radius: 11px;
	background: rgba(255, 255, 255, 0.03);
	border: 1px solid var(--border);
}

.sys .k {
	font-size: 10.5px;
	color: #93a8c6;
}

.sys .v {
	font-size: 13px;
	color: var(--text-soft);
}

.export {
	margin-top: 14px;
	display: flex;
	gap: 8px;
}

.export a {
	color: var(--text-soft);
}

@media (max-width: 720px) {
	.head-actions {
		width: 100%;
		justify-content: flex-end;
	}
}
</style>
