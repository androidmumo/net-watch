// 展示格式化工具
export const STATE_LABEL = {
	ok: '正常',
	degraded: '波动',
	offline: '离线',
	unknown: '等待数据',
	disabled: '已停用',
};

export const STATE_HINT = {
	ok: '链路通畅',
	degraded: '延迟或丢包偏高',
	offline: '持续无响应',
	unknown: '刚开始探测',
	disabled: '已停止监控',
};

export const TYPE_LABEL = {
	icmp: 'ICMP',
	tcp: 'TCP',
	http: 'HTTP',
	dns: 'DNS',
};

const pad = (n) => String(n).padStart(2, '0');

export function fmtMs(v, digits = 1) {
	if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
	const n = Number(v);
	return n >= 100 ? String(Math.round(n)) : n.toFixed(digits);
}

export function fmtPct(v) {
	if (v === null || v === undefined) return '—';
	return `${Number(v).toFixed(Number(v) < 10 ? 1 : 0)}%`;
}

export function fmtClock(ts) {
	if (!ts) return '—';
	const d = new Date(ts);
	return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function fmtShort(ts) {
	if (!ts) return '—';
	const d = new Date(ts);
	return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtFull(ts) {
	if (!ts) return '—';
	const d = new Date(ts);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function fmtAgo(ts, now = Date.now()) {
	if (!ts) return '—';
	const s = Math.max(0, Math.round((now - ts) / 1000));
	if (s < 60) return `${s} 秒前`;
	if (s < 3600) return `${Math.round(s / 60)} 分钟前`;
	if (s < 86400) return `${Math.round(s / 3600)} 小时前`;
	return `${Math.round(s / 86400)} 天前`;
}

export function fmtDuration(sec) {
	if (sec === null || sec === undefined) return '—';
	const s = Math.max(0, Math.round(Number(sec)));
	if (s < 60) return `${s} 秒`;
	if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
	if (s < 86400) return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
	return `${Math.floor(s / 86400)} 天 ${Math.floor((s % 86400) / 3600)} 小时`;
}

export function fmtBytes(bytes) {
	const n = Number(bytes) || 0;
	if (n < 1024) return `${n} B`;
	if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
	if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
	return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function stateLabel(s) {
	return STATE_LABEL[s] || s || '未知';
}

export function targetAddr(t) {
	if (!t) return '';
	return t.type === 'tcp' && t.port ? `${t.host}:${t.port}` : t.host;
}

export function overallLabel(s) {
	return { ok: '网络正常', degraded: '网络波动', offline: '网络异常', unknown: '等待数据' }[s] || '未知';
}
