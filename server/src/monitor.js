// 监控核心：调度探测、判定状态、记录事件、触发通知
import { probe } from './probe.js';
import { log, logErr, round } from './util.js';

const LIVE_CAP = 180; // 内存里保留的最近样本数（用于 sparkline）

export class Monitor {
	constructor({ store, settings, notifier, version }) {
		this.store = store;
		this.settings = settings;
		this.notifier = notifier;
			this.version = version;
		this.startedAt = Date.now();
		this.targets = [];
		this.runtime = new Map();
		this.timers = new Map();
		this.summary = new Map();
		this.probeCount = 0;
		this.probeErrors = 0;
	}

	start() {
		this.reload();
		this.aggTimer = setInterval(() => this.runAggregation(), 30000);
		this.summaryTimer = setInterval(() => this.refreshSummary(), 30000);
		this.maintainTimer = setInterval(() => this.maintenance(), 30 * 60 * 1000);
		this.runAggregation();
		this.refreshSummary();
		this.maintenance();
		log(`监控已启动，目标数：${this.targets.length}`);
	}

	stop() {
		for (const t of [this.aggTimer, this.summaryTimer, this.maintainTimer]) clearInterval(t);
		for (const timer of this.timers.values()) clearInterval(timer);
		this.timers.clear();
	}

	// ---------- 目标调度 ----------
	effectiveInterval(target) {
		const d = this.settings.get().probe;
		const v = target.interval ?? d.interval;
		return Math.min(Math.max(Number(v) || d.interval, 500), 600000);
	}

	effectiveTimeout(target) {
		const d = this.settings.get().probe;
		const v = target.timeout ?? d.timeout;
		return Math.min(Math.max(Number(v) || d.timeout, 200), 30000);
	}

	reload() {
		this.targets = this.store.listTargets();
		const wanted = new Set(this.targets.map((t) => t.id));
		for (const [id, timer] of this.timers) {
			if (!wanted.has(id)) {
				clearInterval(timer);
				this.timers.delete(id);
				this.runtime.delete(id);
			}
		}
		for (const target of this.targets) {
			if (!this.runtime.has(target.id)) {
				this.runtime.set(target.id, {
					samples: [],
					state: target.enabled ? 'unknown' : 'disabled',
					stateSince: Date.now(),
					fails: 0,
					oks: 0,
					incidentId: null,
					lastSample: null,
					lastOkTs: null,
					lastNotify: {},
					probing: false,
					lastError: null,
					fingerprint: '',
				});
			}
			const rt = this.runtime.get(target.id);
			// 目标配置（地址/类型/端口/间隔/超时）变了就重置判定状态，避免旧样本污染新配置
			const fingerprint = `${target.host}|${target.type}|${target.port}|${this.effectiveInterval(target)}|${this.effectiveTimeout(target)}|${target.enabled}`;
			if (rt.fingerprint && rt.fingerprint !== fingerprint) {
				log(`目标配置已变更，重置状态：${target.name}(${target.host})`);
				if (rt.incidentId) {
					this.store.closeIncident(rt.incidentId, Date.now(), { closedBy: 'config-change' });
					rt.incidentId = null;
				}
				rt.samples = [];
				rt.fails = 0;
				rt.oks = 0;
				rt.lastNotify = {};
				rt.state = target.enabled ? 'unknown' : 'disabled';
				rt.stateSince = Date.now();
			}
			rt.fingerprint = fingerprint;
			if (!target.enabled) {
				rt.state = 'disabled';
				const timer = this.timers.get(target.id);
				if (timer) {
					clearInterval(timer);
					this.timers.delete(target.id);
				}
				continue;
			}
			const interval = this.effectiveInterval(target);
			const existing = this.timers.get(target.id);
			if (existing && existing.__interval === interval) continue;
			if (existing) clearInterval(existing);
			const timer = setInterval(() => this.tick(target.id), interval);
			timer.__interval = interval;
			this.timers.set(target.id, timer);
			setTimeout(() => this.tick(target.id), 150);
		}
	}

