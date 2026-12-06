// 通知通道：Hermes webhook（HMAC-SHA256 签名）/ 通用 webhook / Telegram Bot
import crypto from 'node:crypto';
import { isoLocal, log, logErr, round } from './util.js';

const VERSION = () => process.env.APP_VERSION || 'dev';

function hmacHex(secret, data) {
	return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

function fmtMs(v) {
	return v === null || v === undefined ? '—' : `${round(v, 1)}ms`;
}

export function buildAlertPayload({ kind, severity, target, metrics = {}, state = {}, incident = null, snapshot = [], recentIncidents = [], dashboardUrl = '', extra = {} }) {
	const titleMap = {
		offline: '🔴 离线',
		degraded: '🟡 网络质量下降',
		recovered: '🟢 已恢复',
		still_offline: '🔴 仍然离线',
		test: '🧪 测试通知',
	};
	const head = titleMap[kind] || kind;
	const lines = [];
	lines.push(`**${head}：${target ? target.name : '未知目标'}**`);
	if (target) lines.push(`目标地址：${target.host}${target.type === 'tcp' && target.port ? `:${target.port}` : ''}（${target.type}）`);
	if (kind !== 'test') {
		lines.push(`窗口丢包：${metrics.lossPct ?? '—'}%　平均延迟：${fmtMs(metrics.avgMs)}　最小/最大：${fmtMs(metrics.minMs)}/${fmtMs(metrics.maxMs)}`);
		lines.push(`连续失败：${metrics.fails ?? 0} 次　状态：${state.state || '—'}`);
		if (metrics.durationSec) lines.push(`已持续：${Math.round(metrics.durationSec / 60)} 分钟`);
	}
	if (extra.message) lines.push(extra.message);
	if (snapshot.length) {
		lines.push('');
		lines.push('当前各目标状态：');
		for (const s of snapshot) lines.push(`· ${s.name}（${s.host}）: ${s.state}${s.avgMs !== null && s.avgMs !== undefined ? ` ${fmtMs(s.avgMs)}` : ''}${s.lossPct ? ` 丢包${s.lossPct}%` : ''}`);
	}
	if (dashboardUrl) lines.push('', `面板：${dashboardUrl}`);
	const text = lines.join('\n');

	return {
		event_type: 'net_watch.alert',
		id: incident?.id || `evt_${Date.now().toString(36)}`,
		kind,
		severity,
		title: `${head}：${target ? target.name : ''}`,
		text,
		target: target
			? { id: target.id, name: target.name, host: target.host, type: target.type, port: target.port ?? null, note: target.note || '' }
			: null,
		metrics,
		durationSec: metrics.durationSec ?? 0,
		at: Date.now(),
		atText: isoLocal(Date.now()),
		incidentId: incident?.id || null,
		snapshot,
		recentIncidents,
		dashboard: dashboardUrl,
		server: { version: VERSION(), hostname: extra.hostname || '', uptimeSec: extra.uptimeSec ?? 0 },
	};
}

export class Notifier {
	constructor({ settings, store }) {
		this.settings = settings;
		this.store = store;
	}

	#notifySettings() {
		return this.settings.get().notify || {};
	}

	async #postHermes(payload) {
		const cfg = this.#notifySettings().hermes || {};
		if (!cfg.enabled || !cfg.url || !cfg.secret) {
			return { channel: 'hermes', skipped: true, reason: '未配置' };
		}
		const body = JSON.stringify(payload);
		const timestamp = Math.floor(Date.now() / 1000).toString();
		const headers = {
			'Content-Type': 'application/json',
			'User-Agent': `net-watch/${VERSION()}`,
			'X-Webhook-Timestamp': timestamp,
			// Hermes 通用 V2 签名：hex HMAC-SHA256("<timestamp>.<raw body>")
			'X-Webhook-Signature-V2': hmacHex(cfg.secret, `${timestamp}.${body}`),
			'X-Webhook-Signature': hmacHex(cfg.secret, body),
			'X-Request-ID': payload.id,
		};
		try {
			const res = await fetch(cfg.url, {
				method: 'POST',
				headers,
				body,
				signal: AbortSignal.timeout(Number(cfg.timeout) || 8000),
			});
			const text = await res.text().catch(() => '');
			const ok = res.status >= 200 && res.status < 300;
			if (!ok) logErr(`Hermes webhook 返回 ${res.status}: ${text.slice(0, 200)}`);
			return { channel: 'hermes', ok, status: res.status, message: text.slice(0, 200) };
		} catch (err) {
			logErr('Hermes webhook 发送失败：', err.message);
			return { channel: 'hermes', ok: false, status: 0, message: err.message };
		}
	}

	async #postGeneric(payload) {
		const cfg = this.#notifySettings().generic || {};
		if (!cfg.enabled || !cfg.url) return { channel: 'generic', skipped: true, reason: '未配置' };
		try {
			const res = await fetch(cfg.url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'User-Agent': `net-watch/${VERSION()}`, ...(cfg.headers || {}) },
				body: JSON.stringify(payload),
				signal: AbortSignal.timeout(8000),
			});
			return { channel: 'generic', ok: res.status >= 200 && res.status < 300, status: res.status, message: '' };
		} catch (err) {
			return { channel: 'generic', ok: false, status: 0, message: err.message };
		}
	}

	async #postTelegram(payload) {
		const cfg = this.#notifySettings().telegram || {};
		if (!cfg.enabled || !cfg.botToken || !cfg.chatId) return { channel: 'telegram', skipped: true, reason: '未配置' };
		try {
			const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ chat_id: cfg.chatId, text: payload.text, disable_web_page_preview: true }),
				signal: AbortSignal.timeout(8000),
			});
			const data = await res.json().catch(() => ({}));
			return { channel: 'telegram', ok: !!data.ok, status: res.status, message: data.description || '' };
		} catch (err) {
			return { channel: 'telegram', ok: false, status: 0, message: err.message };
		}
	}

	async send(payload) {
		const results = [];
		const cfg = this.#notifySettings();
		if (cfg.enabled === false) {
			return [{ channel: 'all', skipped: true, reason: '通知总开关已关闭' }];
		}
		log(`发送通知 [${payload.kind}] ${payload.title}`);
		// 串行发送，便于日志清晰
		for (const fn of [this.#postHermes.bind(this), this.#postTelegram.bind(this), this.#postGeneric.bind(this)]) {
			const r = await fn(payload);
			results.push(r);
			if (!r.skipped) {
				this.store.logNotify({
					ts: Date.now(),
					channel: r.channel,
					ok: !!r.ok,
					status: r.status,
					message: r.ok ? '发送成功' : r.message || '发送失败',
					incidentId: payload.incidentId,
					kind: payload.kind,
				});
			}
		}
		return results;
	}

	async pushAlert(args) {
		const payload = buildAlertPayload(args);
		const results = await this.send(payload);
		// 失败通道单独回给调用方：pushAlert 的返回值是对象，调用方别再对整体调数组方法
		const failures = results.filter((r) => r && r.ok === false);
		return { payload, results, failures };
	}
}
