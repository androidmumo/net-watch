<script setup>
import { computed, reactive, ref } from 'vue';
import { api } from '../api';
import { TYPE_LABEL } from '../format';
import { useStore } from '../store';

const props = defineProps({ target: { type: Object, default: null } });
const emit = defineEmits(['close', 'saved', 'deleted']);
const { toast } = useStore();

const isEdit = computed(() => !!props.target);
const saving = ref(false);
const error = ref('');
const testing = ref(false);
const testResult = ref(null);

const form = reactive({
	name: props.target?.name || '',
	host: props.target?.host || '',
	type: props.target?.type || 'icmp',
	port: props.target?.port ?? '',
	interval: props.target?.interval ?? '',
	timeout: props.target?.timeout ?? '',
	enabled: props.target?.enabled ?? true,
	warnLoss: props.target?.warnLoss ?? '',
	warnLatency: props.target?.warnLatency ?? '',
	note: props.target?.note || '',
});

const typeOptions = [
	{ key: 'icmp', label: 'ICMP（ping）', hint: '最常用：检测设备是否可达，需要容器内可执行 ping' },
	{ key: 'tcp', label: 'TCP 端口', hint: '检测某个服务端口能否连上，必须填端口' },
	{ key: 'http', label: 'HTTP(S)', hint: '检测网页/接口响应，可填完整 URL 或域名' },
	{ key: 'dns', label: 'DNS 解析', hint: '检测域名解析耗时可发现 DNS 故障' },
];

const typeHint = computed(() => typeOptions.find((o) => o.key === form.type)?.hint || '');

function payload() {
	const out = {
		name: form.name.trim(),
		host: form.host.trim(),
		type: form.type,
		enabled: form.enabled,
		note: form.note.trim(),
	};
	if (form.type === 'tcp') out.port = form.port === '' ? null : Number(form.port);
	if (form.interval !== '') out.interval = Number(form.interval);
	if (form.timeout !== '') out.timeout = Number(form.timeout);
	if (form.warnLoss !== '') out.warnLoss = Number(form.warnLoss);
	if (form.warnLatency !== '') out.warnLatency = Number(form.warnLatency);
	return out;
}

async function save() {
	error.value = '';
	if (!form.name.trim()) return (error.value = '请填写名称');
	if (!form.host.trim()) return (error.value = '请填写目标地址');
	if (form.type === 'tcp' && !form.port) return (error.value = 'TCP 探测需要端口');
	saving.value = true;
	try {
		if (isEdit.value) await api.updateTarget(props.target.id, payload());
		else await api.createTarget(payload());
		emit('saved');
	} catch (err) {
		error.value = err.message;
	} finally {
		saving.value = false;
	}
}

async function testNow() {
	if (!isEdit.value) {
		toast('保存后才能即时探测；也可以先保存再点卡片上的「探测」', 'info');
		return;
	}
	testing.value = true;
	testResult.value = null;
	try {
		testResult.value = await api.probeTarget(props.target.id);
	} catch (err) {
		testResult.value = { ok: false, error: err.message };
	} finally {
		testing.value = false;
	}
}

async function remove() {
	if (!isEdit.value) return;
	if (!confirm(`确定删除「${props.target.name}」？`)) return;
	try {
		await api.deleteTarget(props.target.id);
		emit('deleted');
	} catch (err) {
		toast(err.message, 'error');
	}
}
</script>