	async tick(targetId) {
		const target = this.targets.find((t) => t.id === targetId);
		if (!target || !target.enabled) return;
		const rt = this.runtime.get(targetId);
		if (!rt || rt.probing) return;
		rt.probing = true;
		const started = Date.now();
		let result;
		try {
			result = await probe(target, { timeout: this.effectiveTimeout(target) });
		} catch (err) {
			result = { ok: false, rtt: null, error: err.message };
		}
		rt.probing = false;
		this.probeCount += 1;
		if (!result.ok) this.probeErrors += 1;
		this.record(target, rt, result, Date.now());
		void started;
	}

	record(target, rt, result, ts) {
		try {
			this.store.insertSample(target.id, ts, result.ok, result.rtt);
		} catch (err) {
			logErr('写入样本失败：', err.message);
		}
		rt.lastSample = { ts, ok: result.ok, rtt: result.rtt ?? null, error: result.error || null };
		rt.lastError = result.ok ? null : result.error || '未知错误';
		rt.samples.push({ ts, ok: result.ok, rtt: result.rtt ?? null });
		while (rt.samples.length > LIVE_CAP) rt.samples.shift();
		if (result.ok) {
			rt.fails = 0;
			rt.oks += 1;
			rt.lastOkTs = ts;
		} else {
			rt.fails += 1;
			rt.oks = 0;
		}
		this.evaluate(target, rt, ts);
	}

	// ---------- 判定 ----------
	windowStats(rt) {
		const n = this.settings.get().windows.statusWindow;
		const w = rt.samples.slice(-n);
		if (!w.length) return { count: 0, okCount: 0, lossPct: 0, avgMs: null, minMs: null, maxMs: null, jitterMs: null };
		const okList = w.filter((s) => s.ok && s.rtt !== null).map((s) => s.rtt);
		const failCount = w.filter((s) => !s.ok).length;
		let avg = null;
		let min = null;
		let max = null;
		let jitter = null;
		if (okList.length) {
			avg = round(okList.reduce((a, b) => a + b, 0) / okList.length, 2);
			min = round(Math.min(...okList), 2);
			max = round(Math.max(...okList), 2);
			if (okList.length > 1) {
				const mean = avg;
				const variance = okList.reduce((a, b) => a + (b - mean) ** 2, 0) / okList.length;
				jitter = round(Math.sqrt(variance), 2);
			} else {
				jitter = 0;
			}
		}
		return { count: w.length, okCount: w.length - failCount, lossPct: round((failCount / w.length) * 100, 1), avgMs: avg, minMs: min, maxMs: max, jitterMs: jitter };
	}

	decideState(target, rt, stats) {
		const th = this.settings.get().thresholds;
		if (!target.enabled) return 'disabled';
		if (rt.fails >= th.alertAfterFails) return 'offline';
		const warnLoss = target.warnLoss ?? th.lossPctWarn;
		const warnLatency = target.warnLatency ?? th.latencyWarnMs;
		const degradedByQuality = stats.count >= 3 && (stats.lossPct >= warnLoss || (warnLatency > 0 && stats.avgMs !== null && stats.avgMs >= warnLatency));
		if (rt.state === 'offline') {
			// 从离线恢复需要连续成功
			if (rt.oks >= th.recoverAfterOk) return degradedByQuality ? 'degraded' : 'ok';
			return 'offline';
		}
		if (rt.state === 'degraded') {
			// 降级恢复也要求连续成功，避免抖动反复告警
			if (degradedByQuality) return 'degraded';
			return rt.oks >= th.recoverAfterOk ? 'ok' : 'degraded';
		}
		if (!stats.count) return 'unknown';
		if (degradedByQuality) return 'degraded';
		const lastOk = rt.samples.slice(-1)[0];
		if (lastOk && lastOk.ok) return 'ok';
		// 偶发单次失败但未到阈值：保持之前的状态（unknown -> unknown）
		return rt.state === 'unknown' ? 'unknown' : rt.state;
	}

