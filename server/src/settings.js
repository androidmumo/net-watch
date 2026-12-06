// 运行期配置：保存在 <dataDir>/config.json，可通过 Web UI 修改，支持环境变量覆盖
import fs from 'node:fs';
import path from 'node:path';
import { deepMerge, int, log, logErr } from './util.js';

export const DEFAULTS = {
	ui: {
		siteName: 'NetWatch',
		// 概览页顶部一句话说明，可留空
		note: '家庭网络稳定性监控',
	},
	probe: {
		// 默认探测间隔(ms)与超时(ms)，单个目标可覆盖
		interval: 3000,
		timeout: 2000,
		maxConcurrent: 8,
	},
	windows: {
		// 判定使用的滚动样本数
		statusWindow: 10,
	},
	thresholds: {
		alertAfterFails: 3, // 连续失败 N 次 -> 离线
		recoverAfterOk: 2, // 连续成功 N 次 -> 恢复
		lossPctWarn: 30, // 窗口丢包率 >= 此值 -> 网络异常(degraded)
		latencyWarnMs: 0, // 窗口平均延迟 >= 此值 -> 网络异常，0 = 不启用
	},
	aggregate: {
		// 聚合与保留策略
		bucketSeconds: 60,
		rawRetentionHours: 24, // 原始样本保留时长
		aggRetentionDays: 30, // 分钟聚合保留时长
		incidentRetentionDays: 180,
		notifyLogRetentionDays: 30,
	},
	notify: {
		enabled: true,
		// 同一目标同一状态的最短通知间隔(秒)
		cooldownSeconds: 300,
		// 持续离线时的重复提醒周期(分钟)，0 = 不重复
		renotifyMinutes: 0,
		notifyOnDegraded: true,
		notifyOnRecover: true,
		hermes: {
			// 推给 Hermes Agent 的 webhook（HMAC-SHA256 V2 签名）
			enabled: true,
			url: '',
			secret: '',
			timeout: 8000,
		},
		generic: {
			enabled: false,
			url: '',
			headers: {},
		},
		telegram: {
			enabled: false,
			botToken: '',
			chatId: '',
		},
	},
	dashboard: {
		// 通知内容里附带的面板地址，留空则取请求来源
		url: '',
	},
};

const SECRET_PATHS = [
	['notify', 'hermes', 'secret'],
	['notify', 'telegram', 'botToken'],
];