<template>
	<div class="overlay" @click.self="emit('close')">
		<div class="dialog card">
			<header class="dhead">
				<h2>{{ isEdit ? '编辑目标' : '新增监控目标' }}</h2>
				<button class="btn icon-btn" @click="emit('close')">✕</button>
			</header>

			<div class="form-grid">
				<div class="field">
					<label>名称</label>
					<input v-model="form.name" placeholder="例如：光猫 / 主路由 / NAS / 阿里 DNS" maxlength="40" />
				</div>
				<div class="field">
					<label>探测类型</label>
					<select v-model="form.type">
						<option v-for="o in typeOptions" :key="o.key" :value="o.key">{{ o.label }}</option>
					</select>
					<span class="hint">{{ typeHint }}</span>
				</div>
			</div>

			<div class="form-grid" style="margin-top: 14px">
				<div class="field">
					<label>{{ form.type === 'http' ? '地址 / URL' : '目标地址' }}</label>
					<input v-model="form.host" :placeholder="form.type === 'http' ? 'https://www.baidu.com 或 192.168.2.1' : '192.168.2.1 或 example.com'" />
				</div>
				<div class="field" v-if="form.type === 'tcp'">
					<label>端口</label>
					<input v-model="form.port" type="number" placeholder="例如 445（NAS SMB）、80" />
				</div>
				<div class="field" v-else>
					<label>备注（可选）</label>
					<input v-model="form.note" placeholder="例如：宽带进线设备" maxlength="200" />
				</div>
			</div>

			<div class="form-grid-3" style="margin-top: 14px">
				<div class="field">
					<label>探测间隔（毫秒，留空用全局）</label>
					<input v-model="form.interval" type="number" placeholder="3000" />
				</div>
				<div class="field">
					<label>超时（毫秒，留空用全局）</label>
					<input v-model="form.timeout" type="number" placeholder="2000" />
				</div>
				<div class="field">
					<label>启用</label>
					<label class="switch">
						<input type="checkbox" v-model="form.enabled" />
						<span class="track"></span>
						<span>{{ form.enabled ? '监控中' : '已停用' }}</span>
					</label>
				</div>
			</div>

			<div class="form-grid" style="margin-top: 14px">
				<div class="field">
					<label>自定义丢包告警阈值（%，留空用全局）</label>
					<input v-model="form.warnLoss" type="number" placeholder="30" />
				</div>
				<div class="field">
					<label>自定义延迟告警阈值（ms，0 = 不启用）</label>
					<input v-model="form.warnLatency" type="number" placeholder="100" />
				</div>
			</div>

			<div v-if="error" class="err">{{ error }}</div>
			<div v-if="testResult" class="test-res" :class="testResult.ok ? 'ok' : 'bad'">
				{{ testResult.ok ? `✅ 探测成功：${testResult.rtt ?? '—'} ms` : `❌ 探测失败：${testResult.error || '无响应'}` }}
			</div>

			<footer class="dfoot">
				<button class="btn btn-danger" v-if="isEdit" @click="remove">删除</button>
				<button class="btn" v-if="isEdit" :disabled="testing" @click="testNow">
					<span v-if="testing" class="spin"></span> 即时探测
				</button>
				<span class="flex-1"></span>
				<button class="btn" @click="emit('close')">取消</button>
				<button class="btn btn-primary" :disabled="saving" @click="save">
					<span v-if="saving" class="spin"></span> 保存
				</button>
			</footer>
		</div>
	</div>
</template>

<style scoped>
.overlay {
	position: fixed;
	inset: 0;
	z-index: 70;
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

.dialog {
	width: min(680px, 100%);
	max-height: 92vh;
	overflow-y: auto;
	padding: 18px 20px 16px;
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
	justify-content: space-between;
	margin-bottom: 16px;
}

.dhead h2 {
	margin: 0;
	font-size: 16px;
	font-weight: 700;
}

.err {
	margin-top: 14px;
	padding: 9px 12px;
	border-radius: 10px;
	font-size: 12.5px;
	color: #ffd0d0;
	background: rgba(248, 113, 113, 0.1);
	border: 1px solid rgba(248, 113, 113, 0.3);
}

.test-res {
	margin-top: 12px;
	padding: 9px 12px;
	border-radius: 10px;
	font-size: 12.5px;
}

.test-res.ok {
	color: #c6f9e4;
	background: rgba(52, 211, 153, 0.1);
	border: 1px solid rgba(52, 211, 153, 0.3);
}

.test-res.bad {
	color: #ffd0d0;
	background: rgba(248, 113, 113, 0.1);
	border: 1px solid rgba(248, 113, 113, 0.3);
}

.dfoot {
	margin-top: 20px;
	padding-top: 14px;
	border-top: 1px solid var(--border);
	display: flex;
	align-items: center;
	gap: 8px;
}

.flex-1 {
	flex: 1;
}
</style>