	evaluate(target, rt, ts) {
		const stats = this.windowStats(rt);
		const next = this.decideState(target, rt, stats);
		const prev = rt.state;
		if (next === prev) {
			if (next === 'offline') this.maybeRenotify(target, rt, stats);
			return;
		}
		rt.state = next;
		rt.stateSince = ts;
		log(`状态变化 ${target.name}(${target.host}) ${prev} -> ${next}`);
		this.onTransition(target, rt, prev, next, stats, ts);
	}

	onTransition(target, rt, prev, next, stats, ts) {
		if (next === 'offline' || next === 'degraded') {
			// 升级/新建事件
			if (rt.incidentId) {
				this.store.closeIncident(rt.incidentId, ts, { escalatedTo: next });
			}
			const severity = next === 'offline' ? 'critical' : 'warning';
			const incident = this.store.openIncident({
				targetId: target.id,
				targetName: target.name,
				targetHost: target.host,
				kind: next,
				severity,
				startedAt: ts,
				detail: { metrics: stats, thresholds: this.settings.get().thresholds },
			});
			rt.incidentId = incident.id;
			const notifyCfg = this.settings.get().notify;
			if (next === 'degraded' && !notifyCfg.notifyOnDegraded) return;
			if (!this.canNotify(rt, next)) return;
			this.pushAlert(target, rt, {
				kind: next,
				severity,
				metrics: { ...stats, fails: rt.fails, durationSec: 0 },
				incident,
			});
			return;
		}
		if (next === 'ok' && (prev === 'offline' || prev === 'degraded')) {
			let ended = null;
			if (rt.incidentId) ended = this.store.closeIncident(rt.incidentId, ts, { metrics: stats });
			rt.incidentId = null;
			const notifyCfg = this.settings.get().notify;
			if (!notifyCfg.notifyOnRecover) return;
			if (!this.canNotify(rt, 'recovered')) return;
			const durationSec = ended ? Math.round((ts - ended.startedAt) / 1000) : 0;
			this.pushAlert(target, rt, {
				kind: 'recovered',
				severity: 'info',
				metrics: { ...stats, fails: 0, durationSec },
				incident: ended,
			});
		}
	}

	maybeRenotify(target, rt, stats) {
		const cfg = this.settings.get().notify;
		if (!cfg.renotifyMinutes) return;
		if (!this.canNotify(rt, 'still_offline', cfg.renotifyMinutes * 60 * 1000)) return;
		const incident = rt.incidentId ? this.store.getIncident(rt.incidentId) : null;
		const durationSec = incident ? Math.round((Date.now() - incident.startedAt) / 1000) : 0;
		this.pushAlert(target, rt, { kind: 'still_offline', severity: 'critical', metrics: { ...stats, fails: rt.fails, durationSec }, incident });
	}

	canNotify(rt, kind, customCooldownMs) {
		const cd = customCooldownMs ?? this.settings.get().notify.cooldownSeconds * 1000;
		const last = rt.lastNotify[kind] || 0;
		if (Date.now() - last < cd) return false;
		rt.lastNotify[kind] = Date.now();
		return true;
	}

	// ---------- 通知 ----------
	async pushAlert(target, rt, { kind, severity, metrics, incident }) {
		try {
			const { failures } = await this.notifier.pushAlert({
				kind,
				severity,
				target,
				metrics,
				state: { state: rt.state, prevState: null },
				incident,
				snapshot: this.statusSnapshot(),
				recentIncidents: this.store.listIncidents({ limit: 5, targetId: target.id }),
				dashboardUrl: this.dashboardUrl(),
				extra: { hostname: process.env.HOSTNAME || '', uptimeSec: Math.round((Date.now() - this.startedAt) / 1000) },
			});
			if (failures.length) logErr(...failures.map((r) => `${r.channel} 发送失败：${r.message}`));
		} catch (err) {
			logErr('推送通知异常：', err.message);
		}
	}