function readPath(obj, keys) {
	return keys.reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function writePath(obj, keys, value) {
	let cur = obj;
	for (const k of keys.slice(0, -1)) {
		if (typeof cur[k] !== 'object' || cur[k] === null) cur[k] = {};
		cur = cur[k];
	}
	cur[keys[keys.length - 1]] = value;
}

function dropPath(obj, keys) {
	let cur = obj;
	for (const k of keys.slice(0, -1)) {
		if (typeof cur[k] !== 'object' || cur[k] === null) return;
		cur = cur[k];
	}
	delete cur[keys[keys.length - 1]];
}

export class Settings {
	constructor(dataDir) {
		this.dir = dataDir;
		this.file = path.join(dataDir, 'config.json');
		fs.mkdirSync(dataDir, { recursive: true });
		this.data = this.#load();
		this.listeners = new Set();
	}

	#envOverrides() {
		const env = {};
		const e = process.env;
		if (e.NOTIFY_HERMES_URL || e.NOTIFY_HERMES_SECRET) {
			env.notify = env.notify || {};
			env.notify.hermes = { enabled: true };
			if (e.NOTIFY_HERMES_URL) env.notify.hermes.url = e.NOTIFY_HERMES_URL;
			if (e.NOTIFY_HERMES_SECRET) env.notify.hermes.secret = e.NOTIFY_HERMES_SECRET;
		}
		if (e.NOTIFY_TELEGRAM_TOKEN || e.NOTIFY_TELEGRAM_CHAT) {
			env.notify = env.notify || {};
			env.notify.telegram = { enabled: true };
			if (e.NOTIFY_TELEGRAM_TOKEN) env.notify.telegram.botToken = e.NOTIFY_TELEGRAM_TOKEN;
			if (e.NOTIFY_TELEGRAM_CHAT) env.notify.telegram.chatId = e.NOTIFY_TELEGRAM_CHAT;
		}
		if (e.DASHBOARD_URL) env.dashboard = { url: e.DASHBOARD_URL };
		if (e.PROBE_INTERVAL) env.probe = { interval: int(e.PROBE_INTERVAL, { min: 500, max: 600000, def: 3000 }) };
		return env;
	}

	#load() {
		let fromFile = {};
		if (fs.existsSync(this.file)) {
			try {
				fromFile = JSON.parse(fs.readFileSync(this.file, 'utf8'));
			} catch (err) {
				logErr('配置文件解析失败，已使用默认配置：', err.message);
			}
		}
		const merged = this.#sanitize(deepMerge(deepMerge(DEFAULTS, fromFile), this.#envOverrides()));
		if (!fs.existsSync(this.file)) this.#write(merged);
		return merged;
	}

	#sanitize(s) {
		const d = deepMerge(DEFAULTS, {});
		s.probe.interval = int(s.probe.interval, { min: 500, max: 600000, def: d.probe.interval });
		s.probe.timeout = int(s.probe.timeout, { min: 200, max: 30000, def: d.probe.timeout });
		s.probe.maxConcurrent = int(s.probe.maxConcurrent, { min: 1, max: 64, def: d.probe.maxConcurrent });
		s.windows.statusWindow = int(s.windows.statusWindow, { min: 3, max: 200, def: d.windows.statusWindow });
		s.thresholds.alertAfterFails = int(s.thresholds.alertAfterFails, { min: 1, max: 100, def: d.thresholds.alertAfterFails });
		s.thresholds.recoverAfterOk = int(s.thresholds.recoverAfterOk, { min: 1, max: 100, def: d.thresholds.recoverAfterOk });
		s.thresholds.lossPctWarn = int(s.thresholds.lossPctWarn, { min: 1, max: 100, def: d.thresholds.lossPctWarn });
		s.thresholds.latencyWarnMs = int(s.thresholds.latencyWarnMs, { min: 0, max: 10000, def: 0 });
		s.aggregate.rawRetentionHours = int(s.aggregate.rawRetentionHours, { min: 1, max: 24 * 30, def: d.aggregate.rawRetentionHours });
		s.aggregate.aggRetentionDays = int(s.aggregate.aggRetentionDays, { min: 1, max: 365, def: d.aggregate.aggRetentionDays });
		s.aggregate.incidentRetentionDays = int(s.aggregate.incidentRetentionDays, { min: 1, max: 3650, def: d.aggregate.incidentRetentionDays });
		s.aggregate.notifyLogRetentionDays = int(s.aggregate.notifyLogRetentionDays, { min: 1, max: 365, def: d.aggregate.notifyLogRetentionDays });
		s.notify.cooldownSeconds = int(s.notify.cooldownSeconds, { min: 0, max: 86400, def: d.notify.cooldownSeconds });
		s.notify.renotifyMinutes = int(s.notify.renotifyMinutes, { min: 0, max: 1440, def: 0 });
		s.notify.hermes.timeout = int(s.notify.hermes.timeout, { min: 1000, max: 60000, def: d.notify.hermes.timeout });
		if (!s.ui.siteName) s.ui.siteName = d.ui.siteName;
		return s;
	}

	#write(data) {
		const tmp = `${this.file}.tmp`;
		fs.writeFileSync(tmp, JSON.stringify(data, null, '\t'), 'utf8');
		fs.renameSync(tmp, this.file);
	}

	get() {
		return this.data;
	}

	public() {
		// 前端需要的只读配置（不含任何密钥）
		const s = this.data;
		return {
			ui: s.ui,
			probe: s.probe,
			windows: s.windows,
			thresholds: s.thresholds,
			aggregate: s.aggregate,
			dashboard: s.dashboard,
			notify: {
				enabled: s.notify.enabled,
				cooldownSeconds: s.notify.cooldownSeconds,
				renotifyMinutes: s.notify.renotifyMinutes,
				notifyOnDegraded: s.notify.notifyOnDegraded,
				notifyOnRecover: s.notify.notifyOnRecover,
				channels: describeChannels(s.notify),
			},
		};
	}

	// 完整配置（供设置页编辑），密钥打码
	masked() {
		const clone = JSON.parse(JSON.stringify(this.data));
		for (const p of SECRET_PATHS) {
			const val = readPath(clone, p);
			if (typeof val === 'string' && val) {
				writePath(clone, p, '***');
				writePath(clone, [...p.slice(0, -1), `${p[p.length - 1]}Hint`], `已设置（末 4 位 ${val.slice(-4)}）`);
			}
		}
		return clone;
	}

	// patch 中的 '***' 表示"保持原值"
	save(patch) {
		const clean = JSON.parse(JSON.stringify(patch || {}));
		for (const p of SECRET_PATHS) {
			if (readPath(clean, p) === '***') dropPath(clean, p);
			const hintKey = [...p.slice(0, -1), `${p[p.length - 1]}Hint`];
			if (readPath(clean, hintKey) !== undefined) dropPath(clean, hintKey);
		}
		const merged = this.#sanitize(deepMerge(this.data, clean));
		this.data = merged;
		this.#write(merged);
		log('配置已更新');
		for (const cb of this.listeners) {
			try {
				cb(merged);
			} catch (err) {
				logErr('配置变更回调异常：', err.message);
			}
		}
		return merged;
	}

	onChange(cb) {
		this.listeners.add(cb);
		return () => this.listeners.delete(cb);
	}
}

export function describeChannels(notify) {
	const out = {};
	const hermes = notify.hermes || {};
	out.hermes = { enabled: !!hermes.enabled, configured: !!(hermes.url && hermes.secret), url: hermes.url || '' };
	const generic = notify.generic || {};
	out.generic = { enabled: !!generic.enabled, configured: !!generic.url, url: generic.url || '' };
	const tg = notify.telegram || {};
	out.telegram = { enabled: !!tg.enabled, configured: !!(tg.botToken && tg.chatId) };
	return out;
}