	async sendTestAlert() {
		const notifyCfg = this.settings.get().notify;
		const results = await this.notifier.send({
			event_type: 'net_watch.alert',
			id: `test_${Date.now().toString(36)}`,
			kind: 'test',
			severity: 'info',
			title: '🧪 NetWatch 测试通知',
			text: '这是一条来自 NetWatch 的测试通知，说明告警链路可用。',
			target: { id: 'test', name: '测试目标', host: '127.0.0.1', type: 'icmp', port: null, note: '' },
			metrics: {},
			durationSec: 0,
			at: Date.now(),
			atText: '',
			incidentId: null,
			snapshot: this.statusSnapshot(),
			recentIncidents: [],
			dashboard: this.dashboardUrl(),
			server: { version: this.version, hostname: process.env.HOSTNAME || '', uptimeSec: Math.round((Date.now() - this.startedAt) / 1000) },
		});
		// 重新读取（Notifier 内部会忽略 enabled=false，这里仅做结果汇总）
		void notifyCfg;
		return results;
	}

	dashboardUrl() {
		const s = this.settings.get();
		return s.dashboard?.url || '';
	}

	// ---------- 对外快照 ----------
	statusSnapshot() {
		return this.targets.map((t) => {
			const rt = this.runtime.get(t.id);
			const stats = rt ? this.windowStats(rt) : null;
			return { name: t.name, host: t.host, state: rt ? rt.state : 'unknown', avgMs: stats?.avgMs ?? null, lossPct: stats?.lossPct ?? 0 };
		});
	}

	overallState(states) {
		const active = states.filter((s) => s !== 'disabled');
		if (!active.length) return 'unknown';
		if (active.includes('offline')) return 'offline';
		if (active.includes('degraded')) return 'degraded';
		if (active.every((s) => s === 'ok')) return 'ok';
		return 'unknown';
	}

	state() {
		const now = Date.now();
		const sparkSince = now - 5 * 60 * 1000;
		const targets = this.targets.map((t) => {
			const rt = this.runtime.get(t.id);
			const stats = rt ? this.windowStats(rt) : null;
			const summary = this.summary.get(t.id) || {};
			return {
				id: t.id,
				name: t.name,
				host: t.host,
				type: t.type,
				port: t.port,
				note: t.note,
				enabled: t.enabled,
				interval: this.effectiveInterval(t),
				timeout: this.effectiveTimeout(t),
				sort: t.sort,
				warnLoss: t.warnLoss,
				warnLatency: t.warnLatency,
				state: rt ? rt.state : 'unknown',
				stateSince: rt ? rt.stateSince : null,
				last: rt?.lastSample || null,
				lastError: rt?.lastError || null,
				window: stats,
				hour: summary.hour || null,
				day: summary.day || null,
				spark: rt ? rt.samples.filter((s) => s.ts >= sparkSince) : [],
			};
		});
		// 首页只展示「未恢复且未确认」的事件：确认过的就从首页消失（历史仍留在告警事件页）
		const openIncidents = this.store.listIncidents({ limit: 20, onlyOpen: true, ackFilter: false });
		const sinceDay = now - 24 * 60 * 60 * 1000;
		return {
			version: this.version,
			now,
			uptimeSec: Math.round((now - this.startedAt) / 1000),
			targets,
			overall: this.overallState(targets.map((t) => t.state)),
			incidents: {
				open: openIncidents.length,
				openList: openIncidents.slice(0, 8),
				last24h: this.store.countIncidents({ fromTs: sinceDay }),
			},
			probe: { total: this.probeCount, failed: this.probeErrors },
		};
	}

	history(targetId, range = '1h') {
		const now = Date.now();
		const specs = {
			'5m': { ms: 5 * 60 * 1000, mode: 'raw' },
			'30m': { ms: 30 * 60 * 1000, mode: 'agg', bucket: 60 },
			'1h': { ms: 60 * 60 * 1000, mode: 'agg', bucket: 60 },
			'6h': { ms: 6 * 60 * 60 * 1000, mode: 'agg', bucket: 300 },
			'24h': { ms: 24 * 60 * 60 * 1000, mode: 'agg', bucket: 300 },
			'7d': { ms: 7 * 24 * 60 * 60 * 1000, mode: 'agg', bucket: 3600 },
		};
		const spec = specs[range] || specs['1h'];
		const from = now - spec.ms;
		if (spec.mode === 'raw') {
			const raw = this.store.samplesBetween(targetId, from, now);
			return {
				range,
				mode: 'raw',
				from,
				to: now,
				points: raw.map((s) => ({ t: s.ts, avg: s.rtt, min: s.rtt, max: s.rtt, loss: s.ok ? 0 : 100, samples: 1, ok: s.ok ? 1 : 0 })),
			};
		}
		return {
			range,
			mode: 'agg',
			from,
			to: now,
			bucket: spec.bucket,
			points: this.store.aggBuckets(targetId, from, now, spec.bucket).map((b) => ({
				t: b.ts,
				avg: b.avg,
				min: b.min,
				max: b.max,
				loss: b.loss,
				samples: b.samples,
				ok: b.ok,
			})),
		};
	}

	// ---------- 后台维护 ----------
	runAggregation() {
		const now = Date.now();
		const bucketMs = 60 * 1000;
		const end = Math.floor(now / bucketMs) * bucketMs; // 不含当前分钟
		for (const target of this.targets) {
			try {
				const last = this.store.lastAggTs(target.id);
				const from = last === null ? end - 5 * 60 * 1000 : last + bucketMs;
				if (end <= from) continue;
				this.store.aggregateMinutes(target.id, from, end, bucketMs);
			} catch (err) {
				logErr('聚合失败：', target.name, err.message);
			}
		}
	}

	refreshSummary() {
		const now = Date.now();
		for (const target of this.targets) {
			const hour = this.store.aggSummary(target.id, now - 60 * 60 * 1000);
			const day = this.store.aggSummary(target.id, now - 24 * 60 * 60 * 1000);
			this.summary.set(target.id, { hour, day, at: now });
		}
	}

	maintenance() {
		const s = this.settings.get();
		this.runAggregation();
		this.refreshSummary();
		const now = Date.now();
		try {
			const rawCut = now - s.aggregate.rawRetentionHours * 3600 * 1000;
			const aggCut = now - s.aggregate.aggRetentionDays * 24 * 3600 * 1000;
			const incCut = now - s.aggregate.incidentRetentionDays * 24 * 3600 * 1000;
			const logCut = now - s.aggregate.notifyLogRetentionDays * 24 * 3600 * 1000;
			const removedRaw = this.store.deleteSamplesBefore(rawCut);
			const removedAgg = this.store.deleteAggBefore(aggCut);
			const removedInc = this.store.deleteIncidentsBefore(incCut);
			const removedLog = this.store.deleteNotifyLogBefore(logCut);
			if (removedRaw || removedAgg || removedInc || removedLog) {
				log(`清理过期数据：原始样本 ${removedRaw} 行 / 聚合 ${removedAgg} 行 / 事件 ${removedInc} 条 / 通知日志 ${removedLog} 条`);
			}
		} catch (err) {
			logErr('清理过期数据失败：', err.message);
		}
	}

	// 手动探测（UI 上的"测试"按钮）
	async probeNow(targetId) {
		const target = this.store.getTarget(targetId);
		if (!target) throw new Error('目标不存在');
		const start = process.hrtime.bigint();
		const result = await probe(target, { timeout: this.effectiveTimeout(target) });
		const elapsed = round(Number(process.hrtime.bigint() - start) / 1e6, 2);
		return { ...result, elapsed };
	}

	// 目标增删改后由 API 触发
	// 事件被删/被批量清理后，运行时不要再指向已经不存在的 incident
	afterIncidentsPurge() {
		for (const rt of this.runtime.values()) {
			if (rt.incidentId && !this.store.getIncident(rt.incidentId)) rt.incidentId = null;
		}
	}

	afterTargetChange() {
		// 目标被删掉时，它名下未结束的事件再也不会恢复，顺手关掉（否则首页会一直挂着幽灵告警）
		const closed = this.store.closeOrphanIncidents(Date.now());
		if (closed) log(`关闭 ${closed} 条随目标删除而失效的事件`);
		this.reload();
		this.refreshSummary();
	}

	ackIncident(id) {
		return this.store.ackIncident(id);
	}
}
